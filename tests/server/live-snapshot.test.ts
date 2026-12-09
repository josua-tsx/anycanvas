import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LocalChromiumRenderer,
  type RenderCaptureInput,
  type RenderCaptureResult,
  type ScreenshotRenderer,
} from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[i] !== sig[i]) {
      throw new Error('Not a valid PNG buffer');
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return { width, height };
}

function createBaseMockRenderer(): Omit<ScreenshotRenderer, 'captureUrl'> {
  return {
    isAvailable: async () => true,
    captureHtml: async (_input: RenderCaptureInput): Promise<RenderCaptureResult> => ({
      mode: 'chromium',
      pngBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    }),
    renderPdfPages: async () => [],
    close: async () => {},
  };
}

describe('POST /api/live-snapshot & LocalChromiumRenderer.captureUrl (AC-5, AC-6)', () => {
  const handles: CanvasServerHandle[] = [];
  const tempDirs: string[] = [];
  const httpServers: Server[] = [];
  const renderers: LocalChromiumRenderer[] = [];

  afterEach(async () => {
    await Promise.all(handles.map((h) => h.close().catch(() => {})));
    handles.length = 0;
    await Promise.all(renderers.map((r) => r.close().catch(() => {})));
    renderers.length = 0;
    await Promise.all(
      httpServers.map(
        (s) =>
          new Promise<void>((resolve) => {
            s.close(() => resolve());
          }),
      ),
    );
    httpServers.length = 0;
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  async function startTestCanvasServer(screenshotRenderer: ScreenshotRenderer) {
    const dir = mkdtempSync(join(tmpdir(), 'oc-live-snapshot-'));
    tempDirs.push(dir);
    const handle = await startCanvasServer({
      port: 0,
      dbPath: join(dir, 'canvas.db'),
      assetsDir: join(dir, 'assets'),
      screenshotRenderer,
    });
    handles.push(handle);
    return handle;
  }

  describe('mockable ScreenshotRenderer contract & status mapping', () => {
    it('enforces localhost Origin middleware (403 on missing, null, or external Origin)', async () => {
      const server = await startTestCanvasServer({
        ...createBaseMockRenderer(),
        captureUrl: async () => ({ ok: true, pngBytes: new Uint8Array([1, 2, 3]) }),
      });

      const missingOrigin = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost:3000', width: 1280, height: 800 }),
      });
      expect(missingOrigin.status).toBe(403);

      const nullOrigin = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: 'null', 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost:3000', width: 1280, height: 800 }),
      });
      expect(nullOrigin.status).toBe(403);

      const evilOrigin = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost:3000', width: 1280, height: 800 }),
      });
      expect(evilOrigin.status).toBe(403);
    });

    it('returns 400 VALIDATION_ERROR on malformed URLs and out-of-range dimensions, and 403 FORBIDDEN_TARGET on non-loopback URLs without calling captureUrl', async () => {
      let captureCalls = 0;
      const server = await startTestCanvasServer({
        ...createBaseMockRenderer(),
        captureUrl: async () => {
          captureCalls += 1;
          return { ok: true, pngBytes: new Uint8Array([1]) };
        },
      });

      const badBodies = [
        { url: 'not-a-url', width: 1280, height: 800 },
        { url: 'file:///etc/passwd', width: 1280, height: 800 },
        { url: 'http://localhost:0', width: 1280, height: 800 },
        { url: 'http://user:pass@localhost:3000', width: 1280, height: 800 },
        { url: 123, width: 1280, height: 800 },
        { url: 'http://localhost:3000', width: 239, height: 800 },
        { url: 'http://localhost:3000', width: 2561, height: 800 },
        { url: 'http://localhost:3000', width: 1280, height: 239 },
        { url: 'http://localhost:3000', width: 1280, height: 4097 },
      ];

      for (const body of badBodies) {
        const res = await fetch(`${server.url}/api/live-snapshot`, {
          method: 'POST',
          headers: { Origin: server.url, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(400);
        const json = (await res.json()) as { code: string };
        expect(json.code).toBe('VALIDATION_ERROR');
      }

      const forbiddenUrls = [
        'https://example.com',
        'http://192.168.1.10:3000',
        'http://169.254.169.254/latest/meta-data',
      ];
      for (const url of forbiddenUrls) {
        const res = await fetch(`${server.url}/api/live-snapshot`, {
          method: 'POST',
          headers: { Origin: server.url, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, width: 1280, height: 800 }),
        });
        expect(res.status).toBe(403);
        const json = (await res.json()) as { code: string };
        expect(json.code).toBe('FORBIDDEN_TARGET');
      }

      expect(captureCalls).toBe(0);
    });

    it('returns 503 CHROMIUM_UNAVAILABLE when captureUrl is not implemented', async () => {
      const server = await startTestCanvasServer(createBaseMockRenderer());
      const res = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: server.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost:3000', width: 1280, height: 800 }),
      });
      expect(res.status).toBe(503);
      const json = (await res.json()) as { code: string };
      expect(json.code).toBe('CHROMIUM_UNAVAILABLE');
    });

    it('maps renderer error codes to 403/408/502/503/504 and returns 200 image/png with security headers', async () => {
      const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
      let nextResult:
        | { ok: true; pngBytes: Uint8Array }
        | {
            ok: false;
            code:
              | 'FORBIDDEN_TARGET'
              | 'CAPTURE_ABORTED'
              | 'LIVE_TARGET_UNREACHABLE'
              | 'CHROMIUM_UNAVAILABLE'
              | 'CAPTURE_TIMEOUT';
            message: string;
          } = { ok: true, pngBytes: fakePng };

      const server = await startTestCanvasServer({
        ...createBaseMockRenderer(),
        captureUrl: async () => nextResult,
      });

      const okRes = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: server.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost:3000/app', width: 1024, height: 768 }),
      });
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('content-type')).toBe('image/png');
      expect(okRes.headers.get('cache-control')).toBe('no-store');
      expect(okRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array(await okRes.arrayBuffer())).toEqual(fakePng);

      const errorCases = [
        { code: 'FORBIDDEN_TARGET', status: 403 },
        { code: 'CAPTURE_ABORTED', status: 408 },
        { code: 'LIVE_TARGET_UNREACHABLE', status: 502 },
        { code: 'CHROMIUM_UNAVAILABLE', status: 503 },
        { code: 'CAPTURE_TIMEOUT', status: 504 },
      ] as const;

      for (const errCase of errorCases) {
        nextResult = { ok: false, code: errCase.code, message: `Error: ${errCase.code}` };
        const errRes = await fetch(`${server.url}/api/live-snapshot`, {
          method: 'POST',
          headers: { Origin: server.url, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'http://localhost:3000/app', width: 1024, height: 768 }),
        });
        expect(errRes.status).toBe(errCase.status);
        const json = (await errRes.json()) as { code: string; error: string };
        expect(json.code).toBe(errCase.code);
        expect(json.error).toContain(errCase.code);
      }
    });

    it('propagates client disconnect AbortSignal into captureUrl', async () => {
      let abortedObserved = false;
      let startedResolve: (() => void) | undefined;
      const started = new Promise<void>((resolve) => {
        startedResolve = resolve;
      });

      const server = await startTestCanvasServer({
        ...createBaseMockRenderer(),
        captureUrl: ({ signal }) =>
          new Promise((resolve) => {
            startedResolve?.();
            signal?.addEventListener(
              'abort',
              () => {
                abortedObserved = true;
                resolve({ ok: false, code: 'CAPTURE_ABORTED', message: 'aborted' });
              },
              { once: true },
            );
          }),
      });

      const controller = new AbortController();
      const pendingFetch = fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: server.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://localhost:3000', width: 800, height: 600 }),
        signal: controller.signal,
      }).catch(() => null);

      await started;
      controller.abort();
      await pendingFetch;

      // Give Node HTTP close event a tick to propagate to Hono request signal
      await new Promise((r) => setTimeout(r, 50));
      expect(abortedObserved).toBe(true);
    });
  });

  describe('real LocalChromiumRenderer integration & SSRF enforcement', () => {
    async function startFixtureApp() {
      let blockedPostHits = 0;
      const openHangSockets = new Set<{ destroy: () => void }>();

      const appServer = createServer((req, res) => {
        if (req.url === '/ok') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!DOCTYPE html>
            <html>
              <body style="margin:0;width:640px;height:480px;background:#0ea5e9;color:#fff;">
                <h1>Live Fixture</h1>
                <img src="/subresource-redirect" alt="blocked" />
                <script>
                  fetch('/blocked-post', { method: 'POST', body: 'ping' }).catch(() => {});
                </script>
              </body>
            </html>`);
          return;
        }
        if (req.url === '/blocked-post') {
          blockedPostHits += 1;
          res.writeHead(200);
          res.end('ok');
          return;
        }
        if (req.url === '/subresource-redirect') {
          res.writeHead(302, { Location: 'https://example.com/pixel.png' });
          res.end();
          return;
        }
        if (req.url === '/redirect-external') {
          res.writeHead(302, { Location: 'https://example.com/' });
          res.end();
          return;
        }
        if (req.url === '/hang') {
          openHangSockets.add(res);
          res.on('close', () => openHangSockets.delete(res));
          return;
        }
        res.writeHead(404);
        res.end('Not found');
      });

      await new Promise<void>((resolve) => {
        appServer.listen(0, '127.0.0.1', () => resolve());
      });
      httpServers.push(appServer);
      const addr = appServer.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind fixture server');
      }
      return {
        baseUrl: `http://127.0.0.1:${addr.port}`,
        getBlockedPostHits: () => blockedPostHits,
        destroyHanging: () => {
          for (const sock of openHangSockets) {
            sock.destroy();
          }
        },
      };
    }

    it('captures viewport-clipped PNGs, blocks POST subrequests and external 302 redirects, and reuses browser across errors/timeouts/aborts', async () => {
      const renderer = new LocalChromiumRenderer();
      renderers.push(renderer);
      const server = await startTestCanvasServer(renderer);
      const fixture = await startFixtureApp();

      // 1. Valid capture at 640x480 + blocks POST subrequests + ignores external subresource 302
      const okRes = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: server.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `${fixture.baseUrl}/ok`, width: 640, height: 480 }),
      });
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('content-type')).toBe('image/png');
      expect(okRes.headers.get('cache-control')).toBe('no-store');
      expect(okRes.headers.get('x-content-type-options')).toBe('nosniff');
      const pngBytes = new Uint8Array(await okRes.arrayBuffer());
      expect(readPngDimensions(pngBytes)).toEqual({ width: 640, height: 480 });
      expect(fixture.getBlockedPostHits()).toBe(0);

      // 2. Main-frame 302 redirect off localhost -> 403 FORBIDDEN_TARGET
      const redirectRes = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: server.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `${fixture.baseUrl}/redirect-external`,
          width: 640,
          height: 480,
        }),
      });
      expect(redirectRes.status).toBe(403);
      const redirectJson = (await redirectRes.json()) as { code: string };
      expect(redirectJson.code).toBe('FORBIDDEN_TARGET');

      // 3. Unreachable loopback port -> 502 LIVE_TARGET_UNREACHABLE
      const deadServer = createServer();
      await new Promise<void>((resolve) => deadServer.listen(0, '127.0.0.1', () => resolve()));
      const deadAddr = deadServer.address();
      const deadPort = typeof deadAddr === 'object' && deadAddr ? deadAddr.port : 59999;
      await new Promise<void>((resolve) => deadServer.close(() => resolve()));

      const unreachableRes = await fetch(`${server.url}/api/live-snapshot`, {
        method: 'POST',
        headers: { Origin: server.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `http://127.0.0.1:${deadPort}/`, width: 640, height: 480 }),
      });
      expect(unreachableRes.status).toBe(502);
      const unreachableJson = (await unreachableRes.json()) as { code: string };
      expect(unreachableJson.code).toBe('LIVE_TARGET_UNREACHABLE');

      // 4. Timeout -> CAPTURE_TIMEOUT
      const timeoutResult = await renderer.captureUrl!({
        url: `${fixture.baseUrl}/hang`,
        width: 400,
        height: 300,
        timeoutMs: 800,
      });
      expect(timeoutResult.ok).toBe(false);
      if (!timeoutResult.ok) {
        expect(timeoutResult.code).toBe('CAPTURE_TIMEOUT');
      }

      // 5. AbortSignal -> CAPTURE_ABORTED promptly
      const abortController = new AbortController();
      setTimeout(() => abortController.abort(), 150);
      const abortResult = await renderer.captureUrl!({
        url: `${fixture.baseUrl}/hang`,
        width: 400,
        height: 300,
        timeoutMs: 5_000,
        signal: abortController.signal,
      });
      expect(abortResult.ok).toBe(false);
      if (!abortResult.ok) {
        expect(abortResult.code).toBe('CAPTURE_ABORTED');
      }
      fixture.destroyHanging();

      // 6. Renderer remains healthy and reusable after error/timeout/abort
      const recoveryRes = await renderer.captureUrl!({
        url: `${fixture.baseUrl}/ok`,
        width: 320,
        height: 240,
      });
      expect(recoveryRes.ok).toBe(true);
      if (recoveryRes.ok) {
        expect(readPngDimensions(recoveryRes.pngBytes)).toEqual({ width: 320, height: 240 });
      }
    }, 30_000);
  });
});
