import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Browser, BrowserContext } from 'playwright-core';
import {
  MAX_PDF_PREVIEW_PAGES,
  MAX_SCREENSHOT_HEIGHT_PX,
  type DomAuditMetrics,
} from '../shared/types.js';

export interface RenderCaptureInput {
  html: string;
  width: number;
  height: number;
  fullPage?: boolean;
  maxHeight?: number;
  serverOrigin: string;
  timeoutMs?: number;
}

export interface RenderCaptureResult {
  mode: 'chromium' | 'static_fallback';
  pngBytes?: Uint8Array;
  domMetrics?: DomAuditMetrics;
  fallbackReason?: string;
}

export interface ScreenshotRenderer {
  isAvailable(): Promise<boolean>;
  captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult>;
  renderPdfPages(pdfBytes: Uint8Array, maxPages?: number): Promise<Uint8Array[]>;
  close(): Promise<void>;
}

const DEFAULT_CAPTURE_TIMEOUT_MS = 15_000;
const IDLE_CLOSE_MS = 60_000;
const MAX_CONCURRENCY = 2;
const FONT_GRACE_WINDOW_MS = 2_000;

function findProjectRoot(startDir: string): string {
  let current = resolve(startDir);
  while (true) {
    if (existsSync(join(current, 'package.json'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return process.cwd();
    }
    current = parent;
  }
}

const PROJECT_ROOT = findProjectRoot(import.meta.dirname);

async function raceTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export class LocalChromiumRenderer implements ScreenshotRenderer {
  private browser: Browser | null = null;
  private launchPromise: Promise<Browser | null> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private activeCount = 0;
  private readonly waitQueue: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
  }> = [];
  private pdfJsCache: { moduleBytes: Buffer; workerBytes: Buffer } | null = null;

  private scheduleIdleClose(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
    if (this.activeCount > 0 || this.waitQueue.length > 0) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      void this.closeBrowser();
    }, IDLE_CLOSE_MS);
    this.idleTimer.unref?.();
  }

  private async closeBrowser(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const b = this.browser;
    this.browser = null;
    this.launchPromise = null;
    if (b) {
      await raceTimeout(b.close(), 2000, 'browser.close').catch(() => {});
    }
  }

  private async getBrowser(): Promise<Browser | null> {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }
    if (this.launchPromise) {
      return this.launchPromise;
    }
    this.launchPromise = (async () => {
      try {
        const pw = await import('playwright-core');
        const browser = await pw.chromium.launch({
          headless: true,
          args: ['--no-sandbox', '--disable-dev-shm-usage'],
        });
        browser.on('disconnected', () => {
          if (this.browser === browser) {
            this.browser = null;
          }
        });
        this.browser = browser;
        return browser;
      } catch {
        this.browser = null;
        return null;
      } finally {
        this.launchPromise = null;
      }
    })();
    return this.launchPromise;
  }

  private async acquireSlot(deadlineMs: number): Promise<void> {
    if (this.activeCount < MAX_CONCURRENCY) {
      this.activeCount += 1;
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = null;
      }
      return;
    }
    const remaining = deadlineMs - Date.now();
    if (remaining <= 0) {
      throw new Error('Render queue wait timed out');
    }
    await new Promise<void>((resolveWait, rejectWait) => {
      const entry = {
        resolve: () => {
          clearTimeout(timer);
          resolveWait();
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          rejectWait(err);
        },
      };
      const timer = setTimeout(() => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx >= 0) {
          this.waitQueue.splice(idx, 1);
        }
        rejectWait(new Error('Render queue wait timed out'));
      }, remaining);
      timer.unref?.();
      this.waitQueue.push(entry);
    });
    this.activeCount += 1;
  }

  private releaseSlot(): void {
    this.activeCount = Math.max(0, this.activeCount - 1);
    const next = this.waitQueue.shift();
    if (next) {
      next.resolve();
      return;
    }
    this.scheduleIdleClose();
  }

  private loadPdfJsAssets(): { moduleBytes: Buffer; workerBytes: Buffer } {
    if (this.pdfJsCache) {
      return this.pdfJsCache;
    }
    const candidates = [
      [
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.min.mjs'),
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
      ],
      [
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/build/pdf.min.mjs'),
        join(PROJECT_ROOT, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
      ],
    ];
    for (const [modPath, workerPath] of candidates) {
      if (existsSync(modPath!) && existsSync(workerPath!)) {
        this.pdfJsCache = {
          moduleBytes: readFileSync(modPath!),
          workerBytes: readFileSync(workerPath!),
        };
        return this.pdfJsCache;
      }
    }
    throw new Error('Locally bundled pdfjs-dist assets not found in node_modules');
  }

  async isAvailable(): Promise<boolean> {
    const browser = await this.getBrowser();
    return browser !== null;
  }

  async captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult> {
    const timeoutMs = input.timeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS;
    const deadlineMs = Date.now() + timeoutMs;

    try {
      await this.acquireSlot(deadlineMs);
    } catch (err) {
      return {
        mode: 'static_fallback',
        fallbackReason: err instanceof Error ? err.message : String(err),
      };
    }

    let context: BrowserContext | null = null;
    let shouldResetBrowser = false;

    try {
      const browser = await this.getBrowser();
      if (!browser) {
        return {
          mode: 'static_fallback',
          fallbackReason: 'Headless Chromium executable is unavailable.',
        };
      }

      const startMs = Date.now();
      const allowedOrigin = new URL(input.serverOrigin).origin;
      const fullPage = input.fullPage ?? true;
      const maxHeight = input.maxHeight ?? MAX_SCREENSHOT_HEIGHT_PX;
      const width = Math.max(200, Math.round(input.width));
      const height = Math.max(200, Math.round(input.height));

      const remainingBeforeCtx = Math.max(100, deadlineMs - Date.now());
      context = await raceTimeout(
        browser.newContext({
          viewport: { width, height },
          deviceScaleFactor: 1,
        }),
        remainingBeforeCtx,
        'browser.newContext',
      );

      await context.route('**/*', (route) => {
        const req = route.request();
        const urlStr = req.url();
        if (urlStr === 'about:blank' || urlStr.startsWith('data:') || urlStr.startsWith('blob:')) {
          return route.continue();
        }
        let parsed: URL;
        try {
          parsed = new URL(urlStr);
        } catch {
          return route.abort();
        }
        const method = req.method().toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          return route.abort();
        }
        if (
          parsed.origin === allowedOrigin &&
          (parsed.pathname.startsWith('/vendor/') || parsed.pathname.startsWith('/oc-assets/'))
        ) {
          return route.continue();
        }
        if (
          method === 'GET' &&
          (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com') &&
          Date.now() - startMs <= FONT_GRACE_WINDOW_MS
        ) {
          return route.continue();
        }
        return route.abort();
      });

      const page = await context.newPage();
      const runtimeErrors: string[] = [];
      page.on('pageerror', (err) => {
        runtimeErrors.push(err.message);
      });

      const runCapture = async (): Promise<RenderCaptureResult> => {
        await page.setContent(input.html, { waitUntil: 'load' });
        await page.evaluate(async () => {
          try {
            if (document.fonts && document.fonts.ready) {
              await Promise.race([
                document.fonts.ready,
                new Promise((resolve) => setTimeout(resolve, 1000)),
              ]);
            }
          } catch {
            // Ignore font readiness failures
          }
          await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 120)));
        });

        const evalMetrics = await page.evaluate(() => {
          const horizontalOverflowPx = Math.max(
            0,
            Math.round(document.documentElement.scrollWidth - window.innerWidth),
          );

          const brokenImages: string[] = [];
          for (const img of Array.from(document.querySelectorAll('img'))) {
            const src = img.getAttribute('src') || '';
            if (img.complete && img.naturalWidth === 0 && src) {
              brokenImages.push(src);
            }
          }

          function describe(el: Element): string {
            if (el.id) return '#' + el.id;
            const cls = (el.getAttribute('class') || '').trim().split(/\s+/)[0];
            return cls ? el.tagName.toLowerCase() + '.' + cls : el.tagName.toLowerCase();
          }

          function parseRgba(color: string): [number, number, number, number] | null {
            const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(color);
            if (!m) return null;
            return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
          }

          function blendOver(
            fg: [number, number, number, number],
            bg: [number, number, number],
          ): [number, number, number] {
            const a = fg[3];
            return [
              fg[0] * a + bg[0] * (1 - a),
              fg[1] * a + bg[1] * (1 - a),
              fg[2] * a + bg[2] * (1 - a),
            ];
          }

          function resolveBackgroundRgb(el: Element): [number, number, number] {
            const chain: Element[] = [];
            let cur: Element | null = el;
            while (cur) {
              chain.unshift(cur);
              cur = cur.parentElement;
            }
            let acc: [number, number, number] = [255, 255, 255];
            for (const node of chain) {
              const bg = parseRgba(getComputedStyle(node).backgroundColor);
              if (bg && bg[3] > 0) {
                acc = blendOver(bg, acc);
              }
            }
            return acc;
          }

          function luminance([r, g, b]: [number, number, number]): number {
            const toLin = (c: number) => {
              const s = c / 255;
              return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
          }

          function contrast(fg: [number, number, number], bg: [number, number, number]): number {
            const l1 = luminance(fg);
            const l2 = luminance(bg);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          }

          const clippedSelectors: string[] = [];
          const lowContrastSelectors: Array<{ selector: string; ratio: number; required: number }> = [];
          const seenClipped = new Set<string>();
          const seenContrast = new Set<string>();

          const allElements = Array.from(document.body ? document.body.querySelectorAll('*') : []);
          for (const el of allElements) {
            const style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
              continue;
            }
            const sel = describe(el);

            const hasDirectText = Array.from(el.childNodes).some(
              (n) => n.nodeType === 3 && (n.textContent || '').trim().length > 0,
            );
            if (!hasDirectText) {
              continue;
            }

            if (
              (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
              el.clientWidth > 0 &&
              el.scrollWidth > el.clientWidth + 2 &&
              !seenClipped.has(sel)
            ) {
              seenClipped.add(sel);
              clippedSelectors.push(sel);
            }

            const fgParsed = parseRgba(style.color);
            if (fgParsed && fgParsed[3] > 0.05) {
              const bgRgb = resolveBackgroundRgb(el);
              const fgRgb = blendOver(fgParsed, bgRgb);
              const ratio = contrast(fgRgb, bgRgb);
              const fontSize = parseFloat(style.fontSize) || 16;
              const fontWeight = parseInt(style.fontWeight, 10) || 400;
              const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
              const required = isLarge ? 3.0 : 4.5;
              if (ratio < required && !seenContrast.has(sel) && lowContrastSelectors.length < 25) {
                seenContrast.add(sel);
                lowContrastSelectors.push({
                  selector: sel,
                  ratio: Math.round(ratio * 100) / 100,
                  required,
                });
              }
            }
          }

          const docHeight = Math.max(
            document.documentElement.scrollHeight,
            document.body ? document.body.scrollHeight : 0,
          );

          return {
            horizontalOverflowPx,
            clippedSelectors,
            lowContrastSelectors,
            brokenImages,
            docHeight,
          };
        });

        let pngBuffer: Buffer;
        if (fullPage) {
          const targetHeight = Math.min(maxHeight, Math.max(height, evalMetrics.docHeight));
          pngBuffer = await page.screenshot({
            type: 'png',
            clip: { x: 0, y: 0, width, height: targetHeight },
            fullPage: true,
          });
        } else {
          pngBuffer = await page.screenshot({
            type: 'png',
            clip: { x: 0, y: 0, width, height },
          });
        }

        return {
          mode: 'chromium',
          pngBytes: new Uint8Array(pngBuffer),
          domMetrics: {
            horizontalOverflowPx: evalMetrics.horizontalOverflowPx,
            clippedSelectors: evalMetrics.clippedSelectors,
            lowContrastSelectors: evalMetrics.lowContrastSelectors,
            brokenImages: evalMetrics.brokenImages,
            runtimeErrors,
          },
        };
      };

      const remaining = Math.max(100, deadlineMs - Date.now());
      return await raceTimeout(runCapture(), remaining, 'captureHtml');
    } catch (err) {
      shouldResetBrowser = true;
      return {
        mode: 'static_fallback',
        fallbackReason: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (context) {
        try {
          await raceTimeout(context.close(), 600, 'context.close');
        } catch {
          shouldResetBrowser = true;
        }
      }
      if (shouldResetBrowser) {
        await this.closeBrowser();
      }
      this.releaseSlot();
    }
  }

  async renderPdfPages(
    pdfBytes: Uint8Array,
    maxPages = MAX_PDF_PREVIEW_PAGES,
  ): Promise<Uint8Array[]> {
    const browser = await this.getBrowser();
    if (!browser) {
      throw new Error('Headless Chromium unavailable for PDF rasterization');
    }

    const { moduleBytes, workerBytes } = this.loadPdfJsAssets();
    const deadlineMs = Date.now() + 20_000;
    await this.acquireSlot(deadlineMs);

    let context: BrowserContext | null = null;
    try {
      context = await browser.newContext({ viewport: { width: 1280, height: 1600 } });
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (url === 'https://open-canvas.local/render.html') {
          return route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: `<!DOCTYPE html><html><body style="margin:0;background:#fff"><canvas id="pdf-canvas"></canvas><script type="module">
              import * as pdfjs from 'https://open-canvas.local/pdfjs/pdf.min.mjs';
              pdfjs.GlobalWorkerOptions.workerSrc = 'https://open-canvas.local/pdfjs/pdf.worker.min.mjs';
              window.__ocPdfJs = pdfjs;
            </script></body></html>`,
          });
        }
        if (url === 'https://open-canvas.local/pdfjs/pdf.min.mjs') {
          return route.fulfill({
            status: 200,
            contentType: 'application/javascript; charset=utf-8',
            body: moduleBytes,
          });
        }
        if (url === 'https://open-canvas.local/pdfjs/pdf.worker.min.mjs') {
          return route.fulfill({
            status: 200,
            contentType: 'application/javascript; charset=utf-8',
            body: workerBytes,
          });
        }
        return route.abort();
      });

      const page = await context.newPage();
      await page.goto('https://open-canvas.local/render.html', { waitUntil: 'load' });
      await page.waitForFunction(() => Boolean((window as unknown as { __ocPdfJs?: unknown }).__ocPdfJs), {
        timeout: 10_000,
      });

      const base64Pdf = Buffer.from(pdfBytes).toString('base64');
      const pngBase64Pages = await raceTimeout(
        page.evaluate(
          async ({ b64, limit }) => {
            const binary = atob(b64);
            const data = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) {
              data[i] = binary.charCodeAt(i);
            }

            const pdfjs = (window as unknown as {
              __ocPdfJs: {
                getDocument: (opts: { data: Uint8Array }) => {
                  promise: Promise<{
                    numPages: number;
                    getPage: (n: number) => Promise<{
                      getViewport: (opts: { scale: number }) => { width: number; height: number };
                      render: (opts: {
                        canvasContext: CanvasRenderingContext2D;
                        viewport: { width: number; height: number };
                      }) => { promise: Promise<void> };
                    }>;
                    destroy: () => Promise<void>;
                  }>;
                };
              };
            }).__ocPdfJs;

            const doc = await pdfjs.getDocument({ data }).promise;
            const total = Math.min(doc.numPages, Math.max(1, limit));
            const canvas = document.getElementById('pdf-canvas') as HTMLCanvasElement;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              throw new Error('2D canvas context unavailable');
            }

            const results: string[] = [];
            for (let pageNo = 1; pageNo <= total; pageNo += 1) {
              const pdfPage = await doc.getPage(pageNo);
              const baseVp = pdfPage.getViewport({ scale: 1 });
              const scale = Math.min(2.5, 1280 / Math.max(1, baseVp.width));
              const vp = pdfPage.getViewport({ scale });
              canvas.width = Math.round(vp.width);
              canvas.height = Math.round(vp.height);
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
              const dataUrl = canvas.toDataURL('image/png');
              results.push(dataUrl.slice(dataUrl.indexOf(',') + 1));
            }
            if (typeof (doc as { destroy?: () => Promise<void> }).destroy === 'function') {
              await (doc as { destroy: () => Promise<void> }).destroy();
            }
            return results;
          },
          { b64: base64Pdf, limit: maxPages },
        ),
        Math.max(500, deadlineMs - Date.now()),
        'renderPdfPages',
      );

      return pngBase64Pages.map((b64) => new Uint8Array(Buffer.from(b64, 'base64')));
    } finally {
      if (context) {
        await raceTimeout(context.close(), 600, 'pdfContext.close').catch(() => {});
      }
      this.releaseSlot();
    }
  }

  async close(): Promise<void> {
    while (this.waitQueue.length > 0) {
      const entry = this.waitQueue.shift();
      entry?.reject(new Error('Renderer closed'));
    }
    await this.closeBrowser();
  }
}
