import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import {
  MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX,
  MAX_PDF_PREVIEW_PAGES,
  MAX_SCREENSHOT_HEIGHT_PX,
} from '../../shared/types.js';
import { InvalidJsonError, PayloadTooLargeError, readJsonBody } from '../routes/context.js';
import type {
  InlineCaptureAsset,
  RenderCaptureInput,
  RenderCaptureResult,
} from '../screenshot-renderer.js';
import { type ChromiumEngineStats, VIRTUAL_VISION_ORIGIN } from './chromium-engine.js';

export const VISION_MAX_BODY_BYTES = 20 * 1024 * 1024;
export const VISION_MAX_TIMEOUT_MS = 25_000;
export const VISION_MIN_TIMEOUT_MS = 1_000;
export const VISION_MAX_WIDTH = 4096;
export const VISION_MIN_DIMENSION = 200;
export const DEFAULT_VISION_PORT = 4322;
export const DEFAULT_VISION_MAX_CONCURRENCY = 2;
export const DEFAULT_VISION_MAX_RENDERS_BEFORE_RECYCLE = 100;

export interface VisionEngineLike {
  checkExecutable(): Promise<boolean>;
  getStats(): ChromiumEngineStats;
  captureHtml(input: RenderCaptureInput): Promise<RenderCaptureResult>;
  renderPdfPages(pdfBytes: Uint8Array, maxPages?: number): Promise<Uint8Array[]>;
  close(): Promise<void>;
}

export interface CreateVisionAppOptions {
  token: string;
  engine: VisionEngineLike;
}

export interface StartVisionServerOptions {
  port?: number;
  host?: string;
  token: string;
  engine: VisionEngineLike;
}

export interface VisionServerHandle {
  url: string;
  port: number;
  host: string;
  close: () => Promise<void>;
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function isAuthorizedBearer(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader) {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) {
    return false;
  }
  const provided = match[1]?.trim() ?? '';
  if (!provided || !expectedToken) {
    return false;
  }
  return timingSafeEqual(sha256(provided), sha256(expectedToken));
}

function clampFiniteInt(raw: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function validateInlineAssets(raw: unknown): Record<string, InlineCaptureAsset> | undefined | null {
  if (raw === undefined) {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const out: Record<string, InlineCaptureAsset> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || key.includes('/') || key.includes('..')) {
      return null;
    }
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      return null;
    }
    const entry = val as { mimeType?: unknown; base64?: unknown };
    if (
      typeof entry.mimeType !== 'string' ||
      entry.mimeType.trim().length === 0 ||
      typeof entry.base64 !== 'string'
    ) {
      return null;
    }
    out[key] = {
      mimeType: entry.mimeType.trim(),
      base64: entry.base64,
    };
  }
  return out;
}

function handleVisionBodyError(err: unknown): {
  status: 400 | 413 | 500;
  body: Record<string, string>;
} {
  if (err instanceof PayloadTooLargeError) {
    return { status: 413, body: { error: err.message, code: err.code } };
  }
  if (err instanceof InvalidJsonError) {
    return { status: 400, body: { error: err.message, code: err.code } };
  }
  const message = err instanceof Error ? err.message : 'Internal Server Error';
  return { status: 500, body: { error: message, code: 'INTERNAL_ERROR' } };
}

/**
 * Creates the Hono HTTP application for the isolated `open-canvas-vision` sidecar.
 */
