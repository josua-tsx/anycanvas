import type { BrowserContext } from 'playwright-core';
import { validateLoopbackUrl } from '../shared/live-url.js';
import {
  type DomAuditMetrics,
  MAX_PDF_PREVIEW_PAGES,
  MAX_SCREENSHOT_HEIGHT_PX,
} from '../shared/types.js';
import { RemoteVisionRenderer } from './remote-vision-renderer.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import { isAllowedLiveRequest } from './screenshot-network-guard.js';
import {
  CaptureAbortedError,
  ChromiumEngine,
  DEFAULT_CHECKPOINT_MAX_WIDTH,
  DEFAULT_JPEG_QUALITY,
  PDF_PREVIEW_JPEG_QUALITY,
  PDF_PREVIEW_MAX_WIDTH,
  raceTimeout,
} from './vision/chromium-engine.js';

export {
  DEFAULT_CHECKPOINT_MAX_WIDTH,
  DEFAULT_JPEG_QUALITY,
  PDF_PREVIEW_JPEG_QUALITY,
  PDF_PREVIEW_MAX_WIDTH,
};

export type CaptureImageFormat = 'jpeg' | 'png' | 'webp';

export interface InlineCaptureAsset {
  mimeType: string;
  base64: string;
}

export interface RenderCaptureInput {
  html: string;
  width: number;
  height: number;
  fullPage?: boolean;
  maxHeight?: number;
  serverOrigin: string;
  timeoutMs?: number;
  includeScreenshot?: boolean;
  domAudit?: boolean;
  format?: CaptureImageFormat;
  quality?: number;
  maxWidth?: number;
  assets?: Record<string, InlineCaptureAsset>;
}

export interface RenderCaptureResult {
  mode: 'chromium' | 'static_fallback';
  imageBytes?: Uint8Array;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  pngBytes?: Uint8Array;
  domMetrics?: DomAuditMetrics;
  fallbackReason?: string;
}

export type RenderUrlCaptureErrorCode =
  | 'FORBIDDEN_TARGET'
  | 'LIVE_TARGET_UNREACHABLE'
  | 'CHROMIUM_UNAVAILABLE'
  | 'CAPTURE_TIMEOUT'
  | 'CAPTURE_ABORTED';

export interface RenderUrlCaptureInput {
  url: string;
  width: number;
  height: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type RenderUrlCaptureResult =
  | { ok: true; pngBytes: Uint8Array }
  | { ok: false; code: RenderUrlCaptureErrorCode; message: string };

export interface ScreenshotRenderer {
  isAvailable(): Promise<boolean>;
  checkExecutable?(): Promise<boolean>;
  captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult>;
  captureUrl?(input: RenderUrlCaptureInput): Promise<RenderUrlCaptureResult>;
  renderPdfPages(pdfBytes: Uint8Array, maxPages?: number): Promise<Uint8Array[]>;
  close(): Promise<void>;
}

const LIVE_CAPTURE_TIMEOUT_MS = 12_000;

const FONT_SETTLE_LOCAL_SCRIPT = `(async () => {
  try {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 150)),
      ]);
    }
  } catch {
    // Ignore font readiness failures
  }
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 50)));
})()`;

export class LocalChromiumRenderer implements ScreenshotRenderer {
  private readonly engine = new ChromiumEngine({
    maxConcurrency: 4,
    idleCloseMs: 300_000,
    maxRendersBeforeRecycle: null,
  });

  async isAvailable(): Promise<boolean> {
    return this.engine.isAvailable();
  }

  async checkExecutable(): Promise<boolean> {
    return this.engine.checkExecutable();
  }

  async captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult> {
    return this.engine.captureHtml(input);
  }

