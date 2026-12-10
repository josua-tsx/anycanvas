import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

function buildMinimalPdf(pageTexts: string[]): Uint8Array {
  const objects: string[] = [];
  const pageObjNums: number[] = [];
  for (let i = 0; i < pageTexts.length; i += 1) {
    pageObjNums.push(4 + i * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageTexts.length} >>\nendobj\n`,
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

  for (let i = 0; i < pageTexts.length; i += 1) {
    const pageNum = 4 + i * 2;
    const contentNum = pageNum + 1;
    const escaped = pageTexts[i]!.replaceAll('\\', '\\\\')
      .replaceAll('(', '\\(')
      .replaceAll(')', '\\)');
    const stream = `BT /F1 24 Tf 72 700 Td (${escaped}) Tj ET`;
    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  const header = '%PDF-1.4\n';
  let body = '';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(header + body, 'latin1'));
    body += obj;
  }
  const xrefOffset = Buffer.byteLength(header + body, 'latin1');
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    xref += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(header + body + xref + trailer, 'latin1'));
}

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface RawBinaryResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function rawRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<RawBinaryResponse> {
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
const handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-cloud-cap-'));
});

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) {
      await h.close();
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Cloud capability gates & scoped gzip compression (AC-2, AC-6)', () => {
  it('hard-gates local filesystem and Chromium endpoints in cloud mode', async () => {
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: vi.fn(async () => true),
      captureHtml: vi.fn(async () => ({ mode: 'static_fallback' as const })),
      renderPdfPages: vi.fn(async () => []),
      captureUrl: vi.fn(async () => ({ ok: true as const, pngBytes: new Uint8Array([1, 2, 3]) })),
      close: vi.fn(async () => {}),
    };

    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      screenshotRenderer: spyRenderer,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      },
    });
    handles.push(handle);

    const { user, workspace } = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'cloud-cap-user',
      email: 'cap@example.com',
      emailVerified: true,
      name: 'Cap User',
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

    const board = await handle.store.createBoard({
      name: 'Cloud Board',
      workspaceId: workspace.id,
    });
    const artboard = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Hero',
      html: '<main><h1>Cloud</h1></main>',
    });

    // 1. design-md/refresh -> 403 CLOUD_CAPABILITY_DISABLED
    const refreshRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board.id}/design-md/refresh`,
      headers: cloudHeaders,
      body: JSON.stringify({ path: '/tmp/DESIGN.md' }),
    });
    expect(refreshRes.status).toBe(403);
    expect(JSON.parse(refreshRes.body.toString('utf8')).code).toBe('CLOUD_CAPABILITY_DISABLED');

    // 2. design-system/scan -> 403 CLOUD_CAPABILITY_DISABLED
    const scanRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board.id}/design-system/scan`,
      headers: cloudHeaders,
      body: JSON.stringify({ rootPath: '/tmp' }),
    });
    expect(scanRes.status).toBe(403);
    expect(JSON.parse(scanRes.body.toString('utf8')).code).toBe('CLOUD_CAPABILITY_DISABLED');

    // 3. live-snapshot -> 403 CLOUD_CAPABILITY_DISABLED without calling captureUrl
    const snapshotRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/live-snapshot',
      headers: cloudHeaders,
      body: JSON.stringify({ url: 'http://127.0.0.1:3000', width: 1280, height: 800 }),
    });
    expect(snapshotRes.status).toBe(403);
    expect(JSON.parse(snapshotRes.body.toString('utf8')).code).toBe('CLOUD_CAPABILITY_DISABLED');
    expect(spyRenderer.captureUrl).not.toHaveBeenCalled();

    // 4. design-tokens/import: localPath rejected, inline content allowed
    const tokensLocalRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board.id}/design-tokens/import`,
      headers: cloudHeaders,
      body: JSON.stringify({ localPath: '/etc/hosts' }),
    });
    expect(tokensLocalRes.status).toBe(403);
    expect(JSON.parse(tokensLocalRes.body.toString('utf8')).code).toBe('CLOUD_CAPABILITY_DISABLED');

    const tokensInlineRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board.id}/design-tokens/import`,
      headers: cloudHeaders,
      body: JSON.stringify({ content: ':root { --brand: #123456; }', format: 'css' }),
    });
    expect(tokensInlineRes.status).toBe(200);

    // 5. linkedDesignMdPath non-null rejected on create/patch, null allowed
    const createLinkedRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: cloudHeaders,
      body: JSON.stringify({ name: 'Linked', linkedDesignMdPath: '/tmp/DESIGN.md' }),
    });
    expect(createLinkedRes.status).toBe(403);
    expect(JSON.parse(createLinkedRes.body.toString('utf8')).code).toBe(
      'CLOUD_CAPABILITY_DISABLED',
    );

    const patchLinkedRes = await rawRequest(handle.port, {
      method: 'PATCH',
      path: `/api/boards/${board.id}`,
      headers: cloudHeaders,
      body: JSON.stringify({ linkedDesignMdPath: '/tmp/DESIGN.md' }),
    });
    expect(patchLinkedRes.status).toBe(403);
    expect(JSON.parse(patchLinkedRes.body.toString('utf8')).code).toBe('CLOUD_CAPABILITY_DISABLED');

    const patchNullRes = await rawRequest(handle.port, {
      method: 'PATCH',
      path: `/api/boards/${board.id}`,
      headers: cloudHeaders,
      body: JSON.stringify({ linkedDesignMdPath: null }),
    });
    expect(patchNullRes.status).toBe(200);

    // 6. PDF reference extracts text via unpdf without invoking Chromium
    const pdfBytes = buildMinimalPdf(['Cloud Spec Page 1']);
    const pdfDataUrl = `data:application/pdf;base64,${Buffer.from(pdfBytes).toString('base64')}`;
    const pdfRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board.id}/references`,
      headers: cloudHeaders,
      body: JSON.stringify({
        filename: 'spec.pdf',
        dataUrl: pdfDataUrl,
        role: 'other',
      }),
    });
    expect(pdfRes.status).toBe(201);
    const pdfJson = JSON.parse(pdfRes.body.toString('utf8')) as {
      reference: { status: string; extractedText: string; previewAssetKeys: string[] };
    };
    expect(pdfJson.reference.status).toBe('degraded');
    expect(pdfJson.reference.extractedText).toContain('Cloud Spec Page 1');
    expect(pdfJson.reference.previewAssetKeys).toEqual([]);
    expect(spyRenderer.isAvailable).not.toHaveBeenCalled();
    expect(spyRenderer.renderPdfPages).not.toHaveBeenCalled();

    // 7. export.html uses publicOrigin for vendorBaseUrl
    const exportRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/artboards/${artboard.id}/export.html`,
      headers: cloudHeaders,
    });
    expect(exportRes.status).toBe(200);
    const exportHtml = exportRes.body.toString('utf8');
    expect(exportHtml).toContain('https://app.example.com/vendor/tailwindcss-browser.js');
  });

  it('compresses >1KB text/JSON/JS with gzip while skipping <=1KB, /oc-assets/*, and /vendor/fonts/*', async () => {
    const handle = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'compress.db'),
    });
    handles.push(handle);

    const host = `127.0.0.1:${handle.port}`;
    const origin = `http://127.0.0.1:${handle.port}`;

    // <= 1 KB JSON response remains uncompressed
    const smallRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: { Host: host, 'Accept-Encoding': 'gzip' },
    });
    expect(smallRes.status).toBe(200);
    expect(smallRes.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(smallRes.body.toString('utf8'))).toEqual({ boards: [] });

    // > 1 KB JSON response is gzip-compressed when Accept-Encoding includes gzip
    const board = await handle.store.createBoard({ name: 'Compression Board' });
    await handle.store.createArtboard({
      boardId: board.id,
      title: 'Large Artboard',
      html: `<section>${'x'.repeat(2400)}</section>`,
    });

    const largeGzipRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${board.id}/artboards`,
      headers: { Host: host, 'Accept-Encoding': 'gzip' },
    });
    expect(largeGzipRes.status).toBe(200);
    expect(largeGzipRes.headers['content-encoding']).toBe('gzip');
    expect(largeGzipRes.headers.vary?.toLowerCase()).toContain('accept-encoding');
    const decompressed = JSON.parse(gunzipSync(largeGzipRes.body).toString('utf8')) as {
      artboards: Array<{ title: string }>;
    };
    expect(decompressed.artboards[0]?.title).toBe('Large Artboard');

    // Without gzip in Accept-Encoding, response stays uncompressed
    const largeIdentityRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${board.id}/artboards`,
      headers: { Host: host, 'Accept-Encoding': 'identity' },
    });
    expect(largeIdentityRes.status).toBe(200);
    expect(largeIdentityRes.headers['content-encoding']).toBeUndefined();
    expect(
      (
        JSON.parse(largeIdentityRes.body.toString('utf8')) as {
          artboards: Array<{ title: string }>;
        }
      ).artboards[0]?.title,
    ).toBe('Large Artboard');

    // /vendor/*.js (> 1 KB) is gzip-compressed
    const vendorJsRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/vendor/tailwindcss-browser.js',
      headers: { Host: host, 'Accept-Encoding': 'gzip' },
    });
    expect(vendorJsRes.status).toBe(200);
    expect(vendorJsRes.headers['content-encoding']).toBe('gzip');

    // /vendor/fonts/* remains uncompressed
    const vendorFontRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/vendor/fonts/plus-jakarta-sans-latin-400-normal.woff2',
      headers: { Host: host, 'Accept-Encoding': 'gzip' },
    });
    expect(vendorFontRes.status).toBe(200);
    expect(vendorFontRes.headers['content-encoding']).toBeUndefined();

    // /oc-assets/* uploaded image & font (> 1 KB) remain uncompressed
    const uploadImg = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers: { Host: host, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
    });
    expect(uploadImg.status).toBe(201);
    const imgUrl = (JSON.parse(uploadImg.body.toString('utf8')) as { asset: { url: string } }).asset
      .url;
    const imgRes = await rawRequest(handle.port, {
      method: 'GET',
      path: imgUrl,
      headers: { Host: host, 'Accept-Encoding': 'gzip' },
    });
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers['content-encoding']).toBeUndefined();

    // > 1 KB TTF font uploaded via /api/boards/:id/fonts remains uncompressed on /oc-assets/*
    const fakeTtf = Buffer.alloc(2048, 0);
    fakeTtf[0] = 0x00;
    fakeTtf[1] = 0x01;
    fakeTtf[2] = 0x00;
    fakeTtf[3] = 0x00;
    const fontUpload = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board.id}/fonts`,
      headers: { Host: host, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'test-font.ttf',
        family: 'Test Font',
        dataUrl: `data:font/ttf;base64,${fakeTtf.toString('base64')}`,
      }),
    });
    expect(fontUpload.status).toBe(201);
    const fontAssetKey = (
      JSON.parse(fontUpload.body.toString('utf8')) as { font: { assetKey: string } }
    ).font.assetKey;
    const assetFontRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/oc-assets/${fontAssetKey}`,
      headers: { Host: host, 'Accept-Encoding': 'gzip' },
    });
    expect(assetFontRes.status).toBe(200);
    expect(assetFontRes.headers['content-encoding']).toBeUndefined();
    expect(assetFontRes.body.byteLength).toBe(2048);
  });
});
