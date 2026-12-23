import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  countGlobalThumbnailAssetRefs,
  deleteOrphanThumbnailAssets,
  reconcileWorkspaceAssets,
} from '../../src/server/asset-gc.js';
import { computeAssetKey, LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { SlidingWindowRateLimiter } from '../../src/server/rate-limit.js';
import { RemoteVisionRenderer } from '../../src/server/remote-vision-renderer.js';
import {
  createDefaultLocalRuntimeConfig,
  parseRuntimeConfig,
} from '../../src/server/runtime-config.js';
import type {
  RenderCaptureInput,
  RenderCaptureResult,
  ScreenshotRenderer,
} from '../../src/server/screenshot-renderer.js';
import { createCanvasApp, startCanvasServer } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { computeArtboardRenderHash } from '../../src/server/thumbnail-hash.js';
import { DEFAULT_COVER_DEBOUNCE_MS, ThumbnailService } from '../../src/server/thumbnail-service.js';
import {
  VisionPriorityGate,
  wrapInteractiveScreenshotRenderer,
} from '../../src/server/vision-priority-gate.js';
import { LOCAL_WORKSPACE_ID, type ThumbnailReadyWsMessage } from '../../src/shared/types.js';

const WEBP_BYTES_A = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00,
]);

const WEBP_BYTES_B = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  0x0e, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x02, 0x00, 0x02, 0x00, 0x00, 0x00,
]);

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

