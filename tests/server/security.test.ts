import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function rawRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function attemptWsConnect(
  url: string,
  headers: Record<string, string>,
): Promise<{ connected: true; ws: WebSocket } | { connected: false; statusCode?: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    let settled = false;
    ws.once('open', () => {
      if (!settled) {
        settled = true;
        resolve({ connected: true, ws });
      }
    });
    ws.once('unexpected-response', (_req, res) => {
      if (!settled) {
        settled = true;
        res.resume();
        resolve({ connected: false, statusCode: res.statusCode });
      }
    });
    ws.once('error', () => {
      if (!settled) {
        settled = true;
        resolve({ connected: false });
      }
    });
  });
}

let tempDir = '';
let handle: CanvasServerHandle;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-sec-'));
  handle = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
    assetsDir: join(tempDir, 'assets'),
    mountMcp: (app) => {
      app.post('/mcp', (c) => c.json({ ok: true }));
    },
  });
});

afterEach(async () => {
  await handle.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Server Host & route-aware Origin security middleware (NFR-Sec-Server)', () => {
  it('enforces localhost Host allowlist on all routes', async () => {
    const badHosts = ['evil.com', 'localhost.evil.com', '127.0.0.1:99999', '192.168.1.10:4321'];

    for (const host of badHosts) {
      const restRes = await rawRequest(handle.port, {
        method: 'GET',
        path: '/api/boards',
        headers: { Host: host },
      });
      expect(restRes.status).toBe(403);

      const vendorRes = await rawRequest(handle.port, {
        method: 'GET',
        path: '/vendor/tailwindcss-browser.js',
        headers: { Host: host, Origin: 'null' },
      });
      expect(vendorRes.status).toBe(403);

      const mcpRes = await rawRequest(handle.port, {
        method: 'POST',
        path: '/mcp',
        headers: { Host: host, 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(mcpRes.status).toBe(403);
    }

    const validHosts = [
      `127.0.0.1:${handle.port}`,
      `localhost:${handle.port}`,
      `[::1]:${handle.port}`,
    ];
    for (const host of validHosts) {
      const res = await rawRequest(handle.port, {
        method: 'GET',
        path: '/api/boards',
        headers: { Host: host },
      });
      expect(res.status).toBe(200);
    }
  });

  it('allows same-origin GET/HEAD without Origin while rejecting Origin: null, non-localhost Origin, and Sec-Fetch-Site: cross-site', async () => {
    const host = `127.0.0.1:${handle.port}`;

    const noOrigin = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: { Host: host },
    });
    expect(noOrigin.status).toBe(200);
    expect(noOrigin.headers['x-content-type-options']).toBe('nosniff');
    expect(noOrigin.headers['access-control-allow-origin']).toBeUndefined();

    const headNoOrigin = await rawRequest(handle.port, {
      method: 'HEAD',
      path: '/api/boards',
      headers: { Host: host },
    });
    expect(headNoOrigin.status).toBe(200);
    expect(headNoOrigin.headers['x-content-type-options']).toBe('nosniff');
    expect(headNoOrigin.headers['access-control-allow-origin']).toBeUndefined();

    const localhostOrigin = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: { Host: host, Origin: 'http://localhost:5173' },
    });
    expect(localhostOrigin.status).toBe(200);

    const nullOrigin = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: { Host: host, Origin: 'null' },
    });
    expect(nullOrigin.status).toBe(403);

    for (const origin of [
      'https://evil.com',
      'http://localhost.evil.com',
      'http://127.0.0.1.evil.com',
    ]) {
      const badOrigin = await rawRequest(handle.port, {
        method: 'GET',
        path: '/api/boards',
        headers: { Host: host, Origin: origin },
      });
      expect(badOrigin.status).toBe(403);
    }

    const crossSite = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: { Host: host, 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);
  });

  it('requires allowlisted localhost Origin on state-changing REST routes', async () => {
    const host = `127.0.0.1:${handle.port}`;
    const body = JSON.stringify({ name: 'Test Board' });

    const missingOrigin = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: { Host: host, 'Content-Type': 'application/json' },
      body,
    });
    expect(missingOrigin.status).toBe(403);

    const nullOrigin = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: { Host: host, Origin: 'null', 'Content-Type': 'application/json' },
      body,
    });
    expect(nullOrigin.status).toBe(403);

    const evilOrigin = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: { Host: host, Origin: 'https://evil.com', 'Content-Type': 'application/json' },
      body,
    });
    expect(evilOrigin.status).toBe(403);

    const crossSite = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: {
        Host: host,
        Origin: `http://127.0.0.1:${handle.port}`,
        'Sec-Fetch-Site': 'cross-site',
        'Content-Type': 'application/json',
      },
      body,
    });
    expect(crossSite.status).toBe(403);

    const allowed = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: {
        Host: host,
        Origin: `http://127.0.0.1:${handle.port}`,
        'Content-Type': 'application/json',
      },
      body,
    });
    expect(allowed.status).toBe(201);
    expect(allowed.headers['x-content-type-options']).toBe('nosniff');
    expect(allowed.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows absent or localhost Origin on /mcp while rejecting Origin: null and non-localhost origins', async () => {
    const host = `127.0.0.1:${handle.port}`;

    const cliNoOrigin = await rawRequest(handle.port, {
      method: 'POST',
      path: '/mcp',
      headers: { Host: host, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(cliNoOrigin.status).toBe(200);
    expect(cliNoOrigin.headers['x-content-type-options']).toBe('nosniff');
    expect(cliNoOrigin.headers['access-control-allow-origin']).toBeUndefined();

    const localOrigin = await rawRequest(handle.port, {
      method: 'POST',
      path: '/mcp',
      headers: { Host: host, Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(localOrigin.status).toBe(200);

    const nullOrigin = await rawRequest(handle.port, {
      method: 'POST',
      path: '/mcp',
      headers: { Host: host, Origin: 'null', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(nullOrigin.status).toBe(403);

    const evilOrigin = await rawRequest(handle.port, {
      method: 'POST',
      path: '/mcp',
      headers: { Host: host, Origin: 'https://evil.com', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(evilOrigin.status).toBe(403);
  });

  it('exempts GET/HEAD /vendor/* from Origin: null and Sec-Fetch-Site: cross-site while keeping Host allowlist and CORS', async () => {
    const host = `127.0.0.1:${handle.port}`;

    for (const asset of ['/vendor/tailwindcss-browser.js', '/vendor/lucide.min.js']) {
      const getRes = await rawRequest(handle.port, {
        method: 'GET',
        path: asset,
        headers: {
          Host: host,
          Origin: 'null',
          'Sec-Fetch-Site': 'cross-site',
        },
      });
      expect(getRes.status).toBe(200);
      expect(getRes.headers['access-control-allow-origin']).toBe('*');
      expect(getRes.headers['x-content-type-options']).toBe('nosniff');

      const headRes = await rawRequest(handle.port, {
        method: 'HEAD',
        path: asset,
        headers: {
          Host: host,
          Origin: 'null',
          'Sec-Fetch-Site': 'cross-site',
        },
      });
      expect(headRes.status).toBe(200);
      expect(headRes.headers['access-control-allow-origin']).toBe('*');
      expect(headRes.headers['x-content-type-options']).toBe('nosniff');
    }

    const postVendor = await rawRequest(handle.port, {
      method: 'POST',
      path: '/vendor/tailwindcss-browser.js',
      headers: { Host: host, Origin: `http://127.0.0.1:${handle.port}` },
    });
    expect(postVendor.status).toBe(405);

    const badHostVendor = await rawRequest(handle.port, {
      method: 'POST',
      path: '/vendor/tailwindcss-browser.js',
      headers: { Host: 'evil.com', Origin: `http://127.0.0.1:${handle.port}` },
    });
    expect(badHostVendor.status).toBe(403);
  });

  it('requires localhost Host and Origin on WebSocket upgrades', async () => {
    const wsUrl = `ws://127.0.0.1:${handle.port}/ws`;
    const host = `127.0.0.1:${handle.port}`;

    const missingOrigin = await attemptWsConnect(wsUrl, { Host: host });
    expect(missingOrigin.connected).toBe(false);
    if (!missingOrigin.connected) {
      expect(missingOrigin.statusCode).toBe(403);
    }

    const nullOrigin = await attemptWsConnect(wsUrl, { Host: host, Origin: 'null' });
    expect(nullOrigin.connected).toBe(false);
    if (!nullOrigin.connected) {
      expect(nullOrigin.statusCode).toBe(403);
    }

    const evilOrigin = await attemptWsConnect(wsUrl, { Host: host, Origin: 'https://evil.com' });
    expect(evilOrigin.connected).toBe(false);
    if (!evilOrigin.connected) {
      expect(evilOrigin.statusCode).toBe(403);
    }

    const badHost = await attemptWsConnect(wsUrl, {
      Host: 'evil.com',
      Origin: `http://127.0.0.1:${handle.port}`,
    });
    expect(badHost.connected).toBe(false);
    if (!badHost.connected) {
      expect(badHost.statusCode).toBe(403);
    }

    const valid = await attemptWsConnect(wsUrl, {
      Host: host,
      Origin: `http://127.0.0.1:${handle.port}`,
    });
    expect(valid.connected).toBe(true);
    if (valid.connected) {
      valid.ws.close();
    }
  });

  it('serves uploaded /oc-assets/:filename to opaque-origin iframes and blocks non-localhost Hosts', async () => {
    const host = `127.0.0.1:${handle.port}`;
    const origin = `http://127.0.0.1:${handle.port}`;
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const uploadRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers: {
        Host: host,
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ dataUrl: tinyPng }),
    });
    expect(uploadRes.status).toBe(201);
    const { asset } = JSON.parse(uploadRes.body) as { asset: { url: string } };
    expect(asset.url).toMatch(/^\/oc-assets\/[a-f0-9]+\.png$/);

    const iframeGet = await rawRequest(handle.port, {
      method: 'GET',
      path: asset.url,
      headers: { Host: host, Origin: 'null' },
    });
    expect(iframeGet.status).toBe(200);
    expect(iframeGet.headers['access-control-allow-origin']).toBe('*');
    expect(iframeGet.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(iframeGet.headers['content-type']).toBe('image/png');

    const badHost = await rawRequest(handle.port, {
      method: 'GET',
      path: asset.url,
      headers: { Host: 'evil.com', Origin: 'null' },
    });
    expect(badHost.status).toBe(403);

    const postAsset = await rawRequest(handle.port, {
      method: 'POST',
      path: asset.url,
      headers: { Host: host, Origin: origin },
    });
    expect(postAsset.status).toBe(405);
  });

  it('exempts GET/HEAD /vendor/fonts/* from Origin: null and Sec-Fetch-Site: cross-site while enforcing Host allowlist and CORS (AC-5)', async () => {
    const host = `127.0.0.1:${handle.port}`;
    const fontPath = '/vendor/fonts/plus-jakarta-sans-latin-400-normal.woff2';

    const getRes = await rawRequest(handle.port, {
      method: 'GET',
      path: fontPath,
      headers: {
        Host: host,
        Origin: 'null',
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers['content-type']).toBe('font/woff2');
    expect(getRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(getRes.headers['access-control-allow-origin']).toBe('*');
    expect(getRes.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(getRes.headers['x-content-type-options']).toBe('nosniff');

    const headRes = await rawRequest(handle.port, {
      method: 'HEAD',
      path: fontPath,
      headers: {
        Host: host,
        Origin: 'null',
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers['access-control-allow-origin']).toBe('*');

    const badHost = await rawRequest(handle.port, {
      method: 'GET',
      path: fontPath,
      headers: { Host: 'evil.com', Origin: 'null' },
    });
    expect(badHost.status).toBe(403);

    const extraFont = await rawRequest(handle.port, {
      method: 'GET',
      path: '/vendor/fonts/geist-sans-latin-400-normal.woff2',
      headers: { Host: host, Origin: 'null' },
    });
    expect(extraFont.status).toBe(200);
    expect(extraFont.headers['content-type']).toBe('font/woff2');

    const postFont = await rawRequest(handle.port, {
      method: 'POST',
      path: fontPath,
      headers: { Host: host, Origin: `http://127.0.0.1:${handle.port}` },
    });
    expect(postFont.status).toBe(405);
  });

  it('serves materialized /oc-assets/*.svg under CSP default-src none; sandbox and rejects invalid SVG payloads (AC-5)', async () => {
    const host = `127.0.0.1:${handle.port}`;
    const { LocalDiskAssetStore } = await import('../../src/server/asset-store.js');
    const assetStore = new LocalDiskAssetStore(join(tempDir, 'assets'));
    const svgBytes = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>',
    );
    const stored = await assetStore.put(svgBytes, 'image/svg+xml', 'svg');
    expect(stored.url).toMatch(/^\/oc-assets\/[a-f0-9]+\.svg$/);

    await expect(
      assetStore.put(
        new TextEncoder().encode('<html><script>alert(1)</script></html>'),
        'image/svg+xml',
        'svg',
      ),
    ).rejects.toThrow();

    const getSvg = await rawRequest(handle.port, {
      method: 'GET',
      path: stored.url,
      headers: { Host: host, Origin: 'null' },
    });
    expect(getSvg.status).toBe(200);
    expect(getSvg.headers['content-type']).toBe('image/svg+xml');
    expect(getSvg.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
  });
});