  async captureUrl(input: RenderUrlCaptureInput): Promise<RenderUrlCaptureResult> {
    const validated = validateLoopbackUrl(input.url);
    if (!validated.ok) {
      return {
        ok: false,
        code: 'FORBIDDEN_TARGET',
        message: validated.message,
      };
    }

    if (input.signal?.aborted) {
      return {
        ok: false,
        code: 'CAPTURE_ABORTED',
        message: 'Live snapshot capture was aborted.',
      };
    }

    const timeoutMs = input.timeoutMs ?? LIVE_CAPTURE_TIMEOUT_MS;
    const deadlineMs = Date.now() + timeoutMs;
    const width = Math.min(2560, Math.max(240, Math.round(input.width)));
    const height = Math.min(MAX_SCREENSHOT_HEIGHT_PX, Math.max(240, Math.round(input.height)));

    try {
      return await this.engine.runWithBrowserSlot(deadlineMs, input.signal, async (browser) => {
        if (!browser) {
          return {
            ok: false,
            code: 'CHROMIUM_UNAVAILABLE',
            message: 'Headless Chromium executable is unavailable.',
          };
        }

        let context: BrowserContext | null = null;
        let shouldResetBrowser = false;
        let aborted = Boolean(input.signal?.aborted);
        let forbiddenTargetMessage: string | null = null;
        let onAbort: (() => void) | null = null;

        try {
          if (aborted || input.signal?.aborted) {
            return {
              ok: false,
              code: 'CAPTURE_ABORTED',
              message: 'Live snapshot capture was aborted.',
            };
          }

          context = await raceTimeout(
            browser.newContext({
              viewport: { width, height },
              deviceScaleFactor: 1,
              serviceWorkers: 'block',
            }),
            Math.max(100, deadlineMs - Date.now()),
            'browser.newContext',
          );

          if (input.signal) {
            const activeCtx = context;
            onAbort = () => {
              aborted = true;
              void activeCtx.close().catch(() => {});
            };
            if (input.signal.aborted) {
              aborted = true;
              return {
                ok: false,
                code: 'CAPTURE_ABORTED',
                message: 'Live snapshot capture was aborted.',
              };
            }
            input.signal.addEventListener('abort', onAbort, { once: true });
          }

          const page = await context.newPage();
          context.on('page', (popup) => {
            if (popup !== page) {
              void popup.close().catch(() => {});
            }
          });

          const startMs = Date.now();
          await context.route('**/*', (route) => {
            const req = route.request();
            const isMainFrame = req.isNavigationRequest() && req.frame() === page.mainFrame();
            if (
              isAllowedLiveRequest({
                url: req.url(),
                method: req.method(),
                isMainFrame,
                startMs,
              })
            ) {
              return route.continue();
            }
            if (isMainFrame) {
              forbiddenTargetMessage = 'Blocked non-loopback navigation target.';
            }
            return route.abort();
          });

          const cdp = await context.newCDPSession(page);
          const frameTree = await cdp.send('Page.getFrameTree');
          const mainFrameId = frameTree.frameTree.frame.id;

          cdp.on('Fetch.requestPaused', (event) => {
            const isMainFrame = event.resourceType === 'Document' && event.frameId === mainFrameId;
            if (
              isAllowedLiveRequest({
                url: event.request.url,
                method: event.request.method,
                isMainFrame,
                startMs,
              })
            ) {
              void cdp
                .send('Fetch.continueRequest', { requestId: event.requestId })
                .catch(() => {});
              return;
            }
            if (isMainFrame) {
              forbiddenTargetMessage = 'Blocked non-loopback navigation target.';
            }
            void cdp
              .send('Fetch.failRequest', {
                requestId: event.requestId,
                errorReason: 'BlockedByClient',
              })
              .catch(() => {});
          });

          await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

          await page.goto(validated.url, {
            waitUntil: 'load',
            timeout: Math.max(100, deadlineMs - Date.now()),
          });

          await raceTimeout(
            page.evaluate(FONT_SETTLE_LOCAL_SCRIPT),
            Math.min(1_000, Math.max(100, deadlineMs - Date.now())),
            'live-settle',
          ).catch(() => {});

          if (aborted || input.signal?.aborted) {
            return {
              ok: false,
              code: 'CAPTURE_ABORTED',
              message: 'Live snapshot capture was aborted.',
            };
          }
          if (forbiddenTargetMessage) {
            return {
              ok: false,
              code: 'FORBIDDEN_TARGET',
              message: forbiddenTargetMessage,
            };
          }

          const buf = await raceTimeout(
            page.screenshot({
              type: 'png',
              fullPage: false,
              clip: { x: 0, y: 0, width, height },
            }),
            Math.max(100, deadlineMs - Date.now()),
            'page.screenshot',
          );

          return { ok: true, pngBytes: new Uint8Array(buf) };
        } catch (err) {
          if (!browser.isConnected()) {
            shouldResetBrowser = true;
          }
          if (aborted || input.signal?.aborted || err instanceof CaptureAbortedError) {
            return {
              ok: false,
              code: 'CAPTURE_ABORTED',
              message: 'Live snapshot capture was aborted.',
            };
          }
          if (forbiddenTargetMessage) {
            return {
              ok: false,
              code: 'FORBIDDEN_TARGET',
              message: forbiddenTargetMessage,
            };
          }
          const msg = err instanceof Error ? err.message : String(err);
          if (
            (err instanceof Error && err.name === 'TimeoutError') ||
            /timed out|timeout/i.test(msg)
          ) {
            return {
              ok: false,
              code: 'CAPTURE_TIMEOUT',
              message: msg,
            };
          }
          return {
            ok: false,
            code: 'LIVE_TARGET_UNREACHABLE',
            message: msg,
          };
        } finally {
          if (input.signal && onAbort) {
            input.signal.removeEventListener('abort', onAbort);
          }
          if (context) {
            try {
              await raceTimeout(context.close(), 600, 'context.close');
            } catch {
              shouldResetBrowser = true;
            }
          }
          if (shouldResetBrowser) {
            await this.engine.closeBrowser();
          }
        }
      });
    } catch (err) {
      if (err instanceof CaptureAbortedError) {
        return { ok: false, code: 'CAPTURE_ABORTED', message: err.message };
      }
      return {
        ok: false,
        code: 'CAPTURE_TIMEOUT',
        message: err instanceof Error ? err.message : 'Live snapshot queue timed out.',
      };
    }
  }

