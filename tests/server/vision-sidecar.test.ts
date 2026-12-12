import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { RemoteVisionRenderer } from '../../src/server/remote-vision-renderer.js';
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
import { MAX_SCREENSHOT_HEIGHT_PX } from '../../src/shared/types.js';

const handles: VisionServerHandle[] = [];
const httpServers: http.Server[] = [];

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

    // Authorized capture-html via RemoteVisionRenderer (clamps dimensions + timeout)
    const renderer = new RemoteVisionRenderer({
      url: server.url,
      token: 'super-secret-vision-token',
      rateLimitPerMin: 30,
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
});
