import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reconcileWorkspaceAssets, sweepOrphanAssets } from '../../src/server/asset-gc.js';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import {
  createWorkspaceAssetQuotaContext,
  putWorkspaceAsset,
} from '../../src/server/workspace-quota.js';
import { LOCAL_WORKSPACE_ID } from '../../src/shared/types.js';

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5, 6]);
const PNG_C = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 8, 9]);

describe('asset-gc', () => {
  let tempDir: string;
  let nowMs: number;
  let canvasStore: SqliteCanvasStore;
  let authStore: SqliteAuthStore;
  let assetStore: LocalDiskAssetStore;

  const cloudConfig = parseRuntimeConfig({
    OPEN_CANVAS_MODE: 'cloud',
    OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
    OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
    OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
  });

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-asset-gc-'));
    nowMs = Date.parse('2026-12-11T10:00:00.000Z');
    const dbPath = join(tempDir, 'canvas.db');
    canvasStore = new SqliteCanvasStore(dbPath);
    authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    assetStore = new LocalDiskAssetStore(join(tempDir, 'assets'));
  });

  afterEach(() => {
    authStore.close();
    canvasStore.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('refunds workspace_assets, preserves tokens_css/other-board refs, and respects cross-workspace & local refs', async () => {
    const wsA = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-gc-a',
      email: 'a@example.com',
      emailVerified: true,
      name: 'A',
      avatarUrl: null,
    }).workspace.id;
    const wsB = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-gc-b',
      email: 'b@example.com',
      emailVerified: true,
      name: 'B',
      avatarUrl: null,
    }).workspace.id;

    const quotaA = createWorkspaceAssetQuotaContext(cloudConfig, authStore, wsA, 'personal');
    const quotaB = createWorkspaceAssetQuotaContext(cloudConfig, authStore, wsB, 'personal');

    const storedA = await putWorkspaceAsset(assetStore, PNG_A, 'image/png', 'png', quotaA);
    await putWorkspaceAsset(assetStore, PNG_A, 'image/png', 'png', quotaB);
    const storedB = await putWorkspaceAsset(assetStore, PNG_B, 'image/png', 'png', quotaA);
    const storedC = await putWorkspaceAsset(assetStore, PNG_C, 'image/png', 'png', quotaA);

    const boardA1 = await canvasStore.createBoard({
      name: 'Board A1',
      workspaceId: wsA,
      tokensCss: `:root { --bg: url(/oc-assets/${storedB.assetKey}); }`,
    });
    const boardA2 = await canvasStore.createBoard({
      name: 'Board A2',
      workspaceId: wsA,
    });
    await canvasStore.createArtboard({
      boardId: boardA2.id,
      title: 'Artboard A2',
      html: '<div>css ref</div>',
      tokensCss: `:root { --logo: url(/oc-assets/${storedC.assetKey}); }`,
    });
    // Workspace B also references storedA
    const boardB1 = await canvasStore.createBoard({ name: 'Board B1', workspaceId: wsB });
    await canvasStore.createArtboard({
      boardId: boardB1.id,
      title: 'Artboard B1',
      html: `<img src="/oc-assets/${storedA.assetKey}" />`,
    });

    // Reconcile wsA: storedB (board tokens_css) and storedC (artboard tokens_css) stay live;
    // storedA is unreferenced in wsA -> refunded in wsA, but kept on disk because wsB still holds it!
    const cutoff1 = authStore.nowIso();
    const res1 = await reconcileWorkspaceAssets(
      { authStore, assetStore },
      wsA,
      [storedA.assetKey, storedB.assetKey, storedC.assetKey],
      cutoff1,
    );
    expect(res1.refundedKeys).toEqual([storedA.assetKey]);
    expect(res1.deletedObjectKeys).toEqual([]);
    expect(authStore.hasWorkspaceAsset(wsA, storedA.assetKey)).toBe(false);
    expect(authStore.hasWorkspaceAsset(wsA, storedB.assetKey)).toBe(true);
    expect(authStore.hasWorkspaceAsset(wsA, storedC.assetKey)).toBe(true);
    expect(await assetStore.get(storedA.assetKey)).not.toBeNull();

    // Now delete boardB1 and reconcile wsB: storedA has 0 refs globally -> deleted from disk
    await canvasStore.deleteBoard(boardB1.id);
    const cutoff2 = authStore.nowIso();
    const res2 = await reconcileWorkspaceAssets(
      { authStore, assetStore },
      wsB,
      [storedA.assetKey],
      cutoff2,
    );
    expect(res2.refundedKeys).toEqual([storedA.assetKey]);
    expect(res2.deletedObjectKeys).toEqual([storedA.assetKey]);
    expect(await assetStore.get(storedA.assetKey)).toBeNull();

    // Local board reference prevents disk deletion even when cloud workspace_assets drops to 0
    await canvasStore.createBoard({
      name: 'Local Board',
      workspaceId: LOCAL_WORKSPACE_ID,
      tokensCss: `:root { --local: url(/oc-assets/${storedB.assetKey}); }`,
    });
    await canvasStore.deleteBoard(boardA1.id);
    const res3 = await reconcileWorkspaceAssets(
      { authStore, assetStore },
      wsA,
      [storedB.assetKey],
      authStore.nowIso(),
    );
    expect(res3.refundedKeys).toEqual([storedB.assetKey]);
    expect(res3.deletedObjectKeys).toEqual([]);
    expect(await assetStore.get(storedB.assetKey)).not.toBeNull();
  });

  it('respects 15 min sweep grace window and refreshes created_at on same-workspace re-upload', async () => {
    const ws = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-gc-grace',
      email: 'grace@example.com',
      emailVerified: true,
      name: 'Grace',
      avatarUrl: null,
    }).workspace.id;
    const quota = createWorkspaceAssetQuotaContext(cloudConfig, authStore, ws, 'personal');

    const stored = await putWorkspaceAsset(assetStore, PNG_A, 'image/png', 'png', quota);

    // At +10m, sweep preserves unreferenced upload
    nowMs += 10 * 60_000;
    const sweep10m = await sweepOrphanAssets({ authStore, assetStore, orphanGraceMs: 15 * 60_000 });
    expect(sweep10m.refundedKeys).toEqual([]);
    expect(await assetStore.get(stored.assetKey)).not.toBeNull();

    // At +14m55s, user re-uploads the same hash -> created_at refreshes, resetting the 15m window
    nowMs += 4 * 60_000 + 55_000;
    await putWorkspaceAsset(assetStore, PNG_A, 'image/png', 'png', quota);

    // At +15m05s (only 10s after re-upload), sweep must still preserve it
    nowMs += 10_000;
    const sweepAfterReupload = await sweepOrphanAssets({
      authStore,
      assetStore,
      orphanGraceMs: 15 * 60_000,
    });
    expect(sweepAfterReupload.refundedKeys).toEqual([]);
    expect(await assetStore.get(stored.assetKey)).not.toBeNull();

    // At +15m01s after re-upload, sweep reclaims it
    nowMs += 15 * 60_000;
    const sweepExpired = await sweepOrphanAssets({
      authStore,
      assetStore,
      orphanGraceMs: 15 * 60_000,
    });
    expect(sweepExpired.refundedKeys).toEqual([stored.assetKey]);
    expect(sweepExpired.deletedObjectKeys).toEqual([stored.assetKey]);
    expect(await assetStore.get(stored.assetKey)).toBeNull();
  });
});
