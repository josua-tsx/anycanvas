import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { LOCAL_WORKSPACE_ID } from '../shared/types.js';
import type { AssetStore } from './asset-store.js';
import type { SqliteAuthStore } from './auth-store.js';

const OC_ASSET_PATH_RE =
  /\/oc-assets\/([a-f0-9]{16,64}\.(?:png|jpe?g|webp|gif|svg|woff2|ttf|otf|pdf))/gi;

const assetKeyQueues = new Map<string, Promise<void>>();

/**
 * Serializes in-process upload (`putWorkspaceAsset`) and delete (`reconcileWorkspaceAssets`)
 * operations per content-addressed `assetKey` so concurrent requests never race.
 */
export async function withAssetKeyLock<T>(assetKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = assetKeyQueues.get(assetKey) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  assetKeyQueues.set(assetKey, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (assetKeyQueues.get(assetKey) === chained) {
      assetKeyQueues.delete(assetKey);
    }
  }
}

export function extractOcAssetKeysFromText(text: string | null | undefined): string[] {
  if (!text || text.length === 0) {
    return [];
  }
  const keys: string[] = [];
  for (const match of text.matchAll(OC_ASSET_PATH_RE)) {
    const key = match[1]?.toLowerCase();
    if (key) {
      keys.push(key);
    }
  }
  return keys;
}

/**
 * Collects every `asset_key` currently referenced by boards in `workspaceId`
 * across `board_references`, `board_fonts`, `boards.tokens_css`,
 * `artboards.tokens_css`, `artboards.html`, and `artboard_versions.html`.
 */
export function collectWorkspaceLiveAssetKeys(
  db: DatabaseSyncType,
  workspaceId: string,
): Set<string> {
  const live = new Set<string>();

  const refRows = db
    .prepare(
      `SELECT br.asset_key, br.preview_asset_keys_json
       FROM board_references br
       INNER JOIN boards b ON b.id = br.board_id
       WHERE b.workspace_id = ?`,
    )
    .all(workspaceId) as Array<{ asset_key: string | null; preview_asset_keys_json: string }>;

  for (const row of refRows) {
    if (row.asset_key) {
      live.add(row.asset_key);
    }
    try {
      const previews = JSON.parse(row.preview_asset_keys_json) as unknown;
      if (Array.isArray(previews)) {
        for (const p of previews) {
          if (typeof p === 'string' && p.length > 0) {
            live.add(p);
          }
        }
      }
    } catch {
      // Ignore malformed preview JSON
    }
  }

  const fontRows = db
    .prepare(
      `SELECT bf.asset_key
       FROM board_fonts bf
       INNER JOIN boards b ON b.id = bf.board_id
       WHERE b.workspace_id = ?`,
    )
    .all(workspaceId) as Array<{ asset_key: string }>;
  for (const row of fontRows) {
    if (row.asset_key) {
      live.add(row.asset_key);
    }
  }

  const boardCssRows = db
    .prepare('SELECT tokens_css FROM boards WHERE workspace_id = ?')
    .all(workspaceId) as Array<{ tokens_css: string }>;
  for (const row of boardCssRows) {
    for (const key of extractOcAssetKeysFromText(row.tokens_css)) {
      live.add(key);
    }
  }

  const artboardRows = db
    .prepare(
      `SELECT a.html, a.tokens_css
       FROM artboards a
       INNER JOIN boards b ON b.id = a.board_id
       WHERE b.workspace_id = ?`,
    )
    .all(workspaceId) as Array<{ html: string; tokens_css: string | null }>;
  for (const row of artboardRows) {
    for (const key of extractOcAssetKeysFromText(row.html)) {
      live.add(key);
    }
    for (const key of extractOcAssetKeysFromText(row.tokens_css)) {
      live.add(key);
    }
  }

  const versionRows = db
    .prepare(
      `SELECT av.html
       FROM artboard_versions av
       INNER JOIN artboards a ON a.id = av.artboard_id
       INNER JOIN boards b ON b.id = a.board_id
       WHERE b.workspace_id = ?`,
    )
    .all(workspaceId) as Array<{ html: string }>;
  for (const row of versionRows) {
    for (const key of extractOcAssetKeysFromText(row.html)) {
      live.add(key);
    }
  }

  return live;
}

export function isAssetReferencedInLocalWorkspace(db: DatabaseSyncType, assetKey: string): boolean {
  return collectWorkspaceLiveAssetKeys(db, LOCAL_WORKSPACE_ID).has(assetKey);
}

export function countGlobalThumbnailAssetRefs(db: DatabaseSyncType, assetKey: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM artboard_thumbnails WHERE asset_key = ?')
    .get(assetKey) as { cnt: number };
  return Number(row.cnt);
}

export interface DeleteOrphanThumbnailAssetsOptions {
  db: DatabaseSyncType;
  authStore?: SqliteAuthStore;
  assetStore: AssetStore;
  assetKeys: ReadonlyArray<string>;
  onError?: (err: unknown) => void;
}

/**
 * Deletes unreferenced thumbnail objects from `assetStore` under `withAssetKeyLock`
 * only when zero global `artboard_thumbnails`, `workspace_assets`, and local live
 * asset rows reference that content-addressed `assetKey`.
 */