  async renderPdfPages(
    pdfBytes: Uint8Array,
    maxPages = MAX_PDF_PREVIEW_PAGES,
  ): Promise<Uint8Array[]> {
    return this.engine.renderPdfPages(pdfBytes, maxPages);
  }

  async close(): Promise<void> {
    await this.engine.close();
  }
}

/**
 * No-op ScreenshotRenderer used in cloud mode when headless Chromium vision is disabled.
 */
export class DisabledScreenshotRenderer implements ScreenshotRenderer {
  async isAvailable(): Promise<boolean> {
    return false;
  }

  async captureHtml(): Promise<RenderCaptureResult> {
    return {
      mode: 'static_fallback',
      fallbackReason: 'Headless Chromium vision is disabled in cloud mode.',
    };
  }

  async renderPdfPages(): Promise<Uint8Array[]> {
    return [];
  }

  async captureUrl(): Promise<RenderUrlCaptureResult> {
    return {
      ok: false,
      code: 'CHROMIUM_UNAVAILABLE',
      message: 'Live localhost snapshot is disabled in cloud mode.',
    };
  }

  async close(): Promise<void> {}
}

export function createDefaultScreenshotRenderer(config?: ServerRuntimeConfig): ScreenshotRenderer {
  if (config?.mode === 'cloud') {
    if (config.vision !== null) {
      return new RemoteVisionRenderer(config.vision);
    }
    return new DisabledScreenshotRenderer();
  }
  if (config && !config.capabilities.chromiumVision) {
    return new DisabledScreenshotRenderer();
  }
  return new LocalChromiumRenderer();
}
