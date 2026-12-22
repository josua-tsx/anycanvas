import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { captureArtboardScreenshot } from '../../src/server/quality-service.js';
import { RemoteVisionRenderer } from '../../src/server/remote-vision-renderer.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { resolveVendorAsset } from '../../src/server/vendor.js';
import {
  ChromiumEngine,
  checkChromiumExecutable,
  VIRTUAL_VISION_ORIGIN,
} from '../../src/server/vision/chromium-engine.js';
import {
  startVisionServer,
  VISION_MAX_BODY_BYTES,
  type VisionEngineLike,
  type VisionServerHandle,
} from '../../src/server/vision/server.js';
import {
  MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX,
  MAX_SCREENSHOT_HEIGHT_PX,
} from '../../src/shared/types.js';

const handles: VisionServerHandle[] = [];
const httpServers: http.Server[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (handles.length > 0) {
    await handles.pop()?.close();
  }
  while (httpServers.length > 0) {
    const s = httpServers.pop();
    if (s) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const MINIMAL_PDF_BYTES = Buffer.from(
  `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 44 >> stream
BT /F1 18 Tf 24 140 Td (Vision Sidecar) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000335 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
405
%%EOF`,
  'utf8',
);

describe('open-canvas-vision sidecar HTTP contract (AC-2)', () => {
  it('enforces /health readiness, Bearer auth, 400/413/405 validation, clamping, and RemoteVisionRenderer round-trip', async () => {
    let executableReady = true;
    const capturedInputs: Array<{
      width: number;
      height: number;
      timeoutMs?: number;
      assets?: Record<string, { mimeType: string; base64: string }>;
    }> = [];
    const pdfCalls: Array<{ bytesLen: number; maxPages?: number }> = [];

    const stubEngine: VisionEngineLike = {
      checkExecutable: async () => executableReady,
      getStats: () => ({ activeRenders: 0, rendersSinceLaunch: 3 }),
      captureHtml: async (input) => {
        capturedInputs.push({
          width: input.width,
          height: input.height,
          timeoutMs: input.timeoutMs,
          assets: input.assets,
        });
        return {
          mode: 'chromium',
          imageBytes: new Uint8Array([255, 216, 255]),
          mimeType: 'image/jpeg',
          domMetrics: {
            horizontalOverflowPx: 0,
            clippedSelectors: [],
            lowContrastSelectors: [],
            brokenImages: [],
            runtimeErrors: [],
            contentFillRatio: 0.8,
            typographyScaleRatio: 2.1,
          },
        };
      },
      renderPdfPages: async (pdfBytes, maxPages) => {
        pdfCalls.push({ bytesLen: pdfBytes.byteLength, maxPages });
        return [new Uint8Array([255, 216, 255, 217])];
      },
      close: async () => {},
    };

    const server = await startVisionServer({
      port: 0,
      host: '127.0.0.1',
      token: 'super-secret-vision-token',
      engine: stubEngine,
    });
    handles.push(server);

    const healthOk = await fetch(`${server.url}/health`);
    expect(healthOk.status).toBe(200);
    expect(await healthOk.json()).toEqual({
      status: 'ok',
      chromiumReady: true,
      activeRenders: 0,
      rendersSinceLaunch: 3,
    });

    executableReady = false;
    const healthDown = await fetch(`${server.url}/health`);
    expect(healthDown.status).toBe(503);
    expect(await healthDown.json()).toMatchObject({ status: 'error', chromiumReady: false });
    executableReady = true;

    // Missing or wrong Bearer token -> 401
    const unauthHeadersList: Array<Record<string, string>> = [
      { 'Content-Type': 'application/json' },
      { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
      { 'Content-Type': 'application/json', Authorization: 'Basic abc' },
    ];
    for (const headers of unauthHeadersList) {
      const r1 = await fetch(`${server.url}/v1/capture-html`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ html: '<div/>', width: 800, height: 600 }),
      });
      expect(r1.status).toBe(401);

      const r2 = await fetch(`${server.url}/v1/render-pdf`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ pdfBase64: 'JVBERi0=' }),
      });
      expect(r2.status).toBe(401);
    }

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer super-secret-vision-token',
    };

    // Method/path guards
    expect((await fetch(`${server.url}/health`, { method: 'POST' })).status).toBe(405);
    expect(
      (
        await fetch(`${server.url}/v1/capture-html`, {
          method: 'GET',
          headers: { Authorization: authHeaders.Authorization },
        })
      ).status,
    ).toBe(405);
    expect((await fetch(`${server.url}/unknown`, { method: 'GET' })).status).toBe(404);

    // Invalid JSON / missing fields -> 400
    expect(
      (
        await fetch(`${server.url}/v1/capture-html`, {
          method: 'POST',
          headers: authHeaders,
          body: '{not-json',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${server.url}/v1/capture-html`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ html: '', width: 800, height: 600 }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${server.url}/v1/render-pdf`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ pdfBase64: '' }),
        })
      ).status,
    ).toBe(400);

    // Oversized body -> 413
    const oversized = 'a'.repeat(VISION_MAX_BODY_BYTES + 1024);
    const tooLargeRes = await fetch(`${server.url}/v1/capture-html`, {
      method: 'POST',
      headers: authHeaders,
      body: oversized,
    });
    expect(tooLargeRes.status).toBe(413);

    // Structured JSON 500 when renderPdfPages throws
    const failingServer = await startVisionServer({
      port: 0,
      host: '127.0.0.1',
      token: 'super-secret-vision-token',
      engine: {
        checkExecutable: async () => true,
        getStats: () => ({ activeRenders: 0, rendersSinceLaunch: 0 }),
        captureHtml: async () => ({ mode: 'static_fallback', fallbackReason: 'unused' }),
        renderPdfPages: async () => {
          throw new Error('Corrupt PDF stream');
        },
        close: async () => {},
      },
    });
    try {
      const pdfFailRes = await fetch(`${failingServer.url}/v1/render-pdf`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ pdfBase64: Buffer.from('bad').toString('base64') }),
      });
      expect(pdfFailRes.status).toBe(500);
      expect(await pdfFailRes.json()).toEqual({
        error: 'Corrupt PDF stream',
        code: 'PDF_RENDER_FAILED',
      });
    } finally {
      await failingServer.close();
    }

    // Authorized capture-html via RemoteVisionRenderer (clamps dimensions + timeout)
    const renderer = new RemoteVisionRenderer({
      url: server.url,
      token: 'super-secret-vision-token',
      rateLimitPerMin: 30,
      thumbnailRateLimitPerMin: 60,
      timeoutMs: 20_000,
    });
    expect(await renderer.isAvailable()).toBe(true);
    expect('captureUrl' in renderer).toBe(false);

    const captured = await renderer.captureHtml({
      html: '<div>Hello</div>',
      width: 9999,
      height: 99999,
      timeoutMs: 60_000,
      serverOrigin: VIRTUAL_VISION_ORIGIN,
      format: 'jpeg',
      assets: {
        'sample.png': {
          mimeType: 'image/png',
          base64: TINY_PNG_BYTES.toString('base64'),
        },
      },
    });
    expect(captured.mode).toBe('chromium');
    expect(captured.mimeType).toBe('image/jpeg');
    expect(captured.imageBytes).toEqual(new Uint8Array([255, 216, 255]));
    expect(captured.domMetrics?.contentFillRatio).toBe(0.8);
    expect(capturedInputs[0]).toEqual({
      width: 4096,
      height: MAX_SCREENSHOT_HEIGHT_PX,
      timeoutMs: 25_000,
      assets: {
        'sample.png': {
          mimeType: 'image/png',
          base64: TINY_PNG_BYTES.toString('base64'),
        },
      },
    });

    // Authorized render-pdf via RemoteVisionRenderer
    const pages = await renderer.renderPdfPages(MINIMAL_PDF_BYTES, 2);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toEqual(new Uint8Array([255, 216, 255, 217]));
    expect(pdfCalls[0]).toEqual({ bytesLen: MINIMAL_PDF_BYTES.byteLength, maxPages: 2 });

    // Bad token in RemoteVisionRenderer degrades captureHtml cleanly and throws on renderPdfPages
    const badRenderer = new RemoteVisionRenderer({
      url: server.url,
      token: 'wrong-token',
      rateLimitPerMin: 30,
      thumbnailRateLimitPerMin: 60,
      timeoutMs: 5_000,
    });
    const fallback = await badRenderer.captureHtml({
      html: '<div>fail</div>',
      width: 800,
      height: 600,
      serverOrigin: VIRTUAL_VISION_ORIGIN,
    });
    expect(fallback.mode).toBe('static_fallback');
    expect(fallback.fallbackReason).toContain('401');
    await expect(badRenderer.renderPdfPages(MINIMAL_PDF_BYTES, 1)).rejects.toThrow(/401/);

    const unreachableRenderer = new RemoteVisionRenderer({
      url: 'http://127.0.0.1:1',
      token: 'any-token',
      rateLimitPerMin: 30,
      thumbnailRateLimitPerMin: 60,
      timeoutMs: 5_000,
    });
    const unreachable = await unreachableRenderer.captureHtml({
      html: '<div>fail</div>',
      width: 800,
      height: 600,
      serverOrigin: VIRTUAL_VISION_ORIGIN,
    });
    expect(unreachable.mode).toBe('static_fallback');
    expect(unreachable.fallbackReason).toContain(
      'Vision sidecar at http://127.0.0.1:1 is unreachable',
    );
  });

  it('renders /vendor/* + inline /oc-assets/* in real Chromium while blocking external exfil requests', async () => {
    const chromiumReady = await checkChromiumExecutable();
    if (!chromiumReady) {
      return;
    }

    let exfilRequests = 0;
    const trapServer = http.createServer((_req, res) => {
      exfilRequests += 1;
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(TINY_PNG_BYTES);
    });
    await new Promise<void>((resolve) => trapServer.listen(0, '127.0.0.1', resolve));
    httpServers.push(trapServer);
    const trapAddr = trapServer.address();
    const trapPort = typeof trapAddr === 'object' && trapAddr ? trapAddr.port : 0;

    const engine = new ChromiumEngine({
      maxConcurrency: 2,
      idleCloseMs: 30_000,
      maxRendersBeforeRecycle: 100,
      vendorResolver: resolveVendorAsset,
    });

    const server = await startVisionServer({
      port: 0,
      host: '127.0.0.1',
      token: 'real-chromium-token',
      engine,
    });
    handles.push(server);

    const renderer = new RemoteVisionRenderer({
      url: server.url,
      token: 'real-chromium-token',
      rateLimitPerMin: 30,
      thumbnailRateLimitPerMin: 60,
      timeoutMs: 20_000,
    });

    const html = `<!DOCTYPE html>
<html>
<head>
  <script src="${VIRTUAL_VISION_ORIGIN}/vendor/tailwindcss-browser.js"></script>
  <style>
    @font-face {
      font-family: 'Plus Jakarta Sans';
      font-style: normal;
      font-weight: 400;
      src: url('${VIRTUAL_VISION_ORIGIN}/vendor/fonts/plus-jakarta-sans-latin-400-normal.woff2') format('woff2');
    }
    body { font-family: 'Plus Jakarta Sans', sans-serif; background: #ffffff; color: #111827; margin: 0; padding: 24px; }
  </style>
</head>
<body>
  <h1 class="text-2xl font-bold">Sidecar Render</h1>
  <img id="ok-img" src="${VIRTUAL_VISION_ORIGIN}/oc-assets/inline-ok.png" width="24" height="24" alt="ok" />
  <img id="blocked-img" src="http://127.0.0.1:${trapPort}/exfil.png" width="24" height="24" alt="blocked" />
</body>
</html>`;

    const capture = await renderer.captureHtml({
      html,
      width: 640,
      height: 400,
      serverOrigin: VIRTUAL_VISION_ORIGIN,
      format: 'jpeg',
      includeScreenshot: true,
      domAudit: true,
      assets: {
        'inline-ok.png': {
          mimeType: 'image/png',
          base64: TINY_PNG_BYTES.toString('base64'),
        },
      },
    });

    expect(capture.mode).toBe('chromium');
    expect(capture.mimeType).toBe('image/jpeg');
    expect(capture.imageBytes && capture.imageBytes.byteLength > 100).toBe(true);
    expect(exfilRequests).toBe(0);
    // inline-ok.png loaded cleanly; blocked-img was aborted and detected as broken
    expect(capture.domMetrics?.brokenImages).toEqual([`http://127.0.0.1:${trapPort}/exfil.png`]);

    const pdfPages = await renderer.renderPdfPages(MINIMAL_PDF_BYTES, 2);
    expect(pdfPages).toHaveLength(1);
    expect(pdfPages[0]![0]).toBe(0xff);
    expect(pdfPages[0]![1]).toBe(0xd8);
  });

  it('captures relative + R2 absolute /oc-assets/* and custom boardFonts inline with zero callbacks to app/R2 (AC-4)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-vision-ac4-'));
    tempDirs.push(dir);
    const store = new SqliteCanvasStore(join(dir, 'canvas.db'));
    const assetStore = new LocalDiskAssetStore(join(dir, 'assets'));

    let unexpectedCallbacks = 0;
    const trapServer = http.createServer((_req, res) => {
      unexpectedCallbacks += 1;
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => trapServer.listen(0, '127.0.0.1', resolve));
    httpServers.push(trapServer);
    const trapAddr = trapServer.address();
    const trapPort = typeof trapAddr === 'object' && trapAddr ? trapAddr.port : 0;

    try {
      const storedImgA = await assetStore.put(TINY_PNG_BYTES, 'image/png', 'png');
      const storedImgB = await assetStore.put(
        Buffer.concat([TINY_PNG_BYTES, Buffer.from('r2-variant')]),
        'image/png',
        'png',
      );
      const storedFont = await assetStore.put(
        Buffer.from('wOF2dummy-font-bytes'),
        'font/woff2',
        'woff2',
      );

      const board = await store.createBoard({ name: 'AC-4 Board' });
      await store.createBoardFont({
        boardId: board.id,
        family: 'CustomDisplay',
        format: 'woff2',
        weight: '400',
        style: 'normal',
        assetKey: storedFont.assetKey,
        bytes: storedFont.bytes,
      });

      const r2Origin = `http://127.0.0.1:${trapPort}`;
      const artboard = await store.createArtboard({
        boardId: board.id,
        title: 'Asset Capture',
        viewportPreset: 'desktop',
        width: 800,
        height: 600,
        html: `<div>
          <img id="rel" src="/oc-assets/${storedImgA.assetKey}" width="16" height="16" alt="rel" />
          <img id="r2" src="${r2Origin}/oc-assets/${storedImgB.assetKey}" width="16" height="16" alt="r2" />
          <img id="evil" src="https://evil.example/oc-assets/${storedImgA.assetKey}" width="16" height="16" alt="evil" />
        </div>`,
      });

      let seenAssets: Record<string, { mimeType: string; base64: string }> | undefined;
      let seenHtml = '';
      const stubEngine: VisionEngineLike = {
        checkExecutable: async () => true,
        getStats: () => ({ activeRenders: 0, rendersSinceLaunch: 0 }),
        captureHtml: async (input) => {
          seenAssets = input.assets;
          seenHtml = input.html;
          return {
            mode: 'chromium',
            imageBytes: new Uint8Array([255, 216, 255]),
            mimeType: 'image/jpeg',
            domMetrics: {
              horizontalOverflowPx: 0,
              clippedSelectors: [],
              lowContrastSelectors: [],
              brokenImages: [],
              runtimeErrors: [],
            },
          };
        },
        renderPdfPages: async () => [],
        close: async () => {},
      };

      const sidecar = await startVisionServer({
        port: 0,
        host: '127.0.0.1',
        token: 'ac4-secret',
        engine: stubEngine,
      });
      handles.push(sidecar);

      const runtimeConfig = parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_ASSET_PUBLIC_URL: r2Origin,
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
        OPEN_CANVAS_VISION_URL: sidecar.url,
        OPEN_CANVAS_VISION_TOKEN: 'ac4-secret',
      });
      const renderer = new RemoteVisionRenderer(runtimeConfig.vision!);

      const proVisionContext = {
        workspaceId: 'ws-ac4-pro',
        workspaceKind: 'personal' as const,
        workspacePlan: 'pro' as const,
        workspaceRole: 'owner' as const,
      };
      const res = await captureArtboardScreenshot(
        store,
        renderer,
        () => r2Origin,
        artboard.id,
        {
          includeScreenshot: true,
          domAudit: true,
          fullPage: false,
          fullRes: false,
          assetStore,
          visionContext: proVisionContext,
        },
        undefined,
        runtimeConfig,
      );

      expect(res.report.mode).toBe('chromium');
      expect(unexpectedCallbacks).toBe(0);
      expect(Object.keys(seenAssets ?? {}).sort()).toEqual(
        [storedFont.assetKey, storedImgA.assetKey, storedImgB.assetKey].sort(),
      );
      expect(seenHtml).toContain(`${VIRTUAL_VISION_ORIGIN}/oc-assets/${storedImgA.assetKey}`);
      expect(seenHtml).toContain(`${VIRTUAL_VISION_ORIGIN}/oc-assets/${storedImgB.assetKey}`);
      expect(seenHtml).toContain(`${VIRTUAL_VISION_ORIGIN}/oc-assets/${storedFont.assetKey}`);
      expect(seenHtml).toContain(`https://evil.example/oc-assets/${storedImgA.assetKey}`);

      // Also verify end-to-end with real Chromium when installed
      if (await checkChromiumExecutable()) {
        const realSidecar = await startVisionServer({
          port: 0,
          host: '127.0.0.1',
          token: 'ac4-real-secret',
          engine: new ChromiumEngine({
            maxConcurrency: 2,
            maxRendersBeforeRecycle: 100,
            vendorResolver: resolveVendorAsset,
          }),
        });
        handles.push(realSidecar);

        const realConfig = parseRuntimeConfig({
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
          OPEN_CANVAS_ASSET_PUBLIC_URL: r2Origin,
          OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
          OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
          OPEN_CANVAS_VISION_URL: realSidecar.url,
          OPEN_CANVAS_VISION_TOKEN: 'ac4-real-secret',
        });
        const realCapture = await captureArtboardScreenshot(
          store,
          new RemoteVisionRenderer(realConfig.vision!),
          () => r2Origin,
          artboard.id,
          {
            includeScreenshot: true,
            domAudit: true,
            fullPage: false,
            fullRes: false,
            assetStore,
            visionContext: proVisionContext,
          },
          undefined,
          realConfig,
        );
        expect(realCapture.report.mode).toBe('chromium');
        expect(unexpectedCallbacks).toBe(0);
        // rel and r2 loaded from inline memory; only evil.example was blocked
        const brokenIssues = realCapture.report.issues.filter((i) => i.ruleId === 'BROKEN_IMAGE');
        expect(brokenIssues).toHaveLength(1);
        expect(brokenIssues[0]?.message).toContain('https://evil.example/oc-assets/');
      }
    } finally {
      store.close();
    }
  });

  it('allows fullPage maxHeight up to 8000px while keeping regular height capped at 4096px and degrades cleanly', async () => {
    const capturedInputs: Array<{
      height: number;
      fullPage?: boolean;
      maxHeight?: number;
    }> = [];
    const server = await startVisionServer({
      port: 0,
      host: '127.0.0.1',
      token: 'fullpage-cap-token',
      engine: {
        checkExecutable: async () => true,
        getStats: () => ({ activeRenders: 0, rendersSinceLaunch: 0 }),
        captureHtml: async (input) => {
          capturedInputs.push({
            height: input.height,
            fullPage: input.fullPage,
            maxHeight: input.maxHeight,
          });
          return {
            mode: 'chromium',
            imageBytes: new Uint8Array([255, 216, 255]),
            mimeType: 'image/jpeg',
            domMetrics: {
              horizontalOverflowPx: 0,
              clippedSelectors: [],
              lowContrastSelectors: [],
              brokenImages: [],
              runtimeErrors: [],
            },
          };
        },
        renderPdfPages: async () => [],
        close: async () => {},
      },
    });
    handles.push(server);

    const renderer = new RemoteVisionRenderer({
      url: server.url,
      token: 'fullpage-cap-token',
      rateLimitPerMin: 30,
      thumbnailRateLimitPerMin: 60,
      timeoutMs: 10_000,
    });

    await renderer.captureHtml({
      html: '<div>Tall</div>',
      width: 1280,
      height: 9999,
      fullPage: true,
      maxHeight: 12_000,
      serverOrigin: VIRTUAL_VISION_ORIGIN,
    });

    expect(capturedInputs[0]).toEqual({
      height: MAX_SCREENSHOT_HEIGHT_PX,
      fullPage: true,
      maxHeight: MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX,
    });

    const store = new SqliteCanvasStore(':memory:');
    try {
      const board = await store.createBoard({ name: 'FullPage Board' });
      const artboard = await store.createArtboard({
        boardId: board.id,
        title: 'Tall Screen',
        viewportPreset: 'desktop',
        html: '<main><h1>Hello</h1></main>',
      });

      const okRes = await captureArtboardScreenshot(
        store,
        renderer,
        () => server.url,
        artboard.id,
        {
          includeScreenshot: true,
          domAudit: true,
          fullPage: true,
        },
      );
      expect(okRes.report.mode).toBe('chromium');
      expect(capturedInputs[1]).toEqual({
        height: 800,
        fullPage: true,
        maxHeight: MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX,
      });

      const unavailableRenderer = new RemoteVisionRenderer({
        url: 'http://127.0.0.1:1',
        token: 'unused',
        rateLimitPerMin: 30,
        thumbnailRateLimitPerMin: 60,
        timeoutMs: 2_000,
      });
      const fallbackRes = await captureArtboardScreenshot(
        store,
        unavailableRenderer,
        () => 'http://127.0.0.1:1',
        artboard.id,
        { includeScreenshot: true, domAudit: true, fullPage: true },
      );
      expect(fallbackRes.report.mode).toBe('static_fallback');
    } finally {
      store.close();
    }
  });
});
