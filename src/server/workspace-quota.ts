import { StoreError } from '../shared/types.js';
import {
  type AssetStore,
  computeAssetKey,
  type StoredAsset,
  type SupportedBinaryExt,
} from './asset-store.js';
import type { SqliteAuthStore } from './auth-store.js';
import type { ServerRuntimeConfig } from './runtime-config.js';

export interface WorkspaceAssetQuotaContext {
  workspaceId: string;
  maxAssetBytes: number;
  authStore: SqliteAuthStore;
}

export function createWorkspaceAssetQuotaContext(
  runtimeConfig: ServerRuntimeConfig,
  authStore: SqliteAuthStore | undefined,
  workspaceId: string,
): WorkspaceAssetQuotaContext | undefined {
  if (runtimeConfig.mode !== 'cloud' || !authStore) {
    return undefined;
  }
  return {
    workspaceId,
    maxAssetBytes: runtimeConfig.quotas.maxAssetBytesPerWorkspace,
    authStore,
  };
}

export function assertWorkspaceAssetBatchQuota(
  quota: WorkspaceAssetQuotaContext | undefined,
  items: ReadonlyArray<{ bytes: Uint8Array; ext: SupportedBinaryExt }>,
): void {
  if (!quota || items.length === 0) {
    return;
  }

  const unrecordedBytesByKey = new Map<string, number>();
  for (const item of items) {
    const assetKey = computeAssetKey(item.bytes, item.ext);
    if (unrecordedBytesByKey.has(assetKey)) {
      continue;
    }
    if (!quota.authStore.hasWorkspaceAsset(quota.workspaceId, assetKey)) {
      unrecordedBytesByKey.set(assetKey, item.bytes.byteLength);
    }
  }

  if (unrecordedBytesByKey.size === 0) {
    return;
  }

  let pendingBytes = 0;
  for (const b of unrecordedBytesByKey.values()) {
    pendingBytes += b;
  }

  const currentBytes = quota.authStore.getWorkspaceAssetBytes(quota.workspaceId);
  if (currentBytes + pendingBytes > quota.maxAssetBytes) {
    throw new StoreError(
      'QUOTA_EXCEEDED',
      `Workspace asset storage limit reached (${quota.maxAssetBytes} bytes max).`,
    );
  }
}

export async function putWorkspaceAsset(
  assetStore: AssetStore,
  bytes: Uint8Array,
  mimeType: string,
  ext: SupportedBinaryExt,
  quota?: WorkspaceAssetQuotaContext,
): Promise<StoredAsset> {
  if (quota) {
    assertWorkspaceAssetBatchQuota(quota, [{ bytes, ext }]);
  }
  const stored = await assetStore.put(bytes, mimeType, ext);
  if (quota) {
    quota.authStore.recordWorkspaceAsset(quota.workspaceId, stored.assetKey, stored.bytes);
  }
  return stored;
}
