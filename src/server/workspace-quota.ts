import { StoreError, type WorkspaceKind, type WorkspacePlan } from '../shared/types.js';
import { withAssetKeyLock } from './asset-gc.js';
import {
  type AssetStore,
  computeAssetKey,
  type StoredAsset,
  type SupportedBinaryExt,
} from './asset-store.js';
import type { SqliteAuthStore } from './auth-store.js';
import { quotaLimitMessage } from './quota-messages.js';
import type { ServerRuntimeConfig } from './runtime-config.js';

export type RuntimeWorkspaceKind = 'local' | WorkspaceKind;

export interface ResolvedWorkspaceLimits {
  readonly maxBoards: number;
  readonly maxArtboards: number;
  readonly maxAssetBytes: number;
  readonly maxPats: number;
  readonly writesPerMin: number;
}

export function resolveWorkspaceLimits(
  runtimeConfig: ServerRuntimeConfig,
  workspaceKind: RuntimeWorkspaceKind,
  workspacePlan: WorkspacePlan = 'free',
): ResolvedWorkspaceLimits {
  if (workspaceKind === 'guest') {
    return {
      maxBoards: runtimeConfig.guest.maxBoards,
      maxArtboards: runtimeConfig.guest.maxArtboards,
      maxAssetBytes: runtimeConfig.guest.maxAssetBytes,
      maxPats: runtimeConfig.guest.maxPats,
      writesPerMin: runtimeConfig.guest.writesPerMin,
    };
  }
  if ((workspaceKind === 'personal' || workspaceKind === 'team') && workspacePlan === 'pro') {
    return {
      maxBoards: runtimeConfig.proQuotas.maxBoardsPerWorkspace,
      maxArtboards: runtimeConfig.proQuotas.maxArtboardsPerBoard,
      maxAssetBytes: runtimeConfig.proQuotas.maxAssetBytesPerWorkspace,
      maxPats: runtimeConfig.proQuotas.maxPatsPerUser,
      writesPerMin: runtimeConfig.proQuotas.writesPerMin,
    };
  }
  if (
    (workspaceKind === 'personal' || workspaceKind === 'team') &&
    runtimeConfig.guest.mode === 'open'
  ) {
    return {
      maxBoards: Math.max(
        runtimeConfig.quotas.maxBoardsPerWorkspace,
        runtimeConfig.guest.maxBoards,
      ),
      maxArtboards: Math.max(
        runtimeConfig.quotas.maxArtboardsPerBoard,
        runtimeConfig.guest.maxArtboards,
      ),
      maxAssetBytes: Math.max(
        runtimeConfig.quotas.maxAssetBytesPerWorkspace,
        runtimeConfig.guest.maxAssetBytes,
      ),
      maxPats: Math.max(runtimeConfig.quotas.maxPatsPerUser, runtimeConfig.guest.maxPats),
      writesPerMin: Math.max(
        runtimeConfig.rateLimits.writesPerMin,
        runtimeConfig.guest.writesPerMin,
      ),
    };
  }
  return {
    maxBoards: runtimeConfig.quotas.maxBoardsPerWorkspace,
    maxArtboards: runtimeConfig.quotas.maxArtboardsPerBoard,
    maxAssetBytes: runtimeConfig.quotas.maxAssetBytesPerWorkspace,
    maxPats: runtimeConfig.quotas.maxPatsPerUser,
    writesPerMin: runtimeConfig.rateLimits.writesPerMin,
  };
}

export interface WorkspaceAssetQuotaContext {
  workspaceId: string;
  maxAssetBytes: number;
  authStore: SqliteAuthStore;
}

export function createWorkspaceAssetQuotaContext(
  runtimeConfig: ServerRuntimeConfig,
  authStore: SqliteAuthStore | undefined,
  workspaceId: string,
  workspaceKind: RuntimeWorkspaceKind = 'personal',
  workspacePlan: WorkspacePlan = 'free',
): WorkspaceAssetQuotaContext | undefined {
  if (runtimeConfig.mode !== 'cloud' || !authStore) {
    return undefined;
  }
  return {
    workspaceId,
    maxAssetBytes: resolveWorkspaceLimits(runtimeConfig, workspaceKind, workspacePlan)
      .maxAssetBytes,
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
  if (quota.maxAssetBytes === 0) {
    throw new StoreError(
      'QUOTA_EXCEEDED',
      'Sign in with GitHub or Google to upload images, references, or fonts.',
    );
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
      quotaLimitMessage({
        subject: 'Workspace asset storage',
        unit: 'bytes',
        current: currentBytes,
        limit: quota.maxAssetBytes,
        remedy: 'remove unused assets',
      }),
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
  const assetKey = computeAssetKey(bytes, ext);
  return withAssetKeyLock(assetKey, async () => {
    if (quota) {
      assertWorkspaceAssetBatchQuota(quota, [{ bytes, ext }]);
    }
    const stored = await assetStore.put(bytes, mimeType, ext);
    if (quota) {
      quota.authStore.recordWorkspaceAsset(quota.workspaceId, stored.assetKey, stored.bytes);
    }
    return stored;
  });
}

export function formatFreeQuotaUpgradeMessage(
  message: string,
  principal?: { workspaceKind?: string; workspacePlan?: string },
): string {
  if (
    (principal?.workspaceKind === 'personal' || principal?.workspaceKind === 'team') &&
    principal.workspacePlan === 'free' &&
    !message.includes('Upgrade to Team')
  ) {
    return `${message} Upgrade to Team for higher limits.`;
  }
  return message;
}
