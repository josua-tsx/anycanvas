import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetStore } from '../../src/server/asset-store.js';
import { AssetError } from '../../src/server/assets.js';
import { S3AssetStore } from '../../src/server/s3-asset-store.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

const TINY_PNG_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ),
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(TINY_PNG_BYTES).toString('base64')}`;
const SVG_BYTES = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
);

interface RecordedS3Request {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
}

interface S3Fixture {
  endpoint: string;
  requests: RecordedS3Request[];
  objects: Map<string, { bytes: Buffer; headers: Record<string, string> }>;
  setFailureMode: (mode: 'none' | 'fail-next-put' | 'always-503') => void;
  close: () => Promise<void>;
}

function startS3Fixture(): Promise<S3Fixture> {
  const requests: RecordedS3Request[] = [];
  const objects = new Map<string, { bytes: Buffer; headers: Record<string, string> }>();
  let failureMode: 'none' | 'fail-next-put' | 'always-503' = 'none';

  const server = http.createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const urlPath = req.url ?? '/';
    requests.push({ method, url: urlPath, headers: req.headers });

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (failureMode === 'always-503') {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('Service Unavailable');
        return;
      }

      if (method === 'PUT' && failureMode === 'fail-next-put') {
        failureMode = 'none';
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('Transient Error');
        return;
      }

      if (method === 'HEAD') {
        const obj = objects.get(urlPath);
        if (!obj) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': obj.headers['content-type'] ?? 'application/octet-stream',
          'Content-Length': String(obj.bytes.byteLength),
        });
        res.end();
        return;
      }

      if (method === 'PUT') {
        const body = Buffer.concat(chunks);
        objects.set(urlPath, {
          bytes: body,
          headers: {
            'content-type': String(req.headers['content-type'] ?? 'application/octet-stream'),
            'cache-control': String(req.headers['cache-control'] ?? ''),
            ...(req.headers['content-disposition']
              ? { 'content-disposition': String(req.headers['content-disposition']) }
              : {}),
          },
        });
        res.writeHead(200, { ETag: '"mock-etag"' });
        res.end();
        return;
      }

      if (method === 'GET') {
        const obj = objects.get(urlPath);
        if (!obj) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': obj.headers['content-type'] ?? 'application/octet-stream',
          'Content-Length': String(obj.bytes.byteLength),
        });
        res.end(obj.bytes);
        return;
      }

      res.writeHead(405);
      res.end();
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        endpoint: `http://127.0.0.1:${addr.port}`,
        requests,
        objects,
        setFailureMode: (mode) => {
          failureMode = mode;
        },
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => resClose());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}

function rawRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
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
            body: Buffer.concat(chunks),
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