export async function deleteOrphanThumbnailAssets(
  options: DeleteOrphanThumbnailAssetsOptions,
): Promise<string[]> {
  const { db, authStore, assetStore, assetKeys, onError = defaultAssetGcErrorLogger } = options;
  const uniqueKeys = Array.from(new Set(assetKeys.filter((k) => k.length > 0)));
  const deletedObjectKeys: string[] = [];

  for (const assetKey of uniqueKeys) {
    await withAssetKeyLock(assetKey, async () => {
      if (
        countGlobalThumbnailAssetRefs(db, assetKey) === 0 &&
        (authStore ? authStore.countGlobalWorkspaceAssetRefs(assetKey) === 0 : true) &&
        !isAssetReferencedInLocalWorkspace(db, assetKey)
      ) {
        try {
          await assetStore.delete(assetKey);
          deletedObjectKeys.push(assetKey);
        } catch (err) {
          onError(err);
        }
      }
    });
  }

  return deletedObjectKeys;
}

const defaultAssetGcErrorLogger = (err: unknown): void => {
  console.error('[asset-gc]', err);
};

export interface ReconcileWorkspaceAssetsOptions {
  authStore: SqliteAuthStore;
  assetStore: AssetStore;
  orphanGraceMs?: number;
  onError?: (err: unknown) => void;
}

export interface ReconcileWorkspaceAssetsResult {
  refundedKeys: string[];
  deletedObjectKeys: string[];
}

/**
 * Reconciles `workspace_assets` for `workspaceId` (refunding quota immediately for
 * unreferenced keys older than `cutoffIso`) and deletes underlying objects from
 * `assetStore` only when zero workspaces (and zero local boards) reference them.
 */
export async function reconcileWorkspaceAssets(
  options: ReconcileWorkspaceAssetsOptions,
  workspaceId: string,
  candidateKeys?: ReadonlyArray<string>,
  cutoffIso?: string,
): Promise<ReconcileWorkspaceAssetsResult> {
  const { authStore, assetStore, onError = defaultAssetGcErrorLogger } = options;
  const db = authStore.getDatabase();

  const keysToCheck = candidateKeys
    ? Array.from(new Set(candidateKeys.filter((k) => k.length > 0)))
    : authStore.listWorkspaceAssetKeys(workspaceId);

  const effectiveCutoffIso =
    cutoffIso ??
    (candidateKeys !== undefined
      ? authStore.nowIso()
      : new Date(authStore.nowMs() - (options.orphanGraceMs ?? 15 * 60_000)).toISOString());

  const refundedKeys: string[] = [];
  const deletedObjectKeys: string[] = [];

  for (const assetKey of keysToCheck) {
    await withAssetKeyLock(assetKey, async () => {
      const createdAt = authStore.getWorkspaceAssetCreatedAt(workspaceId, assetKey);
      if (createdAt === null || createdAt > effectiveCutoffIso) {
        return;
      }
      const liveKeys = collectWorkspaceLiveAssetKeys(db, workspaceId);
      if (liveKeys.has(assetKey)) {
        return;
      }

      const deletedRows = authStore.deleteWorkspaceAssets(workspaceId, [assetKey]);
      if (deletedRows === 0) {
        return;
      }
      refundedKeys.push(assetKey);

      if (
        authStore.countGlobalWorkspaceAssetRefs(assetKey) === 0 &&
        countGlobalThumbnailAssetRefs(db, assetKey) === 0 &&
        !isAssetReferencedInLocalWorkspace(db, assetKey)
      ) {
        try {
          await assetStore.delete(assetKey);
          deletedObjectKeys.push(assetKey);
        } catch (err) {
          onError(err);
        }
      }
    });
  }

  return { refundedKeys, deletedObjectKeys };
}

export async function sweepOrphanAssets(
  options: ReconcileWorkspaceAssetsOptions,
): Promise<ReconcileWorkspaceAssetsResult> {
  const { authStore } = options;
  const orphanGraceMs = options.orphanGraceMs ?? 15 * 60_000;
  const cutoffIso = new Date(authStore.nowMs() - orphanGraceMs).toISOString();
  const staleRows = authStore.listOlderWorkspaceAssets(cutoffIso);

  const keysByWorkspace = new Map<string, string[]>();
  for (const row of staleRows) {
    const existing = keysByWorkspace.get(row.workspaceId);
    if (existing) {
      existing.push(row.assetKey);
    } else {
      keysByWorkspace.set(row.workspaceId, [row.assetKey]);
    }
  }

  const refundedKeys: string[] = [];
  const deletedObjectKeys: string[] = [];

  for (const [workspaceId, keys] of keysByWorkspace) {
    const res = await reconcileWorkspaceAssets(options, workspaceId, keys, cutoffIso);
    refundedKeys.push(...res.refundedKeys);
    deletedObjectKeys.push(...res.deletedObjectKeys);
  }

  return { refundedKeys, deletedObjectKeys };
}

export interface AssetGcSweeperHandle {
  stop: () => void;
  runSweepNow: () => Promise<ReconcileWorkspaceAssetsResult>;
}

export function startAssetGcSweeper(options: {
  authStore: SqliteAuthStore;
  assetStore: AssetStore;
  intervalMs: number;
  orphanGraceMs: number;
  onError?: (err: unknown) => void;
}): AssetGcSweeperHandle {
  let running = false;
  const runSweepNow = async (): Promise<ReconcileWorkspaceAssetsResult> => {
    if (running) {
      return { refundedKeys: [], deletedObjectKeys: [] };
    }
    running = true;
    try {
      return await sweepOrphanAssets({
        authStore: options.authStore,
        assetStore: options.assetStore,
        orphanGraceMs: options.orphanGraceMs,
        onError: options.onError,
      });
    } catch (err) {
      (options.onError ?? defaultAssetGcErrorLogger)(err);
      return { refundedKeys: [], deletedObjectKeys: [] };
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void runSweepNow();
  }, options.intervalMs);
  timer.unref?.();

  return {
    stop: () => clearInterval(timer),
    runSweepNow,
  };
}
