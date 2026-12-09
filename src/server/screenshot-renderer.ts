import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Browser, BrowserContext } from 'playwright-core';
import { validateLoopbackUrl } from '../shared/live-url.js';
import {
  type DomAuditMetrics,
  MAX_PDF_PREVIEW_PAGES,
  MAX_SCREENSHOT_HEIGHT_PX,
} from '../shared/types.js';

export type CaptureImageFormat = 'jpeg' | 'png';

export const DEFAULT_CHECKPOINT_MAX_WIDTH = 800;
export const DEFAULT_JPEG_QUALITY = 78;
export const PDF_PREVIEW_MAX_WIDTH = 800;
export const PDF_PREVIEW_JPEG_QUALITY = 0.78;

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
}

export interface RenderCaptureResult {
  mode: 'chromium' | 'static_fallback';
  imageBytes?: Uint8Array;
  mimeType?: 'image/jpeg' | 'image/png';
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
  captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult>;
  captureUrl?(input: RenderUrlCaptureInput): Promise<RenderUrlCaptureResult>;
  renderPdfPages(pdfBytes: Uint8Array, maxPages?: number): Promise<Uint8Array[]>;
  close(): Promise<void>;
}

const DEFAULT_CAPTURE_TIMEOUT_MS = 15_000;
const LIVE_CAPTURE_TIMEOUT_MS = 12_000;
const IDLE_CLOSE_MS = 300_000;
const MAX_CONCURRENCY = 4;
const FONT_GRACE_WINDOW_MS = 2_000;
const GOOGLE_FONTS_RE = /fonts\.(?:googleapis|gstatic)\.com/i;

class CaptureAbortedError extends Error {
  constructor(message = 'Live snapshot capture was aborted.') {
    super(message);
    this.name = 'CaptureAbortedError';
  }
}

// Executed in Playwright's browser context as raw JS strings so bundlers/runners with esbuild keepNames (e.g. tsx)
// never inject `__name(...)` helpers into serialized page.evaluate callbacks.
const FONT_SETTLE_SCRIPT = `(async () => {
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
})()`;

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

