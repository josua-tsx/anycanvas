import { describe, expect, it } from 'vitest';
import type { SqliteAuthStore } from '../../src/server/auth-store.js';
import {
  createDefaultLocalRuntimeConfig,
  parseRuntimeConfig,
} from '../../src/server/runtime-config.js';
import {
  assertWorkspaceAssetBatchQuota,
  createWorkspaceAssetQuotaContext,
  resolveWorkspaceLimits,
} from '../../src/server/workspace-quota.js';
import { StoreError } from '../../src/shared/types.js';

describe('workspace-quota', () => {
  it('resolves limits for local, personal, and guest workspaces', () => {
    const cloudConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });

    expect(resolveWorkspaceLimits(cloudConfig, 'guest')).toEqual({
      maxBoards: 1,
      maxArtboards: 8,
      maxAssetBytes: 0,
      maxPats: 1,
      writesPerMin: 60,
    });

    expect(resolveWorkspaceLimits(cloudConfig, 'personal', 'free')).toEqual({
      maxBoards: 5,
      maxArtboards: 30,
      maxAssetBytes: 157_286_400,
      maxPats: 3,
      writesPerMin: 120,
    });

    expect(resolveWorkspaceLimits(cloudConfig, 'personal', 'pro')).toEqual({
      maxBoards: 100,
      maxArtboards: 100,
      maxAssetBytes: 5_368_709_120,
      maxPats: 20,
      writesPerMin: 240,
    });

    expect(resolveWorkspaceLimits(cloudConfig, 'local')).toEqual({
      maxBoards: cloudConfig.quotas.maxBoardsPerWorkspace,
      maxArtboards: cloudConfig.quotas.maxArtboardsPerBoard,
      maxAssetBytes: cloudConfig.quotas.maxAssetBytesPerWorkspace,
      maxPats: cloudConfig.quotas.maxPatsPerUser,
      writesPerMin: cloudConfig.rateLimits.writesPerMin,
    });

    const proCtx = createWorkspaceAssetQuotaContext(
      cloudConfig,
      {} as SqliteAuthStore,
      'ws-pro',
      'personal',
      'pro',
    );
    expect(proCtx?.maxAssetBytes).toBe(5_368_709_120);
  });

  it('creates guest asset quota context with 0 maxAssetBytes in cloud mode and undefined in local mode', () => {
    const fakeAuthStore = {} as SqliteAuthStore;
    const localConfig = createDefaultLocalRuntimeConfig();
    expect(
      createWorkspaceAssetQuotaContext(localConfig, fakeAuthStore, 'ws-1', 'guest'),
    ).toBeUndefined();

    const cloudConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    });
    const ctx = createWorkspaceAssetQuotaContext(cloudConfig, fakeAuthStore, 'ws-guest', 'guest');
    expect(ctx).toEqual({
      workspaceId: 'ws-guest',
      maxAssetBytes: 0,
      authStore: fakeAuthStore,
    });
  });

  it('allows empty items batch for guest 0B quota and rejects non-empty binary uploads', () => {
    const fakeAuthStore = {} as SqliteAuthStore;
    const quota = {
      workspaceId: 'ws-guest',
      maxAssetBytes: 0,
      authStore: fakeAuthStore,
    };

    expect(() => assertWorkspaceAssetBatchQuota(quota, [])).not.toThrow();

    try {
      assertWorkspaceAssetBatchQuota(quota, [{ bytes: new Uint8Array([1, 2, 3]), ext: 'png' }]);
      expect.unreachable('Expected StoreError');
    } catch (err) {
      expect(err).toBeInstanceOf(StoreError);
      expect((err as StoreError).code).toBe('QUOTA_EXCEEDED');
      expect((err as StoreError).message).toBe(
        'Sign in with GitHub or Google to upload images, references, or fonts.',
      );
    }
  });
});
