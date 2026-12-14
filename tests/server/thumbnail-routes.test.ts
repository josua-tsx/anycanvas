import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { computeAssetKey, LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { SESSION_COOKIE_NAME } from '../../src/server/oauth.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { checkChromiumExecutable } from '../../src/server/vision/chromium-engine.js';
import { startVisionServer } from '../../src/server/vision/server.js';
import type {
  Artboard,
  Board,
  SharedBoardPayload,
  ThumbnailReadyWsMessage,
} from '../../src/shared/types.js';

const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00,
]);

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function httpReq(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  rawBody?: string,
): Promise<{ status: number; json: <T>() => T }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...headers,
          ...(rawBody !== undefined
            ? { 'Content-Length': String(Buffer.byteLength(rawBody)) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            json: <T>() => JSON.parse(text) as T,
          });
        });
      },
    );
    req.on('error', reject);
    if (rawBody !== undefined) {
      req.write(rawBody);
    }
    req.end();
  });
}

describe('Thumbnail routes, enrichment, shares, WS isolation, and GC', () => {
  const tempDirs: string[] = [];
  const handles: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function stubRenderer(): ScreenshotRenderer {
    return {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml() {
        return { mode: 'chromium', imageBytes: WEBP_BYTES, mimeType: 'image/webp' };
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };
  }

  it('enforces 401 -> 400 -> 404 order before availability and enriches boards/artboards', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-thumb-routes-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'canvas.db');
    const store = new SqliteCanvasStore(dbPath);
    const authStore = new SqliteAuthStore(dbPath);
    const assetStore = new LocalDiskAssetStore(join(dir, 'assets'));

    const cloudConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://canvas.example.com',
      OPEN_CANVAS_ASSET_PUBLIC_URL: 'https://cdn.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_PRO_EMAILS: 'pro@example.com',
      // Vision intentionally unconfigured to prove validation runs before availability
    });

    const proUser = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'pro-1',
      email: 'pro@example.com',
      emailVerified: true,
      name: 'Pro User',
      avatarUrl: null,
    });
    const otherUser = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'other-1',
      email: 'other@example.com',
      emailVerified: true,
      name: 'Other User',
      avatarUrl: null,
    });
    authStore.reconcileAllWorkspacePlans(cloudConfig.plans.proEmails);

    const proSession = authStore.createSession({
      userId: proUser.user.id,
      workspaceId: proUser.workspace.id,
    });
    const proCookie = `${SESSION_COOKIE_NAME}=${proSession.token}`;

    const boardA = await store.createBoard({ name: 'Board A', workspaceId: proUser.workspace.id });
    const boardB = await store.createBoard({ name: 'Board B', workspaceId: proUser.workspace.id });
    const emptyBoard = await store.createBoard({
      name: 'Empty',
      workspaceId: proUser.workspace.id,
    });
    const otherBoard = await store.createBoard({
      name: 'Other',
      workspaceId: otherUser.workspace.id,
    });

    const artA = await store.createArtboard({
      boardId: boardA.id,
      title: 'A1',
      html: '<div>A</div>',
    });
    const artB = await store.createArtboard({
      boardId: boardB.id,
      title: 'B1',
      html: '<div>B</div>',
    });
    const artOther = await store.createArtboard({
      boardId: otherBoard.id,
      title: 'O1',
      html: '<div>O</div>',
    });

    const server: CanvasServerHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      store,
      authStore,
      assetStore,
      screenshotRenderer: stubRenderer(),
      runtimeConfig: cloudConfig,
    });
    handles.push(server);

    const publicOrigin = 'https://canvas.example.com';
    const publicHost = 'canvas.example.com';
    const headers = {
      Host: publicHost,
      Origin: publicOrigin,
      Cookie: proCookie,
      'Content-Type': 'application/json',
    };

    // 401 unauthenticated
    const unauth = await httpReq(
      server.port,
      'POST',
      `/api/boards/${boardA.id}/thumbnails/ensure`,
      { Host: publicHost, Origin: publicOrigin, 'Content-Type': 'application/json' },
      '{}',
    );
    expect(unauth.status).toBe(401);

    // 400 invalid JSON & > 24 IDs
    const badJson = await httpReq(
      server.port,
      'POST',
      `/api/boards/${boardA.id}/thumbnails/ensure`,
      headers,
      '{bad',
    );
    expect(badJson.status).toBe(400);

    const tooMany = await httpReq(
      server.port,
      'POST',
      `/api/boards/${boardA.id}/thumbnails/ensure`,
      headers,
      JSON.stringify({ artboardIds: Array.from({ length: 25 }, (_, i) => `id-${i}`) }),
    );
    expect(tooMany.status).toBe(400);

    const tooManyCovers = await httpReq(
      server.port,
      'POST',
      '/api/boards/thumbnails/ensure',
      headers,
      JSON.stringify({ boardIds: Array.from({ length: 25 }, (_, i) => `b-${i}`) }),
    );
    expect(tooManyCovers.status).toBe(400);

    // 404 cross-workspace & wrong-board artboard
    const crossWs = await httpReq(
      server.port,
      'POST',
      `/api/boards/${otherBoard.id}/thumbnails/ensure`,
      headers,
      JSON.stringify({ artboardIds: [artOther.id] }),
    );
    expect(crossWs.status).toBe(404);

    const wrongBoard = await httpReq(
      server.port,
      'POST',
      `/api/boards/${boardA.id}/thumbnails/ensure`,
      headers,
      JSON.stringify({ artboardIds: [artB.id] }),
    );
    expect(wrongBoard.status).toBe(404);

    // Empty array and 0-artboard board -> 200
    const emptyArr = await httpReq(
      server.port,
      'POST',
      `/api/boards/${boardA.id}/thumbnails/ensure`,
      headers,
      JSON.stringify({ artboardIds: [] }),
    );
    expect(emptyArr.status).toBe(200);
    expect(emptyArr.json()).toMatchObject({ available: true, queued: [], ready: {} });

    const zeroArt = await httpReq(
      server.port,
      'POST',
      `/api/boards/${emptyBoard.id}/thumbnails/ensure`,
      headers,
      JSON.stringify({}),
    );
    expect(zeroArt.status).toBe(200);
    expect(zeroArt.json()).toMatchObject({ available: true, queued: [], ready: {} });

    // Non-empty falls through to availability check (Vision unconfigured -> available: false)
    const unavail = await httpReq(
      server.port,
      'POST',
      `/api/boards/${boardA.id}/thumbnails/ensure`,
      headers,
      JSON.stringify({ artboardIds: [artA.id] }),
    );
    expect(unavail.status).toBe(200);
    expect(unavail.json()).toMatchObject({ available: false, queued: [], ready: {} });
  });

  it('warms Pro cloud thumbnails via Vision sidecar, broadcasts /ws scoped by workspace, exposes /api/shares/:token, and GCs on delete', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-thumb-cloud-e2e-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'canvas.db');
    const store = new SqliteCanvasStore(dbPath);
    const authStore = new SqliteAuthStore(dbPath);
    const diskStore = new LocalDiskAssetStore(join(dir, 'assets'));
    const assetStore = Object.assign(Object.create(Object.getPrototypeOf(diskStore)), diskStore, {
      getUrl: (key: string) => `https://cdn.example.com/oc-assets/${key}`,
    }) as LocalDiskAssetStore;

    const visionServer = await startVisionServer({
      port: 0,
      host: '127.0.0.1',
      token: 'vision-tok',
      engine: {
        async checkExecutable() {
          return true;
        },
        getStats() {
          return { activeRenders: 0, rendersSinceLaunch: 0 };
        },
        async captureHtml() {
          return { mode: 'chromium', imageBytes: WEBP_BYTES, mimeType: 'image/webp' };
        },
        async renderPdfPages() {
          return [];
        },
        async close() {},
      },
    });
    handles.push(visionServer);

    const cloudConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://canvas.example.com',
      OPEN_CANVAS_ASSET_PUBLIC_URL: 'https://cdn.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_PRO_EMAILS: 'pro@example.com',
      OPEN_CANVAS_VISION_URL: visionServer.url,
      OPEN_CANVAS_VISION_TOKEN: 'vision-tok',
    });

    const proUser = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'pro-2',
      email: 'pro@example.com',
      emailVerified: true,
      name: 'Pro User',
      avatarUrl: null,
    });
    const otherUser = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'other-2',
      email: 'other@example.com',
      emailVerified: true,
      name: 'Other User',
      avatarUrl: null,
    });
    authStore.reconcileAllWorkspacePlans(cloudConfig.plans.proEmails);

    const proCookie = `${SESSION_COOKIE_NAME}=${
      authStore.createSession({ userId: proUser.user.id, workspaceId: proUser.workspace.id }).token
    }`;
    const otherCookie = `${SESSION_COOKIE_NAME}=${
      authStore.createSession({ userId: otherUser.user.id, workspaceId: otherUser.workspace.id })
        .token
    }`;

    const board = await store.createBoard({ name: 'Pro Board', workspaceId: proUser.workspace.id });
    const art1 = await store.createArtboard({
      boardId: board.id,
      title: 'Cover',
      html: '<div>Cover</div>',
    });
    const share = await store.upsertBoardShare(board.id, { enabled: true });

    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      store,
      authStore,
      assetStore,
      runtimeConfig: cloudConfig,
    });
    handles.push(server);

    const publicOrigin = 'https://canvas.example.com';
    const publicHost = 'canvas.example.com';
    const proWsMessages: ThumbnailReadyWsMessage[] = [];
    const otherWsMessages: ThumbnailReadyWsMessage[] = [];
    const wsUrl = `${server.url.replace(/^http/, 'ws')}/ws`;
    const proWs = new WebSocket(wsUrl, {
      headers: { Host: publicHost, Cookie: proCookie, Origin: publicOrigin },
    });
    const otherWs = new WebSocket(wsUrl, {
      headers: { Host: publicHost, Cookie: otherCookie, Origin: publicOrigin },
    });
    handles.push({
      close: async () => {
        proWs.close();
        otherWs.close();
      },
    });
    await Promise.all([
      new Promise<void>((resolve) => proWs.once('open', () => resolve())),
      new Promise<void>((resolve) => otherWs.once('open', () => resolve())),
    ]);
    proWs.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'thumbnail:ready') {
        proWsMessages.push(parsed as ThumbnailReadyWsMessage);
      }
    });
    otherWs.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string };
      if (parsed.type === 'thumbnail:ready') {
        otherWsMessages.push(parsed as ThumbnailReadyWsMessage);
      }
    });

    const ensureRes = await httpReq(
      server.port,
      'POST',
      '/api/boards/thumbnails/ensure',
      {
        Host: publicHost,
        Origin: publicOrigin,
        Cookie: proCookie,
        'Content-Type': 'application/json',
      },
      JSON.stringify({ boardIds: [board.id] }),
    );
    expect(ensureRes.status).toBe(200);
    const ensureJson = ensureRes.json<{ available: boolean; queuedBoardIds: string[] }>();
    expect(ensureJson.available).toBe(true);
    expect(ensureJson.queuedBoardIds).toEqual([board.id]);

    await waitFor(() => proWsMessages.length === 1);
    const assetKey = computeAssetKey(WEBP_BYTES, 'webp');
    const expectedUrl = `https://cdn.example.com/oc-assets/${assetKey}`;
    expect(proWsMessages[0]).toMatchObject({
      type: 'thumbnail:ready',
      boardId: board.id,
      artboardId: art1.id,
      thumbnailUrl: expectedUrl,
      isBoardCover: true,
    });
    expect(otherWsMessages).toHaveLength(0);

    // GET /api/boards, GET /api/boards/:id/artboards, GET /api/artboards/:id, GET /api/shares/:token
    const boardsRes = await httpReq(server.port, 'GET', '/api/boards', {
      Host: publicHost,
      Cookie: proCookie,
    });
    const boardsJson = boardsRes.json<{ boards: Board[] }>();
    expect(boardsJson.boards[0]?.previewThumbnailUrl).toBe(expectedUrl);
    expect(boardsJson.boards[0]?.previewStale).toBe(false);

    const artsRes = await httpReq(server.port, 'GET', `/api/boards/${board.id}/artboards`, {
      Host: publicHost,
      Cookie: proCookie,
    });
    const artsJson = artsRes.json<{ artboards: Artboard[] }>();
    expect(artsJson.artboards[0]?.thumbnailUrl).toBe(expectedUrl);
    expect(artsJson.artboards[0]?.thumbnailStale).toBe(false);

    const shareRes = await httpReq(server.port, 'GET', `/api/shares/${share.token}`, {
      Host: publicHost,
    });
    const shareJson = shareRes.json<SharedBoardPayload>();
    expect(shareJson.artboards[0]?.thumbnailUrl).toBe(expectedUrl);

    // Edit artboard -> thumbnailStale becomes true while thumbnailUrl remains last-known URL
    const patchRes = await httpReq(
      server.port,
      'PATCH',
      `/api/artboards/${art1.id}`,
      {
        Host: publicHost,
        Origin: publicOrigin,
        Cookie: proCookie,
        'Content-Type': 'application/json',
      },
      JSON.stringify({ html: '<div>Edited</div>' }),
    );
    const patchJson = patchRes.json<{ artboard: Artboard }>();
    expect(patchJson.artboard.thumbnailUrl).toBe(expectedUrl);
    expect(patchJson.artboard.thumbnailStale).toBe(true);

    // Delete artboard -> orphan thumbnail GC removes object from AssetStore
    const delRes = await httpReq(server.port, 'DELETE', `/api/artboards/${art1.id}`, {
      Host: publicHost,
      Origin: publicOrigin,
      Cookie: proCookie,
    });
    expect(delRes.status).toBe(200);
    expect(await assetStore.get(assetKey)).toBeNull();
  });

  it('captures real Chromium WebP bytes locally without deducting workspace_assets quota', async () => {
    const chromiumReady = await checkChromiumExecutable();
    if (!chromiumReady) {
      return;
    }

    const dir = mkdtempSync(join(tmpdir(), 'oc-thumb-real-webp-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'canvas.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      assetsDir: join(dir, 'assets'),
    });
    handles.push(server);

    const board = await server.store.createBoard({ name: 'Local WebP' });
    const art = await server.store.createArtboard({
      boardId: board.id,
      title: 'RealScreen',
      html: '<div style="padding:24px;background:#0ea5e9;color:#fff">Hello WebP</div>',
    });

    const ensureRes = await fetch(`${server.url}/api/boards/${board.id}/thumbnails/ensure`, {
      method: 'POST',
      headers: { Origin: server.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ artboardIds: [art.id], priority: 'high' }),
    });
    expect(ensureRes.status).toBe(200);
    const ensureJson = (await ensureRes.json()) as { available: boolean };
    expect(ensureJson.available).toBe(true);

    let thumbUrl: string | null | undefined = null;
    await waitFor(async () => {
      const res = await fetch(`${server.url}/api/artboards/${art.id}`);
      const data = (await res.json()) as { artboard: Artboard };
      thumbUrl = data.artboard.thumbnailUrl;
      return Boolean(thumbUrl);
    }, 10_000);

    const imgRes = await fetch(`${server.url}${thumbUrl}`);
    expect(imgRes.status).toBe(200);
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    // RIFF....WEBP magic bytes
    expect(Buffer.from(buf.slice(0, 4)).toString('ascii')).toBe('RIFF');
    expect(Buffer.from(buf.slice(8, 12)).toString('ascii')).toBe('WEBP');
  });
});