export function createVisionApp(options: CreateVisionAppOptions): Hono {
  const { token, engine } = options;
  const app = new Hono();

  app.get('/health', async (c) => {
    const chromiumReady = await engine.checkExecutable();
    const stats = engine.getStats();
    if (!chromiumReady) {
      return c.json(
        {
          status: 'error',
          chromiumReady: false,
          activeRenders: stats.activeRenders,
          rendersSinceLaunch: stats.rendersSinceLaunch,
        },
        503,
      );
    }
    return c.json({
      status: 'ok',
      chromiumReady: true,
      activeRenders: stats.activeRenders,
      rendersSinceLaunch: stats.rendersSinceLaunch,
    });
  });

  app.use('/v1/*', async (c, next) => {
    if (!isAuthorizedBearer(c.req.header('authorization'), token)) {
      return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
    }
    await next();
  });

  app.post('/v1/capture-html', async (c) => {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(c, { maxBytes: VISION_MAX_BODY_BYTES });
    } catch (err) {
      const mapped = handleVisionBodyError(err);
      return c.json(mapped.body, mapped.status);
    }

    if (typeof body.html !== 'string' || body.html.length === 0) {
      return c.json({ error: 'html must be a non-empty string.', code: 'VALIDATION_ERROR' }, 400);
    }
    if (
      typeof body.width !== 'number' ||
      !Number.isFinite(body.width) ||
      typeof body.height !== 'number' ||
      !Number.isFinite(body.height)
    ) {
      return c.json(
        { error: 'width and height must be finite numbers.', code: 'VALIDATION_ERROR' },
        400,
      );
    }

    const assets = validateInlineAssets(body.assets);
    if (assets === null) {
      return c.json({ error: 'assets must be a valid asset map.', code: 'VALIDATION_ERROR' }, 400);
    }

    const width = clampFiniteInt(body.width, VISION_MIN_DIMENSION, VISION_MAX_WIDTH);
    const height = clampFiniteInt(body.height, VISION_MIN_DIMENSION, MAX_SCREENSHOT_HEIGHT_PX);
    const maxHeight =
      typeof body.maxHeight === 'number' && Number.isFinite(body.maxHeight)
        ? clampFiniteInt(body.maxHeight, VISION_MIN_DIMENSION, MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX)
        : undefined;
    const timeoutMs =
      typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
        ? clampFiniteInt(body.timeoutMs, VISION_MIN_TIMEOUT_MS, VISION_MAX_TIMEOUT_MS)
        : undefined;
    const format =
      body.format === 'jpeg' || body.format === 'png' || body.format === 'webp'
        ? body.format
        : undefined;
    const quality =
      typeof body.quality === 'number' && Number.isFinite(body.quality)
        ? clampFiniteInt(body.quality, 1, 100)
        : undefined;
    const maxWidth =
      typeof body.maxWidth === 'number' && Number.isFinite(body.maxWidth)
        ? clampFiniteInt(body.maxWidth, 100, VISION_MAX_WIDTH)
        : undefined;

    const result = await engine.captureHtml({
      html: body.html,
      width,
      height,
      ...(typeof body.fullPage === 'boolean' ? { fullPage: body.fullPage } : {}),
      ...(maxHeight !== undefined ? { maxHeight } : {}),
      serverOrigin: VIRTUAL_VISION_ORIGIN,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(typeof body.includeScreenshot === 'boolean'
        ? { includeScreenshot: body.includeScreenshot }
        : {}),
      ...(typeof body.domAudit === 'boolean' ? { domAudit: body.domAudit } : {}),
      ...(format !== undefined ? { format } : {}),
      ...(quality !== undefined ? { quality } : {}),
      ...(maxWidth !== undefined ? { maxWidth } : {}),
      ...(assets !== undefined ? { assets } : {}),
    });

    return c.json({
      mode: result.mode,
      ...(result.imageBytes
        ? { imageBase64: Buffer.from(result.imageBytes).toString('base64') }
        : {}),
      ...(result.mimeType ? { mimeType: result.mimeType } : {}),
      ...(result.domMetrics ? { domMetrics: result.domMetrics } : {}),
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
    });
  });

  app.post('/v1/render-pdf', async (c) => {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(c, { maxBytes: VISION_MAX_BODY_BYTES });
    } catch (err) {
      const mapped = handleVisionBodyError(err);
      return c.json(mapped.body, mapped.status);
    }

    if (typeof body.pdfBase64 !== 'string' || body.pdfBase64.trim().length === 0) {
      return c.json(
        { error: 'pdfBase64 must be a non-empty base64 string.', code: 'VALIDATION_ERROR' },
        400,
      );
    }

    const maxPages =
      typeof body.maxPages === 'number' && Number.isFinite(body.maxPages)
        ? clampFiniteInt(body.maxPages, 1, MAX_PDF_PREVIEW_PAGES)
        : MAX_PDF_PREVIEW_PAGES;

    const pdfBytes = new Uint8Array(Buffer.from(body.pdfBase64, 'base64'));
    if (pdfBytes.byteLength === 0) {
      return c.json({ error: 'Decoded PDF payload is empty.', code: 'VALIDATION_ERROR' }, 400);
    }

    try {
      const pages = await engine.renderPdfPages(pdfBytes, maxPages);
      return c.json({
        pagesBase64: pages.map((pageBytes) => Buffer.from(pageBytes).toString('base64')),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'PDF render failed.';
      return c.json({ error: message, code: 'PDF_RENDER_FAILED' }, 500);
    }
  });

  app.all('/health', (c) => c.text('Method Not Allowed', 405, { Allow: 'GET' }));
  app.all('/v1/capture-html', (c) => c.text('Method Not Allowed', 405, { Allow: 'POST' }));
  app.all('/v1/render-pdf', (c) => c.text('Method Not Allowed', 405, { Allow: 'POST' }));
  app.all('*', (c) => c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404));

  return app;
}

/**
 * Starts the standalone `open-canvas-vision` HTTP server on the configured host/port.
 */
export async function startVisionServer(
  options: StartVisionServerOptions,
): Promise<VisionServerHandle> {
  const host = options.host ?? '0.0.0.0';
  const requestedPort = options.port ?? DEFAULT_VISION_PORT;
  const app = createVisionApp({ token: options.token, engine: options.engine });
  const requestListener = getRequestListener(app.fetch);
  const httpServer: Server = createServer(requestListener);

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(requestedPort, host, () => {
      httpServer.removeListener('error', rejectListen);
      resolveListen();
    });
  });

  const addr = httpServer.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;

  return {
    url: `http://${displayHost}:${boundPort}`,
    port: boundPort,
    host,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        httpServer.close(() => resolveClose());
      });
      await options.engine.close().catch(() => {});
    },
  };
}