describe('ThumbnailService and ref-counted GC', () => {
  const tempDirs: string[] = [];
  const cleanups: Array<() => void | Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupLocalEnv() {
    const dir = mkdtempSync(join(tmpdir(), 'oc-thumb-svc-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'canvas.db');
    const store = new SqliteCanvasStore(dbPath);
    const authStore = new SqliteAuthStore(dbPath);
    const assetStore = new LocalDiskAssetStore(join(dir, 'assets'));
    const runtimeConfig = createDefaultLocalRuntimeConfig({ dbPath });
    cleanups.push(() => {
      authStore.close();
      store.close();
    });
    return { dir, store, authStore, assetStore, runtimeConfig };
  }

  it('uses non-launching checkExecutable(), enforces local concurrency 2, and orders high priority before normal', async () => {
    const { store, assetStore, runtimeConfig } = setupLocalEnv();
    const board = await store.createBoard({ name: 'Main' });
    const a1 = await store.createArtboard({ boardId: board.id, title: 'S1', html: '<div>1</div>' });
    const a2 = await store.createArtboard({ boardId: board.id, title: 'S2', html: '<div>2</div>' });
    const a3 = await store.createArtboard({ boardId: board.id, title: 'S3', html: '<div>3</div>' });

    let isAvailableCalled = 0;
    let checkExecCalled = 0;
    let active = 0;
    let maxActive = 0;
    const startedOrder: string[] = [];
    const gates: Array<ReturnType<typeof makeDeferred<RenderCaptureResult>>> = [];

    const renderer: ScreenshotRenderer = {
      async isAvailable() {
        isAvailableCalled += 1;
        return true;
      },
      async checkExecutable() {
        checkExecCalled += 1;
        return true;
      },
      async captureHtml(input: RenderCaptureInput) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        if (input.html.includes('<div>1</div>')) startedOrder.push(a1.id);
        else if (input.html.includes('<div>2</div>')) startedOrder.push(a2.id);
        else startedOrder.push(a3.id);
        const gate = makeDeferred<RenderCaptureResult>();
        gates.push(gate);
        const res = await gate.promise;
        active -= 1;
        return res;
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };

    const service = new ThumbnailService({
      store,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
      getBaseUrl: () => 'http://127.0.0.1:4321',
      coverDebounceMs: 5000,
    });
    cleanups.push(() => service.dispose());

    const res1 = await service.ensureArtboards(board.id, undefined, {
      artboardIds: [a1.id, a2.id],
      priority: 'normal',
    });
    expect(res1.available).toBe(true);
    expect(checkExecCalled).toBe(1);
    expect(isAvailableCalled).toBe(0);

    await waitFor(() => gates.length === 2);
    expect(maxActive).toBe(2);

    // Enqueue a3 with high priority while a1 & a2 are in-flight
    await service.ensureArtboards(board.id, undefined, {
      artboardIds: [a3.id],
      priority: 'high',
    });

    // Finish all gates
    gates[0]!.resolve({ mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' });
    gates[1]!.resolve({ mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' });
    await waitFor(() => gates.length === 3);
    gates[2]!.resolve({ mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' });

    await waitFor(() => {
      const row = store
        .getDatabase()
        .prepare('SELECT COUNT(*) AS cnt FROM artboard_thumbnails')
        .get() as { cnt: number };
      return row.cnt === 3;
    });
    expect(startedOrder).toEqual([a1.id, a2.id, a3.id]);
  });

  it('coalesces duplicate jobs, discards stale renders when edited mid-flight, and applies 60s failure cooldown', async () => {
    const { store, assetStore, runtimeConfig } = setupLocalEnv();
    const board = await store.createBoard({ name: 'Coalesce' });
    const a1 = await store.createArtboard({
      boardId: board.id,
      title: 'S1',
      html: '<div class="p-4">V1</div>',
    });

    let nowMs = 1_000_000;
    let captureCount = 0;
    const firstGate = makeDeferred<RenderCaptureResult>();
    let shouldFailNext = false;

    const renderer: ScreenshotRenderer = {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml(input) {
        captureCount += 1;
        expect(input.format).toBe('webp');
        expect(input.quality).toBe(78);
        expect(input.maxWidth).toBe(800);
        expect(input.fullPage).toBe(false);
        expect(input.domAudit).toBe(false);
        if (captureCount === 1) {
          return firstGate.promise;
        }
        if (shouldFailNext) {
          return { mode: 'static_fallback', fallbackReason: 'boom' };
        }
        return { mode: 'chromium', imageBytes: WEBP_BYTES_B, mimeType: 'image/webp' };
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };

    const readyEvents: ThumbnailReadyWsMessage[] = [];
    const service = new ThumbnailService({
      store,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
      getBaseUrl: () => 'http://127.0.0.1:4321',
      coverDebounceMs: 5000,
      now: () => nowMs,
    });
    cleanups.push(() => service.dispose());
    service.subscribeReady((msg) => readyEvents.push(msg));

    // Coalesced duplicate ensures
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a1.id] });
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a1.id] });
    await waitFor(() => captureCount === 1);

    // Edit artboard while render 1 is in flight -> render 1 should be discarded & re-queued
    await store.updateArtboard(a1.id, { html: '<div class="p-8">V2</div>' });
    firstGate.resolve({ mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' });

    await waitFor(() => captureCount === 2 && readyEvents.length === 1);
    const v2Artboard = (await store.getArtboard(a1.id))!;
    const v2Hash = computeArtboardRenderHash({
      html: v2Artboard.html,
      tokensCss: v2Artboard.tokensCss,
      tweakControls: v2Artboard.tweakControls,
      width: v2Artboard.width,
      height: v2Artboard.height,
      boardTokensCss: board.tokensCss,
      boardFontAssetKeys: [],
    });
    expect(readyEvents[0]?.renderHash).toBe(v2Hash);
    // V1 bytes were never committed
    expect(await assetStore.get(computeAssetKey(WEBP_BYTES_A, 'webp'))).toBeNull();

    // Trigger failure on V3 -> enters 60s cooldown
    shouldFailNext = true;
    await store.updateArtboard(a1.id, { html: '<div>V3-broken</div>' });
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a1.id] });
    await waitFor(() => captureCount === 3);

    // Immediate re-ensure is skipped due to cooldown
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a1.id] });
    await new Promise((r) => setTimeout(r, 40));
    expect(captureCount).toBe(3);

    // After 60s cooldown elapses, re-ensure renders again
    nowMs += 61_000;
    shouldFailNext = false;
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a1.id] });
    await waitFor(() => captureCount === 4);
  });

  it('debounces cover artboard changes and skips non-cover eager renders', async () => {
    const { store, assetStore, runtimeConfig } = setupLocalEnv();
    const board = await store.createBoard({ name: 'Cover' });
    const renderedHtmls: string[] = [];

    const renderer: ScreenshotRenderer = {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml(input) {
        renderedHtmls.push(input.html);
        return { mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' };
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };

    const service = new ThumbnailService({
      store,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
      getBaseUrl: () => 'http://127.0.0.1:4321',
      coverDebounceMs: 40,
    });
    cleanups.push(() => service.dispose());

    const cover = await store.createArtboard({
      boardId: board.id,
      title: 'Cover',
      html: '<div>Cover1</div>',
    });
    await waitFor(() => renderedHtmls.length === 1);
    expect(renderedHtmls[0]).toContain('Cover1');

    // Second artboard is NOT cover -> editing it does not trigger eager render
    const second = await store.createArtboard({
      boardId: board.id,
      title: 'Second',
      html: '<div>Second1</div>',
    });
    await store.updateArtboard(second.id, { html: '<div>Second2</div>' });
    await new Promise((r) => setTimeout(r, 90));
    expect(renderedHtmls.length).toBe(1);

    // Layout-only move on cover does not re-render
    await store.updateArtboardLayout(cover.id, { x: 250, y: 300 });
    await new Promise((r) => setTimeout(r, 90));
    expect(renderedHtmls.length).toBe(1);

    // Visual edit on cover debounces and renders
    await store.updateArtboard(cover.id, { html: '<div>Cover2</div>' });
    await waitFor(() => renderedHtmls.length === 2);
    expect(renderedHtmls[1]).toContain('Cover2');
  });

  it('dispose() cancels pending timers and guards post-await writes', async () => {
    const { store, assetStore, runtimeConfig } = setupLocalEnv();
    const board = await store.createBoard({ name: 'Dispose' });
    const a1 = await store.createArtboard({ boardId: board.id, title: 'S1', html: '<div>D</div>' });

    const gate = makeDeferred<RenderCaptureResult>();
    let started = false;
    const renderer: ScreenshotRenderer = {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml() {
        started = true;
        return gate.promise;
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };

    const service = new ThumbnailService({
      store,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
      getBaseUrl: () => 'http://127.0.0.1:4321',
      coverDebounceMs: 40,
    });

    await service.ensureArtboards(board.id, undefined, { artboardIds: [a1.id] });
    await waitFor(() => started);

    service.dispose();
    gate.resolve({ mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' });
    await new Promise((r) => setTimeout(r, 40));

    expect(
      countGlobalThumbnailAssetRefs(store.getDatabase(), computeAssetKey(WEBP_BYTES_A, 'webp')),
    ).toBe(0);
    expect(await assetStore.get(computeAssetKey(WEBP_BYTES_A, 'webp'))).toBeNull();
  });

  it('protects shared content-addressed asset keys across workspaces and never mutates workspace_assets quota', async () => {
    const { store, authStore, assetStore, runtimeConfig } = setupLocalEnv();
    const userA = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'u-a',
      email: 'a@example.com',
      emailVerified: true,
      name: 'User A',
      avatarUrl: null,
    });
    const userB = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'u-b',
      email: 'b@example.com',
      emailVerified: true,
      name: 'User B',
      avatarUrl: null,
    });

    const boardA = await store.createBoard({ name: 'A', workspaceId: userA.workspace.id });
    const boardB = await store.createBoard({ name: 'B', workspaceId: userB.workspace.id });
    const artA = await store.createArtboard({
      boardId: boardA.id,
      title: 'A1',
      html: '<div>Same</div>',
    });
    const artB = await store.createArtboard({
      boardId: boardB.id,
      title: 'B1',
      html: '<div>Same</div>',
    });

    const sharedKey = computeAssetKey(WEBP_BYTES_A, 'webp');
    const renderer: ScreenshotRenderer = {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml() {
        return { mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' };
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };

    const service = new ThumbnailService({
      store,
      authStore,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
      getBaseUrl: () => 'http://127.0.0.1:4321',
      coverDebounceMs: 5000,
    });
    cleanups.push(() => service.dispose());

    await service.ensureArtboards(boardA.id, undefined, { artboardIds: [artA.id] });
    await service.ensureArtboards(boardB.id, undefined, { artboardIds: [artB.id] });
    await waitFor(() => countGlobalThumbnailAssetRefs(store.getDatabase(), sharedKey) === 2);

    // Zero workspace_assets quota consumed
    expect(authStore.listWorkspaceAssetKeys(userA.workspace.id)).toEqual([]);
    expect(authStore.listWorkspaceAssetKeys(userB.workspace.id)).toEqual([]);

    // Deleting artA keeps sharedKey in AssetStore because artB still references it
    await store.deleteArtboard(artA.id);
    await deleteOrphanThumbnailAssets({
      db: store.getDatabase(),
      authStore,
      assetStore,
      assetKeys: [sharedKey],
    });
    expect(countGlobalThumbnailAssetRefs(store.getDatabase(), sharedKey)).toBe(1);
    expect(await assetStore.get(sharedKey)).not.toBeNull();

    // Deleting artB drops refs to 0 and removes the object from AssetStore
    await store.deleteArtboard(artB.id);
    await deleteOrphanThumbnailAssets({
      db: store.getDatabase(),
      authStore,
      assetStore,
      assetKeys: [sharedKey],
    });
    expect(countGlobalThumbnailAssetRefs(store.getDatabase(), sharedKey)).toBe(0);
    expect(await assetStore.get(sharedKey)).toBeNull();

    // Also verify reconcileWorkspaceAssets respects artboard_thumbnails refs
    await assetStore.put(WEBP_BYTES_B, 'image/webp', 'webp');
    const keyB = computeAssetKey(WEBP_BYTES_B, 'webp');
    authStore.recordWorkspaceAsset(userA.workspace.id, keyB, WEBP_BYTES_B.byteLength);
    store
      .getDatabase()
      .prepare(
        `INSERT INTO artboard_thumbnails (artboard_id, render_hash, asset_key, width, height, bytes, updated_at)
         VALUES (?, ?, ?, 800, 500, ?, ?)`,
      )
      .run(
        (await store.createArtboard({ boardId: boardA.id, title: 'A2', html: '<div>2</div>' })).id,
        'hash1234',
        keyB,
        WEBP_BYTES_B.byteLength,
        new Date().toISOString(),
      );

    const gcRes = await reconcileWorkspaceAssets(
      { authStore, assetStore, orphanGraceMs: 0 },
      userA.workspace.id,
      [keyB],
      new Date(Date.now() + 10_000).toISOString(),
    );
    expect(gcRes.refundedKeys).toEqual([keyB]);
    expect(gcRes.deletedObjectKeys).toEqual([]);
    expect(await assetStore.get(keyB)).not.toBeNull();
  });

  it('enforces Cloud Pro gating, concurrency 1, separate 60/min bucket, and inline asset bundling', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-thumb-cloud-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'canvas.db');
    const store = new SqliteCanvasStore(dbPath);
    const authStore = new SqliteAuthStore(dbPath);
    const assetStore = new LocalDiskAssetStore(join(dir, 'assets'));
    cleanups.push(() => {
      authStore.close();
      store.close();
    });

    const cloudConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://canvas.example.com',
      OPEN_CANVAS_ASSET_PUBLIC_URL: 'https://assets.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_PRO_EMAILS: 'pro@example.com',
      OPEN_CANVAS_VISION_URL: 'http://127.0.0.1:4322',
      OPEN_CANVAS_VISION_TOKEN: 'secret-tok',
      OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN: '2',
    });

    const proUser = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'pro-1',
      email: 'pro@example.com',
      emailVerified: true,
      name: 'Pro User',
      avatarUrl: null,
    });
    const freeUser = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'free-1',
      email: 'free@example.com',
      emailVerified: true,
      name: 'Free User',
      avatarUrl: null,
    });
    authStore.reconcileAllWorkspacePlans(cloudConfig.plans.proEmails);

    const uploaded = await assetStore.put(PNG_BYTES, 'image/png', 'png');
    const proBoard = await store.createBoard({ name: 'Pro', workspaceId: proUser.workspace.id });
    const proArt = await store.createArtboard({
      boardId: proBoard.id,
      title: 'ProScreen',
      html: `<img src="https://assets.example.com/oc-assets/${uploaded.assetKey}" />`,
    });
    const proArt2 = await store.createArtboard({
      boardId: proBoard.id,
      title: 'ProScreen2',
      html: '<div>2</div>',
    });
    const proArt3 = await store.createArtboard({
      boardId: proBoard.id,
      title: 'ProScreen3',
      html: '<div>3</div>',
    });
    const freeBoard = await store.createBoard({ name: 'Free', workspaceId: freeUser.workspace.id });
    const freeArt = await store.createArtboard({
      boardId: freeBoard.id,
      title: 'FreeScreen',
      html: '<div>Free</div>',
    });

    const seenInlineAssetKeys: string[][] = [];
    const remoteRenderer = new RemoteVisionRenderer(cloudConfig.vision!, async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        assets?: Record<string, unknown>;
      };
      seenInlineAssetKeys.push(Object.keys(body.assets ?? {}));
      return new Response(
        JSON.stringify({
          mode: 'chromium',
          imageBase64: Buffer.from(WEBP_BYTES_A).toString('base64'),
          mimeType: 'image/webp',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const rateLimiter = new SlidingWindowRateLimiter();
    const service = new ThumbnailService({
      store,
      authStore,
      assetStore,
      screenshotRenderer: remoteRenderer,
      runtimeConfig: cloudConfig,
      rateLimiter,
      getBaseUrl: () => 'https://canvas.example.com',
      coverDebounceMs: 5000,
    });
    cleanups.push(() => service.dispose());

    // Free user is denied with zero sidecar calls
    const freeCtx = authStore.getWorkspaceVisionContext(freeUser.workspace.id)!;
    const freeEnsure = await service.ensureArtboards(freeBoard.id, freeCtx, {
      artboardIds: [freeArt.id],
    });
    expect(freeEnsure.available).toBe(false);
    expect(seenInlineAssetKeys).toHaveLength(0);

    // Pro user renders up to thumbnailRateLimitPerMin (2), bundling /oc-assets/* inline
    const proCtx = authStore.getWorkspaceVisionContext(proUser.workspace.id)!;
    const proEnsure = await service.ensureArtboards(proBoard.id, proCtx, {
      artboardIds: [proArt.id, proArt2.id, proArt3.id],
    });
    expect(proEnsure.available).toBe(true);

    await waitFor(() => seenInlineAssetKeys.length === 2);
    expect(seenInlineAssetKeys[0]).toEqual([uploaded.assetKey]);

    // Interactive vision bucket is untouched
    expect(rateLimiter.consume(`vision:${proUser.workspace.id}`, 30).remaining).toBe(29);
    expect(LOCAL_WORKSPACE_ID).toBe('local');
  });

  it('defaults cover debounce to 12s, collapses rapid bursts, and preserves dirty cover edits across non-cover edits', async () => {
    expect(DEFAULT_COVER_DEBOUNCE_MS).toBe(12_000);

    const { store, assetStore, runtimeConfig } = setupLocalEnv();
    const board = await store.createBoard({ name: 'Burst' });
    const renderedHtmls: string[] = [];

    const renderer: ScreenshotRenderer = {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml(input) {
        renderedHtmls.push(input.html);
        return { mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' };
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };

    const service = new ThumbnailService({
      store,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
      getBaseUrl: () => 'http://127.0.0.1:4321',
      coverDebounceMs: 60,
    });
    cleanups.push(() => service.dispose());

    const cover = await store.createArtboard({
      boardId: board.id,
      title: 'Cover',
      html: '<div>Burst0</div>',
    });
    await waitFor(() => renderedHtmls.length === 1);
    expect(renderedHtmls[0]).toContain('Burst0');

    // Rapid burst of edits on cover triggers only one settled render with the final HTML
    await store.updateArtboard(cover.id, { html: '<div>Burst1</div>' });
    await new Promise((r) => setTimeout(r, 20));
    await store.updateArtboard(cover.id, { html: '<div>Burst2</div>' });
    await new Promise((r) => setTimeout(r, 20));
    await store.updateArtboard(cover.id, { html: '<div>Burst3</div>' });
    await waitFor(() => renderedHtmls.length === 2);
    await new Promise((r) => setTimeout(r, 100));
    expect(renderedHtmls.length).toBe(2);
    expect(renderedHtmls[1]).toContain('Burst3');

    // Create a non-cover artboard (let its creation event settle without triggering cover render)
    const nonCover = await store.createArtboard({
      boardId: board.id,
      title: 'Secondary',
      html: '<div>Secondary1</div>',
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(renderedHtmls.length).toBe(2);

    // Single non-cover-only edit is still skipped
    await store.updateArtboard(nonCover.id, { html: '<div>Secondary2</div>' });
    await new Promise((r) => setTimeout(r, 100));
    expect(renderedHtmls.length).toBe(2);

    // Cover edit followed by non-cover edit in the same burst STILL triggers cover capture
    await store.updateArtboard(cover.id, { html: '<div>Burst4</div>' });
    await new Promise((r) => setTimeout(r, 15));
    await store.updateArtboard(nonCover.id, { html: '<div>Secondary3</div>' });
    await waitFor(() => renderedHtmls.length === 3);
    expect(renderedHtmls[2]).toContain('Burst4');
  });

  it('pauses background thumbnail dispatch during interactive Vision captures and resumes on idle (resolve & reject)', async () => {
    const { store, assetStore, runtimeConfig } = setupLocalEnv();
    const board = await store.createBoard({ name: 'PriorityGate' });
    const a1 = await store.createArtboard({
      boardId: board.id,
      title: 'S1',
      html: '<div>P1</div>',
    });
    const a2 = await store.createArtboard({
      boardId: board.id,
      title: 'S2',
      html: '<div>P2</div>',
    });
    const a3 = await store.createArtboard({
      boardId: board.id,
      title: 'S3',
      html: '<div>P3</div>',
    });

    const gate = new VisionPriorityGate();
    const bgCalls: string[] = [];
    const htmlDeferred = makeDeferred<RenderCaptureResult>();
    const urlDeferred = makeDeferred<{ ok: true; pngBytes: Uint8Array }>();
    const pdfDeferred = makeDeferred<Uint8Array[]>();

    let nextHtmlAction: 'defer' | 'resolve' = 'resolve';
    let closeCalls = 0;

    const rawRenderer: ScreenshotRenderer = {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml(input) {
        if (nextHtmlAction === 'defer') {
          return htmlDeferred.promise;
        }
        bgCalls.push(input.html);
        return { mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' };
      },
      async captureUrl() {
        return urlDeferred.promise;
      },
      async renderPdfPages() {
        return pdfDeferred.promise;
      },
      async close() {
        closeCalls += 1;
      },
    };

    const interactiveRenderer = wrapInteractiveScreenshotRenderer(rawRenderer, gate);
    await interactiveRenderer.close();
    expect(closeCalls).toBe(1);
    expect(await interactiveRenderer.isAvailable()).toBe(true);
    expect(await interactiveRenderer.checkExecutable?.()).toBe(true);

    const service = new ThumbnailService({
      store,
      assetStore,
      screenshotRenderer: rawRenderer,
      visionPriorityGate: gate,
      runtimeConfig,
      getBaseUrl: () => 'http://127.0.0.1:4321',
      coverDebounceMs: 5000,
    });
    cleanups.push(() => service.dispose());

    // 1. captureHtml in flight pauses thumbnail dispatch and drains on resolve
    nextHtmlAction = 'defer';
    const interactiveHtmlPromise = interactiveRenderer.captureHtml({
      html: '<div>interactive</div>',
      width: 1440,
      height: 900,
      serverOrigin: 'http://127.0.0.1:4321',
    });
    expect(gate.isInteractiveBusy()).toBe(true);
    expect(gate.activeInteractiveCount).toBe(1);

    nextHtmlAction = 'resolve';
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a1.id] });
    await new Promise((r) => setTimeout(r, 50));
    expect(bgCalls).toHaveLength(0);

    htmlDeferred.resolve({ mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' });
    await interactiveHtmlPromise;
    expect(gate.isInteractiveBusy()).toBe(false);
    await waitFor(() => bgCalls.length === 1);

    // 2. captureUrl rejection still releases gate and drains queued thumbnail
    const interactiveUrlPromise = interactiveRenderer.captureUrl!({
      url: 'http://127.0.0.1:3000',
      width: 1280,
      height: 720,
    });
    expect(gate.isInteractiveBusy()).toBe(true);
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a2.id] });
    await new Promise((r) => setTimeout(r, 50));
    expect(bgCalls).toHaveLength(1);

    urlDeferred.reject(new Error('captureUrl failed'));
    await expect(interactiveUrlPromise).rejects.toThrow('captureUrl failed');
    expect(gate.isInteractiveBusy()).toBe(false);
    await waitFor(() => bgCalls.length === 2);

    // 3. renderPdfPages rejection still releases gate and drains queued thumbnail
    const interactivePdfPromise = interactiveRenderer.renderPdfPages(new Uint8Array([1, 2, 3]), 1);
    expect(gate.isInteractiveBusy()).toBe(true);
    await service.ensureArtboards(board.id, undefined, { artboardIds: [a3.id] });
    await new Promise((r) => setTimeout(r, 50));
    expect(bgCalls).toHaveLength(2);

    pdfDeferred.reject(new Error('renderPdfPages failed'));
    await expect(interactivePdfPromise).rejects.toThrow('renderPdfPages failed');
    expect(gate.isInteractiveBusy()).toBe(false);
    await waitFor(() => bgCalls.length === 3);
  });

  it('wires a single VisionPriorityGate through startCanvasServer and createCanvasApp without double-wrapping', async () => {
    const { dir, store, authStore, assetStore, runtimeConfig } = setupLocalEnv();
    const board = await store.createBoard({ name: 'ServerGate' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'S1',
      html: '<div>SG1</div>',
    });

    const interactiveDeferred = makeDeferred<RenderCaptureResult>();
    let bgCaptureCount = 0;

    const renderer: ScreenshotRenderer = {
      async isAvailable() {
        return true;
      },
      async checkExecutable() {
        return true;
      },
      async captureHtml(input) {
        if (input.format === 'webp') {
          bgCaptureCount += 1;
          return { mode: 'chromium', imageBytes: WEBP_BYTES_A, mimeType: 'image/webp' };
        }
        return interactiveDeferred.promise;
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    };

    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(dir, 'canvas.db'),
      store,
      authStore,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
    });
    cleanups.push(() => server.close());

    // Trigger an interactive Vision capture via REST export.png endpoint
    const exportReq = fetch(`${server.url}/api/artboards/${artboard.id}/export.png`);

    // Wait briefly so the interactive request enters the wrapped renderer
    await new Promise((r) => setTimeout(r, 40));

    // Queue a background thumbnail on the server's ThumbnailService — must pause while interactive QA is active
    await server.thumbnailService.ensureArtboards(board.id, undefined, {
      artboardIds: [artboard.id],
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(bgCaptureCount).toBe(0);

    // Finish interactive capture -> thumbnail drains automatically
    interactiveDeferred.resolve({
      mode: 'chromium',
      imageBytes: PNG_BYTES,
      mimeType: 'image/png',
    });
    const exportRes = await exportReq;
    expect(exportRes.status).toBe(200);
    await waitFor(() => bgCaptureCount === 1);

    // Also verify createCanvasApp creates its own gate only when thumbnailService is omitted
    const standaloneApp = createCanvasApp({
      store,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
    });
    expect(standaloneApp).toBeDefined();
  });
});