const DOM_AUDIT_SCRIPT = `(() => {
  const horizontalOverflowPx = Math.max(
    0,
    Math.round(document.documentElement.scrollWidth - window.innerWidth),
  );

  const brokenImages = [];
  for (const img of Array.from(document.querySelectorAll('img'))) {
    const src = img.getAttribute('src') || '';
    if (img.complete && img.naturalWidth === 0 && src) {
      brokenImages.push(src);
    }
  }

  function describe(el) {
    if (el.id) return '#' + el.id;
    const cls = (el.getAttribute('class') || '').trim().split(/\\s+/)[0];
    return cls ? el.tagName.toLowerCase() + '.' + cls : el.tagName.toLowerCase();
  }

  function parseRgba(color) {
    const commaMatch = /rgba?\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/i.exec(color);
    if (commaMatch) {
      return [
        Number(commaMatch[1]),
        Number(commaMatch[2]),
        Number(commaMatch[3]),
        commaMatch[4] !== undefined ? Number(commaMatch[4]) : 1,
      ];
    }
    const spaceMatch = /rgba?\\(\\s*([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)(?:\\s*\\/\\s*([\\d.]+%?))?\\s*\\)/i.exec(color);
    if (spaceMatch) {
      let alpha = 1;
      if (spaceMatch[4] !== undefined) {
        alpha = spaceMatch[4].endsWith('%')
          ? Number(spaceMatch[4].slice(0, -1)) / 100
          : Number(spaceMatch[4]);
      }
      return [Number(spaceMatch[1]), Number(spaceMatch[2]), Number(spaceMatch[3]), alpha];
    }
    return null;
  }

  function parseHexColor(hex) {
    const clean = hex.replace('#', '').trim();
    if (clean.length === 3 || clean.length === 4) {
      const r = parseInt(clean[0] + clean[0], 16);
      const g = parseInt(clean[1] + clean[1], 16);
      const b = parseInt(clean[2] + clean[2], 16);
      const a = clean.length === 4 ? parseInt(clean[3] + clean[3], 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return [r, g, b, a];
    }
    if (clean.length === 6 || clean.length === 8) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return [r, g, b, a];
    }
    return null;
  }

  function extractLinearGradientLayers(bgImage) {
    if (!bgImage || bgImage === 'none' || !/linear-gradient\\s*\\(/i.test(bgImage)) {
      return [];
    }
    const layers = [];
    const re = /linear-gradient\\s*\\(/gi;
    let match;
    while ((match = re.exec(bgImage)) !== null) {
      let depth = 1;
      let idx = match.index + match[0].length;
      const start = idx;
      while (idx < bgImage.length && depth > 0) {
        const ch = bgImage[idx];
        if (ch === '(') depth += 1;
        else if (ch === ')') depth -= 1;
        idx += 1;
      }
      if (depth !== 0) continue;
      const body = bgImage.slice(start, idx - 1);
      const stops = [];
      const tokenRe = /rgba?\\([^)]+\\)|#[0-9a-fA-F]{3,8}\\b/gi;
      let tok;
      while ((tok = tokenRe.exec(body)) !== null) {
        const parsed = tok[0][0] === '#' ? parseHexColor(tok[0]) : parseRgba(tok[0]);
        if (parsed) {
          stops.push(parsed);
        }
      }
      if (stops.length > 0) {
        layers.push(stops);
      }
      re.lastIndex = idx;
    }
    return layers;
  }

  function blendOver(fg, bg) {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
    ];
  }

  function dedupeCandidates(list) {
    const out = [];
    const seen = new Set();
    for (const rgb of list) {
      const key = Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(rgb);
        if (out.length >= 16) break;
      }
    }
    return out;
  }

  function resolveBackgroundCandidates(el) {
    const chain = [];
    let cur = el;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentElement;
    }
    let candidates = [[255, 255, 255]];
    for (const node of chain) {
      const cs = getComputedStyle(node);
      const bg = parseRgba(cs.backgroundColor);
      if (bg && bg[3] > 0) {
        candidates = dedupeCandidates(candidates.map((base) => blendOver(bg, base)));
      }
      const layers = extractLinearGradientLayers(cs.backgroundImage);
      if (layers.length > 0) {
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          const next = [];
          for (const base of candidates) {
            for (const stop of layers[i]) {
              next.push(blendOver(stop, base));
            }
          }
          if (next.length > 0) {
            candidates = dedupeCandidates(next);
          }
        }
      }
    }
    return candidates;
  }

  function luminance(rgb) {
    const toLin = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2]);
  }

  function contrast(fg, bg) {
    const l1 = luminance(fg);
    const l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  const clippedSelectors = [];
  const lowContrastSelectors = [];
  const seenClipped = new Set();
  const seenContrast = new Set();
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'META', 'LINK', 'TITLE']);
  const LEAF_MEDIA_TAGS = new Set(['IMG', 'SVG', 'CANVAS', 'VIDEO', 'INPUT', 'BUTTON', 'HR']);
  const visibleFontSizes = [];
  let maxVisibleBottom = 0;

  const allElements = Array.from(document.body ? document.body.querySelectorAll('*') : []);
  for (const el of allElements) {
    if (SKIP_TAGS.has(el.tagName)) {
      continue;
    }
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      continue;
    }
    const sel = describe(el);
    const elRect = el.getBoundingClientRect();

    if (LEAF_MEDIA_TAGS.has(el.tagName) && elRect.width > 0 && elRect.height > 0) {
      if (elRect.bottom > maxVisibleBottom) {
        maxVisibleBottom = elRect.bottom;
      }
    }

    const directTextNodes = Array.from(el.childNodes).filter(
      (n) => n.nodeType === 3 && (n.textContent || '').trim().length > 0,
    );
    const hasDirectText = directTextNodes.length > 0;
    if (!hasDirectText) {
      continue;
    }

    if (elRect.width > 0 && elRect.height > 0) {
      let measuredTextBottom = 0;
      for (const textNode of directTextNodes) {
        try {
          const range = document.createRange();
          range.selectNodeContents(textNode);
          const tRect = range.getBoundingClientRect();
          if (tRect.width > 0 && tRect.height > 0 && tRect.bottom > measuredTextBottom) {
            measuredTextBottom = tRect.bottom;
          }
        } catch {
          // Ignore range measurement errors
        }
      }
      if (measuredTextBottom > maxVisibleBottom) {
        maxVisibleBottom = measuredTextBottom;
      } else if (measuredTextBottom === 0 && elRect.bottom > maxVisibleBottom) {
        maxVisibleBottom = elRect.bottom;
      }
    }

    const isIntentionalEllipsis =
      style.textOverflow === 'ellipsis' &&
      (style.whiteSpace === 'nowrap' ||
        (style.webkitLineClamp && style.webkitLineClamp !== 'none'));
    if (
      !isIntentionalEllipsis &&
      (style.overflowX === 'hidden' || style.overflowX === 'clip') &&
      el.clientWidth > 0 &&
      el.scrollWidth > el.clientWidth + 2 &&
      !seenClipped.has(sel)
    ) {
      seenClipped.add(sel);
      clippedSelectors.push(sel);
    }

    const fontSize = parseFloat(style.fontSize) || 16;
    if (elRect.width > 0 && elRect.height > 0 && fontSize > 0) {
      visibleFontSizes.push(fontSize);
    }

    const fgParsed = parseRgba(style.color);
    if (fgParsed && fgParsed[3] > 0.05) {
      const bgCandidates = resolveBackgroundCandidates(el);
      let minRatio = Infinity;
      for (const bgRgb of bgCandidates) {
        const fgRgb = blendOver(fgParsed, bgRgb);
        const r = contrast(fgRgb, bgRgb);
        if (r < minRatio) {
          minRatio = r;
        }
      }
      const ratio = minRatio === Infinity ? 21 : minRatio;
      const fontWeight = parseInt(style.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const required = isLarge ? 3.0 : 4.5;
      if (ratio < required && !seenContrast.has(sel) && lowContrastSelectors.length < 25) {
        seenContrast.add(sel);
        const textSnippet = directTextNodes
          .map((n) => (n.textContent || '').trim())
          .filter(Boolean)
          .join(' ')
          .replace(/\\s+/g, ' ')
          .slice(0, 24);
        lowContrastSelectors.push({
          selector: sel,
          ratio: Math.floor(ratio * 100) / 100,
          required,
          ...(textSnippet ? { textSnippet } : {}),
        });
      }
    }
  }

  const docHeight = Math.max(
    document.documentElement.scrollHeight,
    document.body ? document.body.scrollHeight : 0,
  );

  const hasBodyText = Boolean(document.body && (document.body.innerText || '').trim().length > 0);
  const contentFillRatio =
    hasBodyText && window.innerHeight > 0
      ? Math.max(0, Math.min(1, Math.round((maxVisibleBottom / window.innerHeight) * 1000) / 1000))
      : undefined;

  let typographyScaleRatio = undefined;
  if (visibleFontSizes.length >= 4) {
    const sorted = visibleFontSizes.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const maxSize = sorted[sorted.length - 1];
    if (median > 0) {
      typographyScaleRatio = Math.round((maxSize / median) * 1000) / 1000;
    }
  }

  return {
    horizontalOverflowPx,
    clippedSelectors,
    lowContrastSelectors,
    brokenImages,
    docHeight,
    contentFillRatio,
    typographyScaleRatio,
  };
})()`;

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
    if (this.browser?.isConnected()) {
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

  private async acquireSlot(deadlineMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new CaptureAbortedError();
    }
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
      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
      };
      const entry = {
        resolve: () => {
          cleanup();
          resolveWait();
        },
        reject: (err: Error) => {
          cleanup();
          rejectWait(err);
        },
      };
      const onAbort = () => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx >= 0) {
          this.waitQueue.splice(idx, 1);
        }
        entry.reject(new CaptureAbortedError());
      };
      const timer = setTimeout(() => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx >= 0) {
          this.waitQueue.splice(idx, 1);
        }
        entry.reject(new Error('Render queue wait timed out'));
      }, remaining);
      timer.unref?.();
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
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
      const includeScreenshot = input.includeScreenshot ?? true;
      const domAudit = input.domAudit ?? true;
      const format: CaptureImageFormat = input.format ?? 'png';
      const jpegQuality = Math.min(
        100,
        Math.max(1, Math.round(input.quality ?? DEFAULT_JPEG_QUALITY)),
      );
      const deviceScaleFactor =
        input.maxWidth !== undefined && input.maxWidth > 0
          ? Math.min(1, input.maxWidth / width)
          : 1;

      const remainingBeforeCtx = Math.max(100, deadlineMs - Date.now());
      context = await raceTimeout(
        browser.newContext({
          viewport: { width, height },
          deviceScaleFactor,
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

      const usesGoogleFonts = GOOGLE_FONTS_RE.test(input.html);
      const runCapture = async (): Promise<RenderCaptureResult> => {
        await page.setContent(input.html, { waitUntil: 'load' });
        await page.evaluate(usesGoogleFonts ? FONT_SETTLE_SCRIPT : FONT_SETTLE_LOCAL_SCRIPT);

        let evalMetrics: (DomAuditMetrics & { docHeight: number }) | undefined;
        if (domAudit) {
          evalMetrics = (await page.evaluate(DOM_AUDIT_SCRIPT)) as DomAuditMetrics & {
            docHeight: number;
          };
        }

        let imageBytes: Uint8Array | undefined;
        let mimeType: 'image/jpeg' | 'image/png' | undefined;
        if (includeScreenshot) {
          const screenshotOpts =
            format === 'jpeg'
              ? ({ type: 'jpeg', quality: jpegQuality } as const)
              : ({ type: 'png' } as const);

          let buf: Buffer;
          if (fullPage) {
            const docHeight =
              evalMetrics?.docHeight ??
              ((await page.evaluate(
                'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)',
              )) as number);
            const targetHeight = Math.min(maxHeight, Math.max(height, docHeight));
            buf = await page.screenshot({
              ...screenshotOpts,
              clip: { x: 0, y: 0, width, height: targetHeight },
              fullPage: true,
            });
          } else {
            buf = await page.screenshot({
              ...screenshotOpts,
              clip: { x: 0, y: 0, width, height },
            });
          }
          imageBytes = new Uint8Array(buf);
          mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
        }

        return {
          mode: 'chromium',
          ...(imageBytes ? { imageBytes, mimeType } : {}),
          ...(imageBytes && mimeType === 'image/png' ? { pngBytes: imageBytes } : {}),
          ...(evalMetrics
            ? {
                domMetrics: {
                  horizontalOverflowPx: evalMetrics.horizontalOverflowPx,
                  clippedSelectors: evalMetrics.clippedSelectors,
                  lowContrastSelectors: evalMetrics.lowContrastSelectors,
                  brokenImages: evalMetrics.brokenImages,
                  runtimeErrors,
                  ...(evalMetrics.contentFillRatio !== undefined
                    ? { contentFillRatio: evalMetrics.contentFillRatio }
                    : {}),
                  ...(evalMetrics.typographyScaleRatio !== undefined
                    ? { typographyScaleRatio: evalMetrics.typographyScaleRatio }
                    : {}),
                },
              }
            : {}),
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
      await this.acquireSlot(deadlineMs, input.signal);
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

    let browser: Browser | null = null;
    let context: BrowserContext | null = null;
    let shouldResetBrowser = false;
    let aborted = Boolean(input.signal?.aborted);
    let forbiddenTargetMessage: string | null = null;
    let onAbort: (() => void) | null = null;

    try {
      browser = await this.getBrowser();
      if (!browser) {
        return {
          ok: false,
          code: 'CHROMIUM_UNAVAILABLE',
          message: 'Headless Chromium executable is unavailable.',
        };
      }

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
        const reqUrl = req.url();
        if (reqUrl === 'about:blank' || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
          return route.continue();
        }
        const method = req.method().toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
            forbiddenTargetMessage = 'Blocked non-loopback navigation target.';
          }
          return route.abort();
        }
        if (validateLoopbackUrl(reqUrl).ok) {
          return route.continue();
        }
        try {
          const parsedSub = new URL(reqUrl);
          if (
            method === 'GET' &&
            (parsedSub.hostname === 'fonts.googleapis.com' ||
              parsedSub.hostname === 'fonts.gstatic.com') &&
            Date.now() - startMs <= FONT_GRACE_WINDOW_MS
          ) {
            return route.continue();
          }
        } catch {
          // Fall through to abort invalid URL
        }
        if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
          forbiddenTargetMessage = 'Blocked non-loopback navigation target.';
        }
        return route.abort();
      });

      const cdp = await context.newCDPSession(page);
      const frameTree = await cdp.send('Page.getFrameTree');
      const mainFrameId = frameTree.frameTree.frame.id;

      cdp.on('Fetch.requestPaused', (event) => {
        const method = event.request.method.toUpperCase();
        const reqUrl = event.request.url;
        const isMainFrame = event.resourceType === 'Document' && event.frameId === mainFrameId;

        if (isMainFrame) {
          const allowedMain =
            (method === 'GET' || method === 'HEAD') && validateLoopbackUrl(reqUrl).ok;
          if (!allowedMain) {
            forbiddenTargetMessage = 'Blocked non-loopback navigation target.';
            void cdp
              .send('Fetch.failRequest', {
                requestId: event.requestId,
                errorReason: 'BlockedByClient',
              })
              .catch(() => {});
            return;
          }
          void cdp.send('Fetch.continueRequest', { requestId: event.requestId }).catch(() => {});
          return;
        }

        if (reqUrl === 'about:blank' || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
          void cdp.send('Fetch.continueRequest', { requestId: event.requestId }).catch(() => {});
          return;
        }

        if (method !== 'GET' && method !== 'HEAD') {
          void cdp
            .send('Fetch.failRequest', {
              requestId: event.requestId,
              errorReason: 'BlockedByClient',
            })
            .catch(() => {});
          return;
        }

        if (validateLoopbackUrl(reqUrl).ok) {
          void cdp.send('Fetch.continueRequest', { requestId: event.requestId }).catch(() => {});
          return;
        }

        try {
          const parsedSub = new URL(reqUrl);
          if (
            method === 'GET' &&
            (parsedSub.hostname === 'fonts.googleapis.com' ||
              parsedSub.hostname === 'fonts.gstatic.com') &&
            Date.now() - startMs <= FONT_GRACE_WINDOW_MS
          ) {
            void cdp.send('Fetch.continueRequest', { requestId: event.requestId }).catch(() => {});
            return;
          }
        } catch {
          // Fall through to block invalid subresource URL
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
      if (browser && !browser.isConnected()) {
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
      if ((err instanceof Error && err.name === 'TimeoutError') || /timed out|timeout/i.test(msg)) {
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
              window.__ocRenderPdfPages = async (b64, limit) => {
                const binary = atob(b64);
                const data = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i += 1) {
                  data[i] = binary.charCodeAt(i);
                }
                const doc = await pdfjs.getDocument({ data }).promise;
                const total = Math.min(doc.numPages, Math.max(1, limit));
                const canvas = document.getElementById('pdf-canvas');
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                  throw new Error('2D canvas context unavailable');
                }
                const results = [];
                for (let pageNo = 1; pageNo <= total; pageNo += 1) {
                  const pdfPage = await doc.getPage(pageNo);
                  const baseVp = pdfPage.getViewport({ scale: 1 });
                  const scale = Math.min(2.5, ${PDF_PREVIEW_MAX_WIDTH} / Math.max(1, baseVp.width));
                  const vp = pdfPage.getViewport({ scale });
                  canvas.width = Math.min(${PDF_PREVIEW_MAX_WIDTH}, Math.round(vp.width));
                  canvas.height = Math.round(vp.height);
                  ctx.fillStyle = '#ffffff';
                  ctx.fillRect(0, 0, canvas.width, canvas.height);
                  await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
                  const dataUrl = canvas.toDataURL('image/jpeg', ${PDF_PREVIEW_JPEG_QUALITY});
                  results.push(dataUrl.slice(dataUrl.indexOf(',') + 1));
                }
                if (typeof doc.destroy === 'function') {
                  await doc.destroy();
                }
                return results;
              };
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
      await page.waitForFunction('typeof window.__ocRenderPdfPages === "function"', {
        timeout: 10_000,
      });

      const base64Pdf = Buffer.from(pdfBytes).toString('base64');
      const evalExpr = `window.__ocRenderPdfPages(${JSON.stringify(base64Pdf)}, ${Math.max(1, Math.trunc(maxPages))})`;
      const pngBase64Pages = await raceTimeout(
        page.evaluate(evalExpr) as Promise<string[]>,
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
