import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';

async function httpJson(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: Record<string, unknown>;
}> {
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          Host: HOST,
          ...headers,
          ...(payload !== undefined
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(payload)),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          if (text) {
            try {
              json = JSON.parse(text) as Record<string, unknown>;
            } catch {
              json = {};
            }
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            json,
          });
        });
      },
    );
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

describe('compiled-css routes (AC-5, AC-6, AC-9)', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-compiled-css-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      const h = handles.pop();
      await h?.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('serves immutable compiled CSS on matching v, no-store on mismatch/ineligible, and 404 on unknown artboard in local mode', async () => {
    const handle = await startCanvasServer({
      dbPath: join(tempDir, 'local.sqlite'),
      assetsDir: join(tempDir, 'assets'),
      port: 0,
      host: '127.0.0.1',
    });
    handles.push(handle);

    const board = await handle.store.createBoard({ name: 'CSS Board' });
    const staticArt = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Static',
      html: '<div class="bg-blue-500 p-4 text-white">Static</div>',
    });
    const scriptedArt = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Scripted',
      html: '<div class="p-4">Scripted</div><script>window.__x=1;</script>',
    });

    const okRes = await fetch(
      `${handle.url}/api/artboards/${staticArt.id}/compiled-css?v=${encodeURIComponent(staticArt.currentVersionId)}&cv=1`,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    const okJson = (await okRes.json()) as { eligible: boolean; css?: string; hash?: string };
    expect(okJson.eligible).toBe(true);
    expect(okJson.css).toContain('bg-blue-500');
    expect(okJson.hash).toBeTruthy();

    const mismatchRes = await fetch(
      `${handle.url}/api/artboards/${staticArt.id}/compiled-css?v=wrong-version&cv=1`,
    );
    expect(mismatchRes.status).toBe(200);
    expect(mismatchRes.headers.get('cache-control')).toBe('no-store');
    expect(await mismatchRes.json()).toEqual({ eligible: false, reason: 'version_mismatch' });

    const scriptedRes = await fetch(
      `${handle.url}/api/artboards/${scriptedArt.id}/compiled-css?v=${encodeURIComponent(scriptedArt.currentVersionId)}&cv=1`,
    );
    expect(scriptedRes.status).toBe(200);
    expect(scriptedRes.headers.get('cache-control')).toBe('no-store');
    expect(await scriptedRes.json()).toEqual({ eligible: false, reason: 'has_script' });

    const missingRes = await fetch(`${handle.url}/api/artboards/does-not-exist/compiled-css?v=1`);
    expect(missingRes.status).toBe(404);
  });

  it('enforces cloud auth/tenant isolation and serves share compiled CSS at /api/shares/:token/artboards/:id/compiled-css', async () => {
    const handle = await startCanvasServer({
      dbPath: join(tempDir, 'cloud.sqlite'),
      assetsDir: join(tempDir, 'assets'),
      port: 0,
      host: '127.0.0.1',
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        ...CLOUD_TEST_OAUTH_ENV,
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
      },
    });
    handles.push(handle);

    const ownerA = createCloudTestSession(handle.authStore!, {
      providerUserId: 'gh-owner-a',
      email: 'owner-a@example.com',
      name: 'Owner A',
    });
    const ownerB = createCloudTestSession(handle.authStore!, {
      providerUserId: 'gh-owner-b',
      email: 'owner-b@example.com',
      name: 'Owner B',
    });

    const boardA = await handle.store.createBoard({
      name: 'Board A',
      workspaceId: ownerA.workspace.id,
    });
    const artA = await handle.store.createArtboard({
      boardId: boardA.id,
      title: 'Screen A',
      html: '<div class="p-6 text-slate-900">Shareable</div>',
    });
    const otherBoard = await handle.store.createBoard({
      name: 'Other Board',
      workspaceId: ownerA.workspace.id,
    });
    const otherArt = await handle.store.createArtboard({
      boardId: otherBoard.id,
      title: 'Other Screen',
      html: '<div class="p-6">Other</div>',
    });

    // Unauthenticated cloud request -> 401
    const unauth = await httpJson(
      handle.port,
      'GET',
      `/api/artboards/${artA.id}/compiled-css?v=${artA.currentVersionId}&cv=1`,
      {},
    );
    expect(unauth.status).toBe(401);

    // Cross-workspace -> 404
    const crossTenant = await httpJson(
      handle.port,
      'GET',
      `/api/artboards/${artA.id}/compiled-css?v=${artA.currentVersionId}&cv=1`,
      { Cookie: ownerB.cookieHeader },
    );
    expect(crossTenant.status).toBe(404);

    // Enable share on boardA
    const shareRes = await httpJson(
      handle.port,
      'PUT',
      `/api/boards/${boardA.id}/share`,
      { Cookie: ownerA.cookieHeader, Origin: ORIGIN },
      { enabled: true, defaultMode: 'canvas', allowComments: false },
    );
    expect(shareRes.status).toBe(200);
    const shareToken = (shareRes.json.share as { token: string }).token;

    // Public share compiled-css -> 200 immutable
    const sharedOk = await httpJson(
      handle.port,
      'GET',
      `/api/shares/${shareToken}/artboards/${artA.id}/compiled-css?v=${artA.currentVersionId}&cv=1`,
      {},
    );
    expect(sharedOk.status).toBe(200);
    expect(sharedOk.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(sharedOk.json.eligible).toBe(true);
    expect(String(sharedOk.json.css)).toContain('padding');

    // Share version mismatch -> 200 no-store
    const sharedMismatch = await httpJson(
      handle.port,
      'GET',
      `/api/shares/${shareToken}/artboards/${artA.id}/compiled-css?v=stale&cv=1`,
      {},
    );
    expect(sharedMismatch.status).toBe(200);
    expect(sharedMismatch.headers['cache-control']).toBe('no-store');
    expect(sharedMismatch.json).toEqual({ eligible: false, reason: 'version_mismatch' });

    // Artboard from different board -> 404
    const wrongBoard = await httpJson(
      handle.port,
      'GET',
      `/api/shares/${shareToken}/artboards/${otherArt.id}/compiled-css?v=${otherArt.currentVersionId}&cv=1`,
      {},
    );
    expect(wrongBoard.status).toBe(404);
  });

  it('serves batched board compiled CSS with per-item version/board checks and cloud tenant isolation', async () => {
    const localHandle = await startCanvasServer({
      dbPath: join(tempDir, 'batch-local.sqlite'),
      assetsDir: join(tempDir, 'batch-assets'),
      port: 0,
      host: '127.0.0.1',
    });
    handles.push(localHandle);

    const board1 = await localHandle.store.createBoard({ name: 'Batch Board 1' });
    const board2 = await localHandle.store.createBoard({ name: 'Batch Board 2' });
    const a1 = await localHandle.store.createArtboard({
      boardId: board1.id,
      title: 'A1',
      html: '<div class="bg-blue-500 p-4 text-white">One</div>',
    });
    const a2 = await localHandle.store.createArtboard({
      boardId: board1.id,
      title: 'A2',
      html: '<div class="bg-blue-500 p-4 text-white">Two</div>',
    });
    const scripted = await localHandle.store.createArtboard({
      boardId: board1.id,
      title: 'Scripted',
      html: '<div class="p-2">S</div><script>window.x=1;</script>',
    });
    const otherBoardArt = await localHandle.store.createArtboard({
      boardId: board2.id,
      title: 'Other',
      html: '<div class="p-2">Other</div>',
    });

    // All eligible -> immutable cache header and identical hash for matching candidate sets
    const itemsAllOk = encodeURIComponent(
      `${encodeURIComponent(a1.id)}:${encodeURIComponent(a1.currentVersionId)},${encodeURIComponent(a2.id)}:${encodeURIComponent(a2.currentVersionId)}`,
    );
    const allOkRes = await fetch(
      `${localHandle.url}/api/boards/${board1.id}/compiled-css?items=${itemsAllOk}&cv=1`,
    );
    expect(allOkRes.status).toBe(200);
    expect(allOkRes.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    const allOkJson = (await allOkRes.json()) as {
      results: Record<string, { eligible: boolean; css?: string; hash?: string }>;
    };
    const r1 = allOkJson.results[`${a1.id}:${a1.currentVersionId}`];
    const r2 = allOkJson.results[`${a2.id}:${a2.currentVersionId}`];
    expect(r1?.eligible).toBe(true);
    expect(r2?.eligible).toBe(true);
    expect(r1?.hash).toBe(r2?.hash);
    expect(r1?.css).toContain('bg-blue-500');

    // Mixed batch (eligible + scripted + version mismatch + wrong board) -> no-store
    const mixedItems = encodeURIComponent(
      [
        `${a1.id}:${a1.currentVersionId}`,
        `${scripted.id}:${scripted.currentVersionId}`,
        `${a2.id}:stale-v`,
        `${otherBoardArt.id}:${otherBoardArt.currentVersionId}`,
      ].join(','),
    );
    const mixedRes = await fetch(
      `${localHandle.url}/api/boards/${board1.id}/compiled-css?items=${mixedItems}`,
    );
    expect(mixedRes.status).toBe(200);
    expect(mixedRes.headers.get('cache-control')).toBe('no-store');
    const mixedJson = (await mixedRes.json()) as { results: Record<string, unknown> };
    expect(mixedJson.results[`${scripted.id}:${scripted.currentVersionId}`]).toEqual({
      eligible: false,
      reason: 'has_script',
    });
    expect(mixedJson.results[`${a2.id}:stale-v`]).toEqual({
      eligible: false,
      reason: 'version_mismatch',
    });
    expect(mixedJson.results[`${otherBoardArt.id}:${otherBoardArt.currentVersionId}`]).toEqual({
      eligible: false,
      reason: 'not_found',
    });

    // Validation errors
    const emptyRes = await fetch(`${localHandle.url}/api/boards/${board1.id}/compiled-css?items=`);
    expect(emptyRes.status).toBe(400);
    const badRes = await fetch(`${localHandle.url}/api/boards/${board1.id}/compiled-css?items=bad`);
    expect(badRes.status).toBe(400);
    const tooMany = Array.from({ length: 65 }, (_, i) => `id-${i}:v1`).join(',');
    const tooManyRes = await fetch(
      `${localHandle.url}/api/boards/${board1.id}/compiled-css?items=${encodeURIComponent(tooMany)}`,
    );
    expect(tooManyRes.status).toBe(400);

    // Cloud auth & tenant isolation
    const cloudHandle = await startCanvasServer({
      dbPath: join(tempDir, 'batch-cloud.sqlite'),
      assetsDir: join(tempDir, 'batch-cloud-assets'),
      port: 0,
      host: '127.0.0.1',
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        ...CLOUD_TEST_OAUTH_ENV,
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
      },
    });
    handles.push(cloudHandle);

    const ownerA = createCloudTestSession(cloudHandle.authStore!, {
      providerUserId: 'gh-batch-a',
      email: 'batch-a@example.com',
      name: 'Batch A',
    });
    const ownerB = createCloudTestSession(cloudHandle.authStore!, {
      providerUserId: 'gh-batch-b',
      email: 'batch-b@example.com',
      name: 'Batch B',
    });
    const cloudBoard = await cloudHandle.store.createBoard({
      name: 'Cloud Batch',
      workspaceId: ownerA.workspace.id,
    });
    const cloudArt = await cloudHandle.store.createArtboard({
      boardId: cloudBoard.id,
      title: 'CA',
      html: '<div class="p-3">Cloud</div>',
    });
    const q = encodeURIComponent(`${cloudArt.id}:${cloudArt.currentVersionId}`);
    const unauth = await httpJson(
      cloudHandle.port,
      'GET',
      `/api/boards/${cloudBoard.id}/compiled-css?items=${q}`,
      {},
    );
    expect(unauth.status).toBe(401);
    const crossTenant = await httpJson(
      cloudHandle.port,
      'GET',
      `/api/boards/${cloudBoard.id}/compiled-css?items=${q}`,
      { Cookie: ownerB.cookieHeader },
    );
    expect(crossTenant.status).toBe(404);
    const authed = await httpJson(
      cloudHandle.port,
      'GET',
      `/api/boards/${cloudBoard.id}/compiled-css?items=${q}`,
      { Cookie: ownerA.cookieHeader },
    );
    expect(authed.status).toBe(200);
  });
});
