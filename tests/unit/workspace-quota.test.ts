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
      maxArtboards: 250,
      maxAssetBytes: 5_368_709_120,
      maxPats: 20,
      writesPerMin: 240,
    });

    expect(resolveWorkspaceLimits(cloudConfig, 'team', 'free')).toEqual({
      maxBoards: 5,
      maxArtboards: 30,
      maxAssetBytes: 157_286_400,
      maxPats: 3,
      writesPerMin: 120,
    });

    expect(resolveWorkspaceLimits(cloudConfig, 'team', 'pro')).toEqual({
      maxBoards: 100,
      maxArtboards: 250,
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

  it('resolves open guest mode defaults, signed-in Free Math.max parity across all 5 dimensions, and keeps Pro untouched', () => {
    const cloudBase = {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    };

    const openConfig = parseRuntimeConfig({
      ...cloudBase,
      OPEN_CANVAS_GUEST_MODE: 'open',
    });

    expect(resolveWorkspaceLimits(openConfig, 'guest')).toEqual({
      maxBoards: 20,
      maxArtboards: 100,
      maxAssetBytes: 52_428_800,
      maxPats: 3,
      writesPerMin: 240,
    });

    expect(resolveWorkspaceLimits(openConfig, 'personal', 'free')).toEqual({
      maxBoards: 20,
      maxArtboards: 100,
      maxAssetBytes: 157_286_400,
      maxPats: 3,
      writesPerMin: 240,
    });

    expect(resolveWorkspaceLimits(openConfig, 'team', 'free')).toEqual({
      maxBoards: 20,
      maxArtboards: 100,
      maxAssetBytes: 157_286_400,
      maxPats: 3,
      writesPerMin: 240,
    });

    expect(resolveWorkspaceLimits(openConfig, 'personal', 'pro')).toEqual({
      maxBoards: 100,
      maxArtboards: 250,
      maxAssetBytes: 5_368_709_120,
      maxPats: 20,
      writesPerMin: 240,
    });

    expect(resolveWorkspaceLimits(openConfig, 'team', 'pro')).toEqual({
      maxBoards: 100,
      maxArtboards: 250,
      maxAssetBytes: 5_368_709_120,
      maxPats: 20,
      writesPerMin: 240,
    });

    // Explicit guest overrides above Free defaults lift signed-in Free across all 5 dimensions, leaving Pro untouched
    const openHighGuest = parseRuntimeConfig({
      ...cloudBase,
      OPEN_CANVAS_GUEST_MODE: 'open',
      OPEN_CANVAS_GUEST_MAX_BOARDS: '25',
      OPEN_CANVAS_GUEST_MAX_ARTBOARDS: '120',
      OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: '209715200', // 200 MiB > 150 MiB Free
      OPEN_CANVAS_GUEST_MAX_PATS: '6',
      OPEN_CANVAS_GUEST_WRITES_PER_MIN: '300',
    });

    expect(resolveWorkspaceLimits(openHighGuest, 'guest')).toEqual({
      maxBoards: 25,
      maxArtboards: 120,
      maxAssetBytes: 209_715_200,
      maxPats: 6,
      writesPerMin: 300,
    });
    expect(resolveWorkspaceLimits(openHighGuest, 'personal', 'free')).toEqual({
      maxBoards: 25,
      maxArtboards: 120,
      maxAssetBytes: 209_715_200,
      maxPats: 6,
      writesPerMin: 300,
    });
    expect(resolveWorkspaceLimits(openHighGuest, 'team', 'free')).toEqual({
      maxBoards: 25,
      maxArtboards: 120,
      maxAssetBytes: 209_715_200,
      maxPats: 6,
      writesPerMin: 300,
    });
    expect(resolveWorkspaceLimits(openHighGuest, 'personal', 'pro')).toEqual({
      maxBoards: 100,
      maxArtboards: 250,
      maxAssetBytes: 5_368_709_120,
      maxPats: 20,
      writesPerMin: 240,
    });
    expect(resolveWorkspaceLimits(openHighGuest, 'team', 'pro')).toEqual({
      maxBoards: 100,
      maxArtboards: 250,
      maxAssetBytes: 5_368_709_120,
      maxPats: 20,
      writesPerMin: 240,
    });

    // Explicit guest overrides below Free defaults do not lower Free quotas
    const openLowGuest = parseRuntimeConfig({
      ...cloudBase,
      OPEN_CANVAS_GUEST_MODE: 'open',
      OPEN_CANVAS_GUEST_MAX_BOARDS: '2',
      OPEN_CANVAS_GUEST_MAX_ARTBOARDS: '10',
      OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: '0',
      OPEN_CANVAS_GUEST_MAX_PATS: '1',
      OPEN_CANVAS_GUEST_WRITES_PER_MIN: '30',
    });
    expect(resolveWorkspaceLimits(openLowGuest, 'guest')).toEqual({
      maxBoards: 2,
      maxArtboards: 10,
      maxAssetBytes: 0,
      maxPats: 1,
      writesPerMin: 30,
    });
    expect(resolveWorkspaceLimits(openLowGuest, 'personal', 'free')).toEqual({
      maxBoards: 5,
      maxArtboards: 30,
      maxAssetBytes: 157_286_400,
      maxPats: 3,
      writesPerMin: 120,
    });

    const fakeAuthStore = {} as SqliteAuthStore;
    expect(
      createWorkspaceAssetQuotaContext(openConfig, fakeAuthStore, 'ws-guest', 'guest'),
    ).toEqual({
      workspaceId: 'ws-guest',
      maxAssetBytes: 52_428_800,
      authStore: fakeAuthStore,
    });
    expect(
      createWorkspaceAssetQuotaContext(openLowGuest, fakeAuthStore, 'ws-guest', 'guest'),
    ).toEqual({
      workspaceId: 'ws-guest',
      maxAssetBytes: 0,
      authStore: fakeAuthStore,
    });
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