let tempDir = '';
let fixture: S3Fixture;
const handles: CanvasServerHandle[] = [];

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-s3-'));
  fixture = await startS3Fixture();
});

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) {
      await h.close();
    }
  }
  await fixture.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('S3AssetStore, SigV4, handoff rewriting, and cloud asset URLs (AC-5)', () => {
  it('signs HEAD/PUT/GET, deduplicates via HEAD, sets SVG Content-Disposition, and retries transient 503', async () => {
    const store: AssetStore = new S3AssetStore(
      {
        endpoint: fixture.endpoint,
        bucket: 'my-bucket',
        region: 'auto',
        accessKeyId: 'test-access-key',
        secretAccessKey: 'test-secret-key',
      },
      { publicBaseUrl: 'https://assets.example.com', retryDelayMs: 10 },
    );

    expect(store.getFilePath).toBeUndefined();

    // 1. Invalid magic bytes rejected before any S3 call
    await expect(
      store.put(new TextEncoder().encode('not-a-png'), 'image/png', 'png'),
    ).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    expect(fixture.requests).toHaveLength(0);

    // 2. First PNG put -> signed HEAD (404) + signed PUT (200)
    const storedPng = await store.put(TINY_PNG_BYTES, 'image/png', 'png');
    expect(storedPng.assetKey).toMatch(/^[a-f0-9]{24}\.png$/);
    expect(storedPng.url).toBe(`https://assets.example.com/oc-assets/${storedPng.assetKey}`);
    expect(fixture.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      `HEAD /my-bucket/oc-assets/${storedPng.assetKey}`,
      `PUT /my-bucket/oc-assets/${storedPng.assetKey}`,
    ]);
    const putReq = fixture.requests[1]!;
    expect(putReq.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-access-key\//);
    expect(putReq.headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
    expect(putReq.headers['x-amz-content-sha256']).toMatch(/^[a-f0-9]{64}$/);
    expect(putReq.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(putReq.headers['content-type']).toBe('image/png');
    expect(putReq.headers['content-disposition']).toBeUndefined();

    // 3. Duplicate PNG put -> HEAD (200), skips PUT
    const reqCountBeforeDup = fixture.requests.length;
    const dupPng = await store.put(TINY_PNG_BYTES, 'image/png', 'png');
    expect(dupPng.assetKey).toBe(storedPng.assetKey);
    expect(fixture.requests.slice(reqCountBeforeDup).map((r) => r.method)).toEqual(['HEAD']);

    // 4. SVG put -> sets Content-Disposition: attachment
    const storedSvg = await store.put(SVG_BYTES, 'image/svg+xml', 'svg');
    const svgPut = fixture.requests.find(
      (r) => r.method === 'PUT' && r.url.endsWith(`/${storedSvg.assetKey}`),
    );
    expect(svgPut?.headers['content-disposition']).toBe('attachment');
    expect(svgPut?.headers['content-type']).toBe('image/svg+xml');

    // 5. get() retrieves bytes and returns null on 404
    const loaded = await store.get(storedPng.assetKey);
    expect(loaded?.mimeType).toBe('image/png');
    expect(Buffer.from(loaded!.bytes)).toEqual(Buffer.from(TINY_PNG_BYTES));
    expect(await store.get('000000000000000000000000.png')).toBeNull();

    // 6. Transient 503 on PUT retries once and succeeds
    const retryBytes = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03,
    ]);
    fixture.setFailureMode('fail-next-put');
    const retried = await store.put(retryBytes, 'image/png', 'png');
    expect(retried.assetKey).toMatch(/^[a-f0-9]{24}\.png$/);

    // 7. Persistent 503 -> throws AssetError('ASSET_STORAGE_ERROR') with status 502
    fixture.setFailureMode('always-503');
    try {
      await store.put(
        Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x99]),
        'image/png',
        'png',
      );
      expect.unreachable('Expected AssetError');
    } catch (err) {
      expect(err).toBeInstanceOf(AssetError);
      expect((err as AssetError).code).toBe('ASSET_STORAGE_ERROR');
      expect((err as AssetError).status).toBe(502);
    }
  });

  it('wires S3AssetStore into startCanvasServer, maps outages to 502 without DB writes, and rewrites handoff URLs', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 's3-server.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
        OPEN_CANVAS_ASSET_STORE: 's3',
        OPEN_CANVAS_S3_ENDPOINT: fixture.endpoint,
        OPEN_CANVAS_S3_BUCKET: 'oc-prod',
        OPEN_CANVAS_S3_REGION: 'auto',
        OPEN_CANVAS_S3_ACCESS_KEY_ID: 'key-1',
        OPEN_CANVAS_S3_SECRET_ACCESS_KEY: 'secret-1',
        OPEN_CANVAS_ASSET_PUBLIC_URL: 'https://assets.example.com',
      },
    });
    handles.push(handle);

    const { user, workspace } = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 's3-user',
      email: 's3@example.com',
      emailVerified: true,
      name: 'S3 User',
      avatarUrl: null,
    });
    const { token: sessionToken } = handle.authStore.createSession({
      userId: user.id,
      workspaceId: workspace.id,
    });

    const cloudHeaders = {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: `oc_session=${sessionToken}`,
      'Content-Type': 'application/json',
    };

    // 1. POST /api/assets returns assetBaseUrl and filePath === url; proxy GET /oc-assets/* works
    const uploadRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers: cloudHeaders,
      body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
    });
    expect(uploadRes.status).toBe(201);
    const uploadJson = JSON.parse(uploadRes.body.toString('utf8')) as {
      asset: { filename: string; url: string; filePath: string };
    };
    expect(uploadJson.asset.url).toBe(
      `https://assets.example.com/oc-assets/${uploadJson.asset.filename}`,
    );
    expect(uploadJson.asset.filePath).toBe(uploadJson.asset.url);

    const proxyRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/oc-assets/${uploadJson.asset.filename}`,
      headers: { Host: 'app.example.com' },
    });
    expect(proxyRes.status).toBe(200);
    expect(proxyRes.body).toEqual(Buffer.from(TINY_PNG_BYTES));

    // 2. Artboard referencing both relative /oc-assets/<key> and absolute assetBaseUrl exports cleanly
    const board = await handle.store.createBoard({
      name: 'S3 Handoff',
      workspaceId: workspace.id,
    });
    const artboard = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Gallery',
      html: `<img src="/oc-assets/${uploadJson.asset.filename}" /><img src="${uploadJson.asset.url}" />`,
    });

    const exportRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/artboards/${artboard.id}/export.html`,
      headers: cloudHeaders,
    });
    expect(exportRes.status).toBe(200);
    const exportHtml = exportRes.body.toString('utf8');
    expect(exportHtml).toContain(
      `src="https://assets.example.com/oc-assets/${uploadJson.asset.filename}"`,
    );
    expect(exportHtml).not.toContain('https://assets.example.comhttps://');
    expect(exportHtml).toContain('https://app.example.com/vendor/tailwindcss-browser.js');

    const zipRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${board.id}/handoff.zip`,
      headers: cloudHeaders,
    });
    expect(zipRes.status).toBe(200);
    const files = unzipSync(new Uint8Array(zipRes.body));
    const galleryHtml = strFromU8(files['gallery.html']!);
    expect(galleryHtml).toContain(`./assets/${uploadJson.asset.filename}`);
    expect(galleryHtml).not.toContain('https://assets.example.com');
    expect(galleryHtml).not.toContain('/oc-assets/');
    expect(Buffer.from(files[`assets/${uploadJson.asset.filename}`]!)).toEqual(
      Buffer.from(TINY_PNG_BYTES),
    );

    // 3. S3 outage on reference upload returns 502 ASSET_STORAGE_ERROR without mutating SQLite
    fixture.setFailureMode('always-503');
    const refErrRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board.id}/references`,
      headers: cloudHeaders,
      body: JSON.stringify({
        filename: 'fail.png',
        dataUrl: TINY_PNG_DATA_URL,
        role: 'other',
      }),
    });
    expect(refErrRes.status).toBe(502);
    const refErrJson = JSON.parse(refErrRes.body.toString('utf8')) as { code: string };
    expect(refErrJson.code).toBe('ASSET_STORAGE_ERROR');
    expect(await handle.store.listBoardReferences(board.id)).toEqual([]);
  });
});
