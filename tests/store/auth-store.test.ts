import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import {
  isGuestWorkspaceExpired,
  SESSION_TTL_MS,
  SqliteAuthStore,
} from '../../src/server/auth-store.js';
import { LOCAL_WORKSPACE_ID } from '../../src/server/store/canvas-store.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { StoreError } from '../../src/shared/types.js';

let tempDir = '';
let dbPath = '';
let nowMs = Date.parse('2026-12-10T00:00:00.000Z');
let canvasStore: SqliteCanvasStore;
let authStore: SqliteAuthStore;

function createStores(path: string): { canvas: SqliteCanvasStore; auth: SqliteAuthStore } {
  const canvas = new SqliteCanvasStore(path);
  const auth = new SqliteAuthStore(path, { now: () => new Date(nowMs) });
  return { canvas, auth };
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-auth-store-'));
  dbPath = join(tempDir, 'canvas.db');
  nowMs = Date.parse('2026-12-10T00:00:00.000Z');
  const stores = createStores(dbPath);
  canvasStore = stores.canvas;
  authStore = stores.auth;
});

afterEach(() => {
  authStore.close();
  canvasStore.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('SqliteAuthStore & workspace migration', () => {
  it('migrates legacy local DB boards to workspace_id="local" and isolates from cloud workspaces (AC-2)', async () => {
    const legacyPath = join(tempDir, 'legacy.db');
    const rawDb = new DatabaseSync(legacyPath);
    rawDb.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        design_md TEXT NOT NULL,
        linked_design_md_path TEXT,
        tokens_css TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, created_at, updated_at)
      VALUES ('legacy-b1', 'Legacy Local Board', '# Legacy', NULL, '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    rawDb.close();

    const migrated = createStores(legacyPath);
    try {
      const legacyBoard = await migrated.canvas.getBoard('legacy-b1');
      expect(legacyBoard?.workspaceId).toBe(LOCAL_WORKSPACE_ID);

      const cloudAccount = migrated.auth.upsertOAuthUser({
        provider: 'github',
        providerUserId: 'gh-1',
        email: 'alice@example.com',
        emailVerified: true,
        name: 'Alice',
        avatarUrl: null,
      });

      const localBoards = await migrated.canvas.listBoards(LOCAL_WORKSPACE_ID);
      expect(localBoards.map((b) => b.id)).toEqual(['legacy-b1']);

      const cloudBoards = await migrated.canvas.listBoards(cloudAccount.workspace.id);
      expect(cloudBoards).toEqual([]);

      const createdCloudBoard = await migrated.canvas.createBoard({
        name: 'Cloud Board',
        workspaceId: cloudAccount.workspace.id,
      });
      expect(createdCloudBoard.workspaceId).toBe(cloudAccount.workspace.id);

      expect((await migrated.canvas.listBoards(LOCAL_WORKSPACE_ID)).map((b) => b.id)).toEqual([
        'legacy-b1',
      ]);
      expect(
        (await migrated.canvas.listBoards(cloudAccount.workspace.id)).map((b) => b.id),
      ).toEqual([createdCloudBoard.id]);
    } finally {
      migrated.auth.close();
      migrated.canvas.close();
    }

    // Reopen idempotently
    const reopened = createStores(legacyPath);
    try {
      const legacyBoard = await reopened.canvas.getBoard('legacy-b1');
      expect(legacyBoard?.workspaceId).toBe(LOCAL_WORKSPACE_ID);
    } finally {
      reopened.auth.close();
      reopened.canvas.close();
    }
  });

  it('atomically creates user + oauth_account + personal workspace and stays idempotent on returning sign-in (AC-2)', () => {
    const first = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-100',
      email: 'alice@example.com',
      emailVerified: true,
      name: 'Alice',
      avatarUrl: 'https://avatars.example.com/a.png',
    });
    expect(first.createdUser).toBe(true);
    expect(first.linkedExistingUser).toBe(false);
    expect(first.workspace.ownerUserId).toBe(first.user.id);

    const second = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-100',
      email: 'alice@example.com',
      emailVerified: true,
      name: 'Alice Updated',
      avatarUrl: 'https://avatars.example.com/a2.png',
    });
    expect(second.createdUser).toBe(false);
    expect(second.linkedExistingUser).toBe(false);
    expect(second.user.id).toBe(first.user.id);
    expect(second.workspace.id).toBe(first.workspace.id);
    expect(second.user.name).toBe('Alice Updated');
  });

  it('links second provider only on verified non-noreply email match (AC-2)', () => {
    // Verified match links
    const aliceGh = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-alice',
      email: 'alice@example.com',
      emailVerified: true,
      name: 'Alice',
      avatarUrl: null,
    });
    const aliceGoogle = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'google-alice',
      email: 'ALICE@Example.com',
      emailVerified: true,
      name: 'Alice G',
      avatarUrl: null,
    });
    expect(aliceGoogle.createdUser).toBe(false);
    expect(aliceGoogle.linkedExistingUser).toBe(true);
    expect(aliceGoogle.user.id).toBe(aliceGh.user.id);
    expect(aliceGoogle.workspace.id).toBe(aliceGh.workspace.id);

    // Unverified initial account does not merge
    const bobGh = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-bob',
      email: 'bob@example.com',
      emailVerified: false,
      name: 'Bob',
      avatarUrl: null,
    });
    const bobGoogle = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'google-bob',
      email: 'bob@example.com',
      emailVerified: true,
      name: 'Bob G',
      avatarUrl: null,
    });
    expect(bobGoogle.createdUser).toBe(true);
    expect(bobGoogle.user.id).not.toBe(bobGh.user.id);
    expect(bobGoogle.workspace.id).not.toBe(bobGh.workspace.id);

    // Unverified incoming account does not merge
    const carolGh = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-carol',
      email: 'carol@example.com',
      emailVerified: true,
      name: 'Carol',
      avatarUrl: null,
    });
    const carolGoogle = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'google-carol',
      email: 'carol@example.com',
      emailVerified: false,
      name: 'Carol G',
      avatarUrl: null,
    });
    expect(carolGoogle.createdUser).toBe(true);
    expect(carolGoogle.user.id).not.toBe(carolGh.user.id);

    // @users.noreply.github.com never merges
    const noreplyGh = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-noreply',
      email: '12345+dev@users.noreply.github.com',
      emailVerified: true,
      name: 'Dev',
      avatarUrl: null,
    });
    const noreplyGoogle = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'google-noreply',
      email: '12345+dev@users.noreply.github.com',
      emailVerified: true,
      name: 'Dev G',
      avatarUrl: null,
    });
    expect(noreplyGoogle.createdUser).toBe(true);
    expect(noreplyGoogle.user.id).not.toBe(noreplyGh.user.id);
  });

  it('enforces single-use oauth_states with nonce, provider, and expiry checks (AC-1)', () => {
    authStore.createOAuthState({
      state: 'state-1',
      provider: 'github',
      codeVerifier: 'verifier-1',
      nonce: 'nonce-1',
      ttlMs: 10 * 60 * 1000,
    });

    const consumed = authStore.consumeOAuthState({
      state: 'state-1',
      provider: 'github',
      nonce: 'nonce-1',
    });
    expect(consumed).toEqual({ codeVerifier: 'verifier-1', returnTo: null });

    // Replay fails
    expect(
      authStore.consumeOAuthState({
        state: 'state-1',
        provider: 'github',
        nonce: 'nonce-1',
      }),
    ).toBeNull();

    // Wrong nonce consumes & fails
    authStore.createOAuthState({
      state: 'state-2',
      provider: 'google',
      codeVerifier: 'verifier-2',
      nonce: 'nonce-2',
      ttlMs: 10 * 60 * 1000,
    });
    expect(
      authStore.consumeOAuthState({
        state: 'state-2',
        provider: 'google',
        nonce: 'wrong-nonce',
      }),
    ).toBeNull();
    expect(
      authStore.consumeOAuthState({
        state: 'state-2',
        provider: 'google',
        nonce: 'nonce-2',
      }),
    ).toBeNull();

    // Expired state fails and gets pruned on next create
    authStore.createOAuthState({
      state: 'state-expired',
      provider: 'github',
      codeVerifier: 'verifier-exp',
      nonce: 'nonce-exp',
      ttlMs: 1000,
    });
    nowMs += 2000;
    expect(
      authStore.consumeOAuthState({
        state: 'state-expired',
        provider: 'github',
        nonce: 'nonce-exp',
      }),
    ).toBeNull();
  });

  it('manages hashed sliding 30-day sessions and revocation (AC-1)', () => {
    const { user, workspace } = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-sess',
      email: 'sess@example.com',
      emailVerified: true,
      name: 'Sess User',
      avatarUrl: null,
    });

    const created = authStore.createSession({
      userId: user.id,
      workspaceId: workspace.id,
    });
    expect(created.token.length).toBeGreaterThan(20);

    // Ensure plaintext token is not stored in SQLite
    const rawDb = new DatabaseSync(dbPath);
    try {
      const row = rawDb
        .prepare('SELECT token_hash FROM sessions WHERE id = ?')
        .get(created.session.id) as { token_hash: string };
      expect(row.token_hash).not.toBe(created.token);
    } finally {
      rawDb.close();
    }

    // Within 24h: no refresh
    nowMs += 60 * 60 * 1000;
    const verified1 = authStore.verifySession(created.token);
    expect(verified1?.refreshed).toBe(false);
    expect(verified1?.user.id).toBe(user.id);
    expect(verified1?.workspace.id).toBe(workspace.id);

    // After 25h: sliding refresh extends expiresAt
    nowMs += 25 * 60 * 60 * 1000;
    const verified2 = authStore.verifySession(created.token);
    expect(verified2?.refreshed).toBe(true);
    expect(Date.parse(verified2!.session.expiresAt)).toBeGreaterThan(
      Date.parse(created.session.expiresAt),
    );

    // Past 30d without refresh: expires & deletes
    nowMs += 31 * 24 * 60 * 60 * 1000;
    expect(authStore.verifySession(created.token)).toBeNull();

    // Explicit revocation
    const created2 = authStore.createSession({ userId: user.id, workspaceId: workspace.id });
    expect(authStore.getSessionById(created2.session.id)).not.toBeNull();
    authStore.revokeSession(created2.session.id);
    expect(authStore.getSessionById(created2.session.id)).toBeNull();
    expect(authStore.verifySession(created2.token)).toBeNull();
  });

  it('manages hashed PATs, 20-token quota, 60s last_used_at throttle, and revocation', () => {
    const { user, workspace } = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-pat',
      email: 'pat@example.com',
      emailVerified: true,
      name: 'Pat User',
      avatarUrl: null,
    });
    const other = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'g-other',
      email: 'other@example.com',
      emailVerified: true,
      name: 'Other',
      avatarUrl: null,
    });

    const pat1 = authStore.createPersonalAccessToken({
      userId: user.id,
      workspaceId: workspace.id,
      label: 'Antigravity',
      maxTokens: 2,
    });
    expect(pat1.token.startsWith('oc_pat_')).toBe(true);
    expect(pat1.summary.prefix).toBe(pat1.token.slice(0, 14));
    expect(pat1.summary.lastUsedAt).toBeNull();

    authStore.createPersonalAccessToken({
      userId: user.id,
      workspaceId: workspace.id,
      label: 'Cursor',
      maxTokens: 2,
    });

    expect(() =>
      authStore.createPersonalAccessToken({
        userId: user.id,
        workspaceId: workspace.id,
        label: 'Third',
        maxTokens: 2,
      }),
    ).toThrow(StoreError);

    const listed = authStore.listPersonalAccessTokens({
      workspaceId: workspace.id,
      userId: user.id,
    });
    expect(listed).toHaveLength(2);

    // First verify sets last_used_at
    const v1 = authStore.verifyPersonalAccessToken(pat1.token);
    expect(v1?.workspaceId).toBe(workspace.id);
    const firstUsedAt = authStore
      .listPersonalAccessTokens({ workspaceId: workspace.id, userId: user.id })
      .find((t) => t.id === pat1.summary.id)?.lastUsedAt;
    expect(firstUsedAt).not.toBeNull();

    // Within 60s: throttled (unchanged)
    nowMs += 30_000;
    authStore.verifyPersonalAccessToken(pat1.token);
    const throttledUsedAt = authStore
      .listPersonalAccessTokens({ workspaceId: workspace.id, userId: user.id })
      .find((t) => t.id === pat1.summary.id)?.lastUsedAt;
    expect(throttledUsedAt).toBe(firstUsedAt);

    // After >= 60s: updated
    nowMs += 31_000;
    authStore.verifyPersonalAccessToken(pat1.token);
    const updatedUsedAt = authStore
      .listPersonalAccessTokens({ workspaceId: workspace.id, userId: user.id })
      .find((t) => t.id === pat1.summary.id)?.lastUsedAt;
    expect(updatedUsedAt).not.toBe(firstUsedAt);

    // Cannot revoke another user's PAT
    expect(
      authStore.revokePersonalAccessToken({
        workspaceId: workspace.id,
        tokenId: pat1.summary.id,
        userId: other.user.id,
      }),
    ).toBe(false);
    expect(
      authStore.revokePersonalAccessToken({
        workspaceId: workspace.id,
        tokenId: pat1.summary.id,
        userId: user.id,
      }),
    ).toBe(true);
    expect(authStore.verifyPersonalAccessToken(pat1.token)).toBeNull();
    expect(
      authStore.listPersonalAccessTokens({ workspaceId: workspace.id, userId: user.id }),
    ).toHaveLength(1);
  });

  it('tracks workspace_assets deduplicated per workspace', () => {
    const a = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-a',
      email: 'a@example.com',
      emailVerified: true,
      name: 'A',
      avatarUrl: null,
    });
    const b = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-b',
      email: 'b@example.com',
      emailVerified: true,
      name: 'B',
      avatarUrl: null,
    });

    expect(authStore.recordWorkspaceAsset(a.workspace.id, 'img1.png', 1000)).toBe(true);
    expect(authStore.hasWorkspaceAsset(a.workspace.id, 'img1.png')).toBe(true);
    expect(authStore.getWorkspaceAssetBytes(a.workspace.id)).toBe(1000);

    // Dedupe in same workspace
    expect(authStore.recordWorkspaceAsset(a.workspace.id, 'img1.png', 1000)).toBe(false);
    expect(authStore.getWorkspaceAssetBytes(a.workspace.id)).toBe(1000);

    // Same asset key in another workspace counts separately
    expect(authStore.recordWorkspaceAsset(b.workspace.id, 'img1.png', 1000)).toBe(true);
    expect(authStore.getWorkspaceAssetBytes(b.workspace.id)).toBe(1000);
  });

  it('migrates legacy workspaces table idempotently to kind="personal", expires_at=NULL with expiry index', () => {
    const legacyPath = join(tempDir, 'legacy-ws.db');
    const rawDb = new DatabaseSync(legacyPath);
    rawDb.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT,
        email_verified INTEGER NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        avatar_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO users (id, email, email_verified, name, avatar_url, created_at, updated_at)
      VALUES ('u-1', 'u1@example.com', 1, 'Legacy User', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO workspaces (id, owner_user_id, name, created_at, updated_at)
      VALUES ('w-1', 'u-1', 'Legacy Workspace', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    rawDb.close();

    const migrated = createStores(legacyPath);
    migrated.auth.close();
    migrated.canvas.close();

    const checkDb = new DatabaseSync(legacyPath);
    try {
      const wsRow = checkDb
        .prepare('SELECT kind, expires_at FROM workspaces WHERE id = ?')
        .get('w-1') as {
        kind: string;
        expires_at: string | null;
      };
      expect(wsRow).toEqual({ kind: 'personal', expires_at: null });

      const idx = checkDb
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_workspaces_guest_expiry'",
        )
        .get() as { name: string } | undefined;
      expect(idx?.name).toBe('idx_workspaces_guest_expiry');
    } finally {
      checkDb.close();
    }
  });

  it('creates guest workspace with hard 24h non-sliding session TTL (AC-1, AC-4)', () => {
    const created = authStore.createGuestWorkspace();
    expect(created.workspace.kind).toBe('guest');
    expect(created.workspace.expiresAt).toBe(new Date(nowMs + 24 * 60 * 60 * 1000).toISOString());
    expect(created.session.expiresAt).toBe(created.workspace.expiresAt);
    expect(authStore.nowMs()).toBe(nowMs);

    // After 20h, guest session does NOT slide/refresh
    nowMs += 20 * 60 * 60 * 1000;
    const verified20h = authStore.verifySession(created.sessionToken);
    expect(verified20h).not.toBeNull();
    expect(verified20h?.refreshed).toBe(false);
    expect(verified20h?.session.expiresAt).toBe(created.workspace.expiresAt);
    expect(verified20h?.workspace.kind).toBe('guest');

    // At 24h, guest session expires and is deleted
    nowMs += 4 * 60 * 60 * 1000;
    expect(authStore.verifySession(created.sessionToken)).toBeNull();
    expect(authStore.getSessionById(created.session.id)).toBeNull();
  });

  it('enforces 1 lifetime guest PAT (counting revoked), stamps expiresAt, and rejects after 24h (AC-3, AC-4)', () => {
    const guest = authStore.createGuestWorkspace();
    const pat = authStore.createPersonalAccessToken({
      userId: guest.user.id,
      workspaceId: guest.workspace.id,
      label: 'Guest Agent',
      maxTokens: 1,
    });
    expect(pat.summary.expiresAt).toBe(guest.workspace.expiresAt);

    const verified = authStore.verifyPersonalAccessToken(pat.token);
    expect(verified).toEqual({
      tokenId: pat.summary.id,
      userId: guest.user.id,
      workspaceId: guest.workspace.id,
      workspaceKind: 'guest',
      workspacePlan: 'free',
    });

    const usage1 = authStore.getWorkspaceUsage(guest.user.id, guest.workspace.id, {
      maxBoards: 1,
      maxArtboards: 8,
      maxAssetBytes: 0,
      maxTokens: 1,
    });
    expect(usage1).toEqual({
      boards: 0,
      maxBoards: 1,
      maxArtboards: 8,
      assetBytes: 0,
      maxAssetBytes: 0,
      activeTokens: 1,
      maxTokens: 1,
      lifetimeTokensCreated: 1,
    });

    // 2nd mint while active throws QUOTA_EXCEEDED
    expect(() =>
      authStore.createPersonalAccessToken({
        userId: guest.user.id,
        workspaceId: guest.workspace.id,
        label: 'Second',
        maxTokens: 1,
      }),
    ).toThrowError(/Sign in with GitHub or Google/);

    // Revoke 1st token — 2nd mint still throws QUOTA_EXCEEDED
    expect(
      authStore.revokePersonalAccessToken({
        workspaceId: guest.workspace.id,
        tokenId: pat.summary.id,
        userId: guest.user.id,
      }),
    ).toBe(true);
    const usageAfterRevoke = authStore.getWorkspaceUsage(guest.user.id, guest.workspace.id, {
      maxBoards: 1,
      maxArtboards: 8,
      maxAssetBytes: 0,
      maxTokens: 1,
    });
    expect(usageAfterRevoke.activeTokens).toBe(0);
    expect(usageAfterRevoke.lifetimeTokensCreated).toBe(1);

    expect(() =>
      authStore.createPersonalAccessToken({
        userId: guest.user.id,
        workspaceId: guest.workspace.id,
        label: 'After Revoke',
        maxTokens: 1,
      }),
    ).toThrow(StoreError);

    // Separate guest workspace: PAT expires at 24h
    const guest2 = authStore.createGuestWorkspace();
    const pat2 = authStore.createPersonalAccessToken({
      userId: guest2.user.id,
      workspaceId: guest2.workspace.id,
      label: 'Expiring Agent',
      maxTokens: 1,
    });
    nowMs += 24 * 60 * 60 * 1000;
    expect(authStore.verifyPersonalAccessToken(pat2.token)).toBeNull();
  });

  it('upgrades guest workspace and active PAT in-place for new OAuth user and revokes pre-auth guest session (AC-5)', async () => {
    const guest = authStore.createGuestWorkspace();
    const guestBoard = await canvasStore.createBoard({
      name: 'Starter Board',
      workspaceId: guest.workspace.id,
    });
    const pat = authStore.createPersonalAccessToken({
      userId: guest.user.id,
      workspaceId: guest.workspace.id,
      label: 'Connected Agent',
      maxTokens: 1,
    });

    const upgraded = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-new-upgrade',
      email: 'newuser@example.com',
      emailVerified: true,
      name: 'New User',
      avatarUrl: 'https://avatars.example.com/u.png',
      guestSessionToken: guest.sessionToken,
    });

    expect(upgraded.upgradedGuestWorkspace).toBe(true);
    expect(upgraded.createdUser).toBe(true);
    expect(upgraded.replacedGuestSessionId).toBe(guest.session.id);
    expect(upgraded.workspace.id).toBe(guest.workspace.id);
    expect(upgraded.workspace.kind).toBe('personal');
    expect(upgraded.workspace.expiresAt).toBeNull();

    // Old guest session is revoked
    expect(authStore.verifySession(guest.sessionToken)).toBeNull();

    // Board remains in upgraded workspace
    const boards = await canvasStore.listBoards(upgraded.workspace.id);
    expect(boards.map((b) => b.id)).toEqual([guestBoard.id]);

    // Active PAT has expiresAt cleared and still works past 24h
    const listedPats = authStore.listPersonalAccessTokens({
      workspaceId: upgraded.workspace.id,
      userId: upgraded.user.id,
    });
    expect(listedPats[0]?.expiresAt).toBeNull();
    nowMs += 48 * 60 * 60 * 1000;
    expect(authStore.verifyPersonalAccessToken(pat.token)).toEqual({
      tokenId: pat.summary.id,
      userId: upgraded.user.id,
      workspaceId: upgraded.workspace.id,
      workspaceKind: 'personal',
      workspacePlan: 'free',
    });

    // Idempotent second call for same OAuth user
    const repeat = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-new-upgrade',
      email: 'newuser@example.com',
      emailVerified: true,
      name: 'New User',
      avatarUrl: null,
      guestSessionToken: guest.sessionToken,
    });
    expect(repeat.upgradedGuestWorkspace).toBe(false);
    expect(repeat.createdUser).toBe(false);
    expect(repeat.workspace.id).toBe(upgraded.workspace.id);
  });

  it('signs returning user into existing personal workspace without merging guest boards, revoking guest session, and never revoking personal sessions', async () => {
    const returning = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-returning',
      email: 'returning@example.com',
      emailVerified: true,
      name: 'Returning User',
      avatarUrl: null,
    });

    const guest = authStore.createGuestWorkspace();
    const guestBoard = await canvasStore.createBoard({
      name: 'Guest Ephemeral',
      workspaceId: guest.workspace.id,
    });

    // Returning user via existing provider ID
    const signedIn = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-returning',
      email: 'returning@example.com',
      emailVerified: true,
      name: 'Returning User',
      avatarUrl: null,
      guestSessionToken: guest.sessionToken,
    });
    expect(signedIn.upgradedGuestWorkspace).toBe(false);
    expect(signedIn.replacedGuestSessionId).toBe(guest.session.id);
    expect(signedIn.workspace.id).toBe(returning.workspace.id);
    expect(authStore.verifySession(guest.sessionToken)).toBeNull();
    expect(await canvasStore.listBoards(returning.workspace.id)).toEqual([]);
    expect((await canvasStore.listBoards(guest.workspace.id)).map((b) => b.id)).toEqual([
      guestBoard.id,
    ]);

    // Returning user via verified-email link with another guest session
    const guest2 = authStore.createGuestWorkspace();
    const linked = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'google-returning',
      email: 'returning@example.com',
      emailVerified: true,
      name: 'Returning Google',
      avatarUrl: null,
      guestSessionToken: guest2.sessionToken,
    });
    expect(linked.linkedExistingUser).toBe(true);
    expect(linked.upgradedGuestWorkspace).toBe(false);
    expect(linked.replacedGuestSessionId).toBe(guest2.session.id);
    expect(authStore.verifySession(guest2.sessionToken)).toBeNull();

    // Expired guest session falls back cleanly to standard new personal workspace
    const expiredGuest = authStore.createGuestWorkspace();
    nowMs += 25 * 60 * 60 * 1000;
    const freshAfterExpiry = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-after-expiry',
      email: 'fresh@example.com',
      emailVerified: true,
      name: 'Fresh',
      avatarUrl: null,
      guestSessionToken: expiredGuest.sessionToken,
    });
    expect(freshAfterExpiry.createdUser).toBe(true);
    expect(freshAfterExpiry.upgradedGuestWorkspace).toBe(false);
    expect(freshAfterExpiry.workspace.id).not.toBe(expiredGuest.workspace.id);

    // Second-provider linking while holding a PERSONAL session must never revoke the personal session
    const personalSession = authStore.createSession({
      userId: freshAfterExpiry.user.id,
      workspaceId: freshAfterExpiry.workspace.id,
    });
    const linkedPersonal = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'google-after-expiry',
      email: 'fresh@example.com',
      emailVerified: true,
      name: 'Fresh Google',
      avatarUrl: null,
      guestSessionToken: personalSession.token,
    });
    expect(linkedPersonal.linkedExistingUser).toBe(true);
    expect(linkedPersonal.replacedGuestSessionId).toBeNull();
    expect(authStore.verifySession(personalSession.token)).not.toBeNull();
  });

  it('cascades deleteGuestWorkspace and purgeExpiredGuestWorkspaces without touching active or personal workspaces (AC-4)', async () => {
    const personal = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-keep',
      email: 'keep@example.com',
      emailVerified: true,
      name: 'Keep',
      avatarUrl: null,
    });
    const personalBoard = await canvasStore.createBoard({
      name: 'Keep Board',
      workspaceId: personal.workspace.id,
    });

    const expiredGuest = authStore.createGuestWorkspace();
    const expiredBoard = await canvasStore.createBoard({
      name: 'Expired Guest Board',
      workspaceId: expiredGuest.workspace.id,
    });
    await canvasStore.createArtboard({
      boardId: expiredBoard.id,
      title: 'Screen 1',
      html: '<div>hi</div>',
    });
    authStore.recordWorkspaceAsset(expiredGuest.workspace.id, 'asset-1.png', 100);

    // Advance 12h, create active guest
    nowMs += 12 * 60 * 60 * 1000;
    const activeGuest = authStore.createGuestWorkspace();
    const activeBoard = await canvasStore.createBoard({
      name: 'Active Guest Board',
      workspaceId: activeGuest.workspace.id,
    });

    // Advance another 12h: expiredGuest is 24h old (expired), activeGuest is 12h old (still active)
    nowMs += 12 * 60 * 60 * 1000;

    // deleteGuestWorkspace refuses personal workspaces
    expect(authStore.deleteGuestWorkspace(personal.workspace.id)).toBe(false);

    const purged = authStore.purgeExpiredGuestWorkspaces();
    expect(purged.purgedWorkspaceIds).toEqual([expiredGuest.workspace.id]);
    expect(purged.revokedSessionIds).toEqual([expiredGuest.session.id]);

    // Expired guest data is gone
    expect(await canvasStore.getBoard(expiredBoard.id)).toBeNull();
    expect(authStore.getWorkspaceAssetBytes(expiredGuest.workspace.id)).toBe(0);
    expect(authStore.getSessionById(expiredGuest.session.id)).toBeNull();

    // Active guest and personal workspaces are untouched
    expect(await canvasStore.getBoard(activeBoard.id)).not.toBeNull();
    expect(authStore.verifySession(activeGuest.sessionToken)).not.toBeNull();
    expect(await canvasStore.getBoard(personalBoard.id)).not.toBeNull();
  });

  it('persists workspace plan, reconciles returning/linked verified emails, and supports readOnly verifySession (AC-1)', () => {
    // 1. Returning user initially signs in with GitHub noreply email -> free
    const initial = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-plan-1',
      email: '12345+dev@users.noreply.github.com',
      emailVerified: true,
      name: 'Dev',
      avatarUrl: null,
    });
    expect(initial.workspace.plan).toBe('free');
    expect(
      authStore.reconcileWorkspacePlan(initial.workspace.id, new Set(['dev@example.com'])),
    ).toBe('free');

    // 2. Same user signs in again after verifying real email on GitHub -> users.email updates & plan becomes pro
    const returning = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-plan-1',
      email: 'dev@example.com',
      emailVerified: true,
      name: 'Dev',
      avatarUrl: null,
    });
    expect(returning.user.email).toBe('dev@example.com');
    expect(returning.user.emailVerified).toBe(true);
    expect(
      authStore.reconcileWorkspacePlan(returning.workspace.id, new Set(['dev@example.com'])),
    ).toBe('pro');

    // 3. Startup reconciliation across all personal workspaces reflects operator changes
    authStore.reconcileAllWorkspacePlans(new Set());
    const pat = authStore.createPersonalAccessToken({
      userId: returning.user.id,
      workspaceId: returning.workspace.id,
      label: 'Agent',
      maxTokens: 3,
    });
    expect(authStore.verifyPersonalAccessToken(pat.token)?.workspacePlan).toBe('free');

    authStore.reconcileAllWorkspacePlans(new Set(['dev@example.com']));
    expect(authStore.verifyPersonalAccessToken(pat.token)?.workspacePlan).toBe('pro');

    // 4. verifySession({ readOnly: true }) does not refresh or delete sessions
    const sess = authStore.createSession({
      userId: returning.user.id,
      workspaceId: returning.workspace.id,
    });
    nowMs += 25 * 60 * 60 * 1000;
    const ro = authStore.verifySession(sess.token, { readOnly: true });
    expect(ro?.refreshed).toBe(false);
    expect(ro?.workspace.plan).toBe('pro');
  });

  it('updates display name with validation, preserves customized names across OAuth re-login, and migrates legacy users table (AC-3)', () => {
    const initial = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-rename-1',
      email: 'rename@example.com',
      emailVerified: true,
      name: 'Provider Original',
      avatarUrl: 'https://avatars.example.com/1.png',
    });

    // When name_customized = 0, OAuth re-login still syncs provider name.
    const synced = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-rename-1',
      email: 'rename@example.com',
      emailVerified: true,
      name: 'Provider Synced',
      avatarUrl: 'https://avatars.example.com/2.png',
    });
    expect(synced.user.name).toBe('Provider Synced');

    // Validation rejections
    for (const invalid of ['', '   ', 'x'.repeat(29), 'Bad\nName', 'Bad\rName', 'Bad\0Name']) {
      expect(() => authStore.updateUserName(initial.user.id, invalid)).toThrow(StoreError);
      try {
        authStore.updateUserName(initial.user.id, invalid);
      } catch (err) {
        expect((err as StoreError).code).toBe('VALIDATION_ERROR');
      }
    }

    // Unknown user -> NOT_FOUND
    try {
      authStore.updateUserName('missing-user-id', 'Ada');
      expect.unreachable('expected NOT_FOUND');
    } catch (err) {
      expect(err).toBeInstanceOf(StoreError);
      expect((err as StoreError).code).toBe('NOT_FOUND');
    }

    // Boundary lengths: 1 and 28 chars succeed, whitespace is trimmed
    const oneChar = authStore.updateUserName(initial.user.id, ' A ');
    expect(oneChar.name).toBe('A');
    const maxChar = authStore.updateUserName(initial.user.id, `  ${'Z'.repeat(28)}  `);
    expect(maxChar.name).toBe('Z'.repeat(28));

    nowMs += 5_000;
    const updated = authStore.updateUserName(initial.user.id, '  Ada Lovelace  ');
    expect(updated.name).toBe('Ada Lovelace');

    // Re-login with verified linkable email preserves customized name, updates avatarUrl
    const afterVerifiedLogin = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-rename-1',
      email: 'rename@example.com',
      emailVerified: true,
      name: 'GitHub Override',
      avatarUrl: 'https://avatars.example.com/3.png',
    });
    expect(afterVerifiedLogin.user.name).toBe('Ada Lovelace');
    expect(afterVerifiedLogin.user.avatarUrl).toBe('https://avatars.example.com/3.png');

    // Re-login without verified linkable email also preserves customized name
    const afterUnverifiedLogin = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-rename-1',
      email: null,
      emailVerified: false,
      name: 'GitHub Override 2',
      avatarUrl: 'https://avatars.example.com/4.png',
    });
    expect(afterUnverifiedLogin.user.name).toBe('Ada Lovelace');
    expect(afterUnverifiedLogin.user.avatarUrl).toBe('https://avatars.example.com/4.png');

    // Idempotent migration on legacy users table without name_customized
    const legacyDbPath = join(tempDir, 'legacy-users.db');
    const legacyStore = new SqliteAuthStore(legacyDbPath);
    const db = legacyStore.getDatabase();
    db.exec('ALTER TABLE users DROP COLUMN name_customized;');
    legacyStore.close();

    const migratedStore = new SqliteAuthStore(legacyDbPath);
    const cols = migratedStore.getDatabase().prepare('PRAGMA table_info(users)').all() as Array<{
      name: string;
      dflt_value: string | null;
    }>;
    const col = cols.find((c) => c.name === 'name_customized');
    expect(col).toBeDefined();
    expect(col?.dflt_value).toBe('0');
    migratedStore.close();
  });

  it('creates non-expiring open guest workspace (ttlHours: null) with 30d sliding session and idle expiry (AC-2)', () => {
    expect(isGuestWorkspaceExpired(null, nowMs)).toBe(false);
    expect(isGuestWorkspaceExpired(new Date(nowMs + 1000).toISOString(), nowMs)).toBe(false);
    expect(isGuestWorkspaceExpired(new Date(nowMs).toISOString(), nowMs)).toBe(true);
    expect(isGuestWorkspaceExpired(new Date(nowMs - 1000).toISOString(), nowMs)).toBe(true);

    const openGuest = authStore.createGuestWorkspace({ ttlHours: null });
    expect(openGuest.workspace.kind).toBe('guest');
    expect(openGuest.workspace.expiresAt).toBeNull();
    expect(openGuest.session.expiresAt).toBe(new Date(nowMs + SESSION_TTL_MS).toISOString());

    // Within 24h: valid, no sliding refresh yet
    nowMs += 20 * 60 * 60 * 1000;
    const verified20h = authStore.verifySession(openGuest.sessionToken);
    expect(verified20h).not.toBeNull();
    expect(verified20h?.refreshed).toBe(false);
    expect(verified20h?.workspace.expiresAt).toBeNull();
    expect(verified20h?.session.expiresAt).toBe(openGuest.session.expiresAt);

    // Past 24h: remains valid and slides the 30-day session forward
    nowMs += 5 * 60 * 60 * 1000;
    const verified25h = authStore.verifySession(openGuest.sessionToken);
    expect(verified25h).not.toBeNull();
    expect(verified25h?.refreshed).toBe(true);
    expect(verified25h?.workspace.kind).toBe('guest');
    expect(verified25h?.workspace.expiresAt).toBeNull();
    expect(verified25h?.session.expiresAt).toBe(new Date(nowMs + SESSION_TTL_MS).toISOString());
    expect(Date.parse(verified25h!.session.expiresAt)).toBeGreaterThan(
      Date.parse(openGuest.session.expiresAt),
    );

    // Idle past 30d: session rejects and is deleted
    nowMs += 31 * 24 * 60 * 60 * 1000;
    expect(authStore.verifySession(openGuest.sessionToken)).toBeNull();
    expect(authStore.getSessionById(openGuest.session.id)).toBeNull();
  });

  it('supports active PAT counting with revoke/re-mint and non-expiring guest PATs past 24h (AC-2)', () => {
    const openGuest = authStore.createGuestWorkspace({ ttlHours: null });

    const pat1 = authStore.createPersonalAccessToken({
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      label: 'Agent 1',
      maxTokens: 3,
      countMode: 'active',
    });
    const pat2 = authStore.createPersonalAccessToken({
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      label: 'Agent 2',
      maxTokens: 3,
      countMode: 'active',
    });
    const pat3 = authStore.createPersonalAccessToken({
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      label: 'Agent 3',
      maxTokens: 3,
      countMode: 'active',
    });

    expect(pat1.summary.expiresAt).toBeNull();
    expect(pat2.summary.expiresAt).toBeNull();
    expect(pat3.summary.expiresAt).toBeNull();

    // 4th active PAT rejected with QUOTA_EXCEEDED (active-token message, not 1-lifetime copy)
    try {
      authStore.createPersonalAccessToken({
        userId: openGuest.user.id,
        workspaceId: openGuest.workspace.id,
        label: 'Agent 4',
        maxTokens: 3,
        countMode: 'active',
      });
      expect.unreachable('expected QUOTA_EXCEEDED');
    } catch (err) {
      expect(err).toBeInstanceOf(StoreError);
      expect((err as StoreError).code).toBe('QUOTA_EXCEEDED');
      expect((err as StoreError).message).toContain('3 active tokens');
    }

    // Revoking 1 frees a slot for re-minting
    expect(
      authStore.revokePersonalAccessToken({
        workspaceId: openGuest.workspace.id,
        tokenId: pat2.summary.id,
        userId: openGuest.user.id,
      }),
    ).toBe(true);
    expect(authStore.verifyPersonalAccessToken(pat2.token)).toBeNull();

    const pat4 = authStore.createPersonalAccessToken({
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      label: 'Agent 4 Replacement',
      maxTokens: 3,
      countMode: 'active',
    });
    expect(pat4.summary.expiresAt).toBeNull();

    const usage = authStore.getWorkspaceUsage(openGuest.user.id, openGuest.workspace.id, {
      maxBoards: 20,
      maxArtboards: 40,
      maxAssetBytes: 52_428_800,
      maxTokens: 3,
    });
    expect(usage.activeTokens).toBe(3);
    expect(usage.lifetimeTokensCreated).toBe(4);

    // Non-expiring guest PATs remain valid past 24h
    nowMs += 48 * 60 * 60 * 1000;
    expect(authStore.verifyPersonalAccessToken(pat1.token)).toEqual({
      tokenId: pat1.summary.id,
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      workspaceKind: 'guest',
      workspacePlan: 'free',
    });
    expect(authStore.verifyPersonalAccessToken(pat4.token)).toEqual({
      tokenId: pat4.summary.id,
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      workspaceKind: 'guest',
      workspacePlan: 'free',
    });
  });

  it('upgrades active non-expiring guest workspace in-place for new OAuth user and keeps returning users separate (AC-4)', async () => {
    const openGuest = authStore.createGuestWorkspace({ ttlHours: null });
    const board1 = await canvasStore.createBoard({
      name: 'Open Board 1',
      workspaceId: openGuest.workspace.id,
    });
    const board2 = await canvasStore.createBoard({
      name: 'Open Board 2',
      workspaceId: openGuest.workspace.id,
    });
    authStore.recordWorkspaceAsset(openGuest.workspace.id, 'open-asset.png', 2048);
    const pat1 = authStore.createPersonalAccessToken({
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      label: 'Open Agent 1',
      maxTokens: 3,
      countMode: 'active',
    });
    const pat2 = authStore.createPersonalAccessToken({
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      label: 'Open Agent 2',
      maxTokens: 3,
      countMode: 'active',
    });

    // Advance past 24h before upgrading (open guest is still active)
    nowMs += 48 * 60 * 60 * 1000;
    const upgraded = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-open-upgrader',
      email: 'open-upgrader@example.com',
      emailVerified: true,
      name: 'Open Upgrader',
      avatarUrl: 'https://avatars.example.com/open.png',
      guestSessionToken: openGuest.sessionToken,
    });

    expect(upgraded.upgradedGuestWorkspace).toBe(true);
    expect(upgraded.createdUser).toBe(true);
    expect(upgraded.replacedGuestSessionId).toBe(openGuest.session.id);
    expect(upgraded.workspace.id).toBe(openGuest.workspace.id);
    expect(upgraded.workspace.kind).toBe('personal');
    expect(upgraded.workspace.expiresAt).toBeNull();
    expect(authStore.verifySession(openGuest.sessionToken)).toBeNull();

    const upgradedBoards = await canvasStore.listBoards(upgraded.workspace.id);
    expect(upgradedBoards.map((b) => b.id).sort()).toEqual([board1.id, board2.id].sort());
    expect(authStore.getWorkspaceAssetBytes(upgraded.workspace.id)).toBe(2048);
    expect(authStore.verifyPersonalAccessToken(pat1.token)?.workspaceKind).toBe('personal');
    expect(authStore.verifyPersonalAccessToken(pat2.token)?.workspaceKind).toBe('personal');

    // Returning user with another active open-guest session does NOT merge guest boards
    const openGuest2 = authStore.createGuestWorkspace({ ttlHours: null });
    const guest2Board = await canvasStore.createBoard({
      name: 'Separate Guest Board',
      workspaceId: openGuest2.workspace.id,
    });

    const returning = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-open-upgrader',
      email: 'open-upgrader@example.com',
      emailVerified: true,
      name: 'Open Upgrader',
      avatarUrl: null,
      guestSessionToken: openGuest2.sessionToken,
    });
    expect(returning.upgradedGuestWorkspace).toBe(false);
    expect(returning.replacedGuestSessionId).toBe(openGuest2.session.id);
    expect(returning.workspace.id).toBe(upgraded.workspace.id);
    expect(authStore.verifySession(openGuest2.sessionToken)).toBeNull();
    expect((await canvasStore.listBoards(upgraded.workspace.id)).map((b) => b.id).sort()).toEqual(
      [board1.id, board2.id].sort(),
    );
    expect((await canvasStore.listBoards(openGuest2.workspace.id)).map((b) => b.id)).toEqual([
      guest2Board.id,
    ]);

    // Idle-expired (past 30d) open-guest session does NOT upgrade in-place
    const idleOpenGuest = authStore.createGuestWorkspace({ ttlHours: null });
    nowMs += 31 * 24 * 60 * 60 * 1000;
    const brandNewAfterIdle = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-after-idle-open',
      email: 'after-idle@example.com',
      emailVerified: true,
      name: 'After Idle',
      avatarUrl: null,
      guestSessionToken: idleOpenGuest.sessionToken,
    });
    expect(brandNewAfterIdle.createdUser).toBe(true);
    expect(brandNewAfterIdle.upgradedGuestWorkspace).toBe(false);
    expect(brandNewAfterIdle.workspace.id).not.toBe(idleOpenGuest.workspace.id);
  });

  it('never purges expires_at = NULL guest workspaces while still purging expired 24h guest workspaces (AC-2)', async () => {
    const openGuest = authStore.createGuestWorkspace({ ttlHours: null });
    const openBoard = await canvasStore.createBoard({
      name: 'Open Guest Board',
      workspaceId: openGuest.workspace.id,
    });
    authStore.recordWorkspaceAsset(openGuest.workspace.id, 'open-keep.png', 512);
    const openPat = authStore.createPersonalAccessToken({
      userId: openGuest.user.id,
      workspaceId: openGuest.workspace.id,
      label: 'Open Keep PAT',
      maxTokens: 3,
      countMode: 'active',
    });

    const standardGuest = authStore.createGuestWorkspace({ ttlHours: 24 });
    const standardBoard = await canvasStore.createBoard({
      name: 'Standard Guest Board',
      workspaceId: standardGuest.workspace.id,
    });

    // Advance 25h: standard guest expired, open guest stays alive
    nowMs += 25 * 60 * 60 * 1000;
    const sweep1 = authStore.purgeExpiredGuestWorkspaces();
    expect(sweep1.purgedWorkspaceIds).toEqual([standardGuest.workspace.id]);
    expect(sweep1.revokedSessionIds).toEqual([standardGuest.session.id]);
    expect(await canvasStore.getBoard(standardBoard.id)).toBeNull();

    // Open guest workspace, board, asset, session, and PAT remain intact
    expect(await canvasStore.getBoard(openBoard.id)).not.toBeNull();
    expect(authStore.getWorkspaceAssetBytes(openGuest.workspace.id)).toBe(512);
    expect(authStore.verifySession(openGuest.sessionToken)).not.toBeNull();
    expect(authStore.verifyPersonalAccessToken(openPat.token)).not.toBeNull();

    // Even after 40d idle, sweeper still never deletes expires_at = NULL guest rows
    nowMs += 40 * 24 * 60 * 60 * 1000;
    const sweep2 = authStore.purgeExpiredGuestWorkspaces();
    expect(sweep2.purgedWorkspaceIds).toEqual([]);
    expect(await canvasStore.getBoard(openBoard.id)).not.toBeNull();
    expect(authStore.getWorkspaceAssetBytes(openGuest.workspace.id)).toBe(512);
  });

  it('respects maxTokens override in lifetime mode and interpolates the limit in the error message', () => {
    const guest = authStore.createGuestWorkspace({ ttlHours: 24 });
    for (let i = 1; i <= 3; i += 1) {
      authStore.createPersonalAccessToken({
        userId: guest.user.id,
        workspaceId: guest.workspace.id,
        label: `Lifetime ${i}`,
        maxTokens: 3,
        countMode: 'lifetime',
      });
    }
    expect(() =>
      authStore.createPersonalAccessToken({
        userId: guest.user.id,
        workspaceId: guest.workspace.id,
        label: 'Lifetime 4',
        maxTokens: 3,
        countMode: 'lifetime',
      }),
    ).toThrow(/Guest workspaces include 3 lifetime MCP tokens\./);
  });
});

describe('Plan reconciliation: permanent admin_grant, legacy timed expiry, and env allowlist', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  function setUserPlanState(
    userId: string,
    expiresAt: string | null,
    source: 'manual_payment' | 'admin_grant' | null,
  ) {
    authStore
      .getDatabase()
      .prepare('UPDATE users SET pro_expires_at = ?, pro_source = ? WHERE id = ?')
      .run(expiresAt, source, userId);
  }

  function getWorkspacePlan(workspaceId: string): string {
    const row = authStore
      .getDatabase()
      .prepare('SELECT plan FROM workspaces WHERE id = ?')
      .get(workspaceId) as { plan: string } | undefined;
    return row?.plan ?? 'missing';
  }

  function createVerifiedUser(opts: { providerUserId: string; email: string; name: string }) {
    const upserted = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: opts.providerUserId,
      email: opts.email,
      emailVerified: true,
      name: opts.name,
      avatarUrl: null,
    });
    const session = authStore.createSession({
      userId: upserted.user.id,
      workspaceId: upserted.workspace.id,
    });
    return { ...upserted, session };
  }

  it('migrates legacy users table by adding pro_expires_at and pro_source columns', () => {
    const legacyPath = join(tempDir, 'legacy-plan.db');
    const raw = new DatabaseSync(legacyPath);
    raw.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT,
        email_verified INTEGER NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        name_customized INTEGER NOT NULL DEFAULT 0,
        avatar_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    raw.close();

    const migrated = new SqliteAuthStore(legacyPath);
    const cols = migrated.getDatabase().prepare('PRAGMA table_info(users)').all() as Array<{
      name: string;
    }>;
    expect(cols.some((c) => c.name === 'pro_expires_at')).toBe(true);
    expect(cols.some((c) => c.name === 'pro_source')).toBe(true);
    migrated.close();
  });

  it('persists permanent admin_grant (pro_expires_at = NULL) across restarts, re-logins, and far-future checks', () => {
    const alice = createVerifiedUser({
      providerUserId: 'gh-perm-alice',
      email: 'perm-alice@example.com',
      name: 'Perm Alice',
    });
    const emptyProEmails = new Set<string>();
    setUserPlanState(alice.user.id, null, 'admin_grant');

    // Simulate server restart reconciliation
    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(alice.workspace.id)).toBe('pro');

    // Simulate re-login reconciliation
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, emptyProEmails);
    expect(getWorkspacePlan(alice.workspace.id)).toBe('pro');

    const pat = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
      label: 'Agent',
      maxTokens: 20,
    });

    // Advance 5 years -> permanent admin_grant stays pro across restart & fresh login
    nowMs += 5 * 365 * DAY_MS;
    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(alice.workspace.id)).toBe('pro');
    const freshSession = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    expect(
      authStore.verifySession(freshSession.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('pro');
    expect(
      authStore.verifyPersonalAccessToken(pat.token, { proEmails: emptyProEmails })?.workspacePlan,
    ).toBe('pro');

    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: freshSession.session.id,
      name: 'Permanent Team',
      maxTeams: 5,
      proEmails: emptyProEmails,
    });
    expect(team.workspace.plan).toBe('pro');

    // Revoking admin_grant reverts to free on reconcile
    setUserPlanState(alice.user.id, null, null);
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, emptyProEmails);
    expect(getWorkspacePlan(alice.workspace.id)).toBe('free');
    expect(getWorkspacePlan(team.workspace.id)).toBe('free');
  });

  it('preserves active legacy timed pro_expires_at until expiry, then reverts to free', () => {
    const bob = createVerifiedUser({
      providerUserId: 'gh-legacy-bob',
      email: 'legacy-bob@example.com',
      name: 'Legacy Bob',
    });
    const expiresAt = new Date(nowMs + 30 * DAY_MS).toISOString();
    setUserPlanState(bob.user.id, expiresAt, 'manual_payment');
    const emptyProEmails = new Set<string>();

    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(bob.workspace.id)).toBe('pro');

    nowMs += 29 * DAY_MS;
    expect(
      authStore.verifySession(bob.session.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('pro');

    nowMs += 1 * DAY_MS;
    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(bob.workspace.id)).toBe('free');
    expect(
      authStore.verifySession(bob.session.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('free');
  });

  it('preserves env-allowlisted OPEN_CANVAS_PRO_EMAILS even when pro_expires_at is in the past', () => {
    const founder = createVerifiedUser({
      providerUserId: 'gh-founder-plan',
      email: 'founder@example.com',
      name: 'Founder',
    });
    setUserPlanState(founder.user.id, new Date(nowMs - 5 * DAY_MS).toISOString(), 'manual_payment');

    const proEmails = new Set(['founder@example.com']);
    authStore.reconcileAllWorkspacePlans(proEmails);
    expect(getWorkspacePlan(founder.workspace.id)).toBe('pro');
    expect(authStore.verifySession(founder.session.token, { proEmails })?.workspace.plan).toBe(
      'pro',
    );
  });

  it('resolves team member session and PAT strictly against workspace.owner_user_id and respects readOnly', () => {
    const owner = createVerifiedUser({
      providerUserId: 'gh-team-owner-plan',
      email: 'owner-plan@example.com',
      name: 'Owner',
    });
    const member = createVerifiedUser({
      providerUserId: 'gh-team-member-plan',
      email: 'member-plan@example.com',
      name: 'Member',
    });
    const emptyProEmails = new Set<string>();
    setUserPlanState(owner.user.id, new Date(nowMs + 10 * DAY_MS).toISOString(), 'manual_payment');
    authStore.reconcileOwnerWorkspacePlans(owner.user.id, emptyProEmails);

    const team = authStore.createTeamWorkspace({
      userId: owner.user.id,
      sessionId: owner.session.session.id,
      name: 'Design Team',
      maxTeams: 5,
      proEmails: emptyProEmails,
    });
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: member.user.id,
      role: 'editor',
    });
    const memberSession = authStore.createSession({
      userId: member.user.id,
      workspaceId: team.workspace.id,
    });
    const memberPat = authStore.createPersonalAccessToken({
      userId: member.user.id,
      workspaceId: team.workspace.id,
      label: 'Member Agent',
      maxTokens: 20,
    });

    expect(
      authStore.verifySession(memberSession.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('pro');
    expect(
      authStore.verifyPersonalAccessToken(memberPat.token, { proEmails: emptyProEmails })
        ?.workspacePlan,
    ).toBe('pro');

    // Member has permanent grant while owner expires -> team MUST revert to free
    setUserPlanState(member.user.id, null, 'admin_grant');
    nowMs += 11 * DAY_MS;

    const roSession = authStore.verifySession(memberSession.token, {
      readOnly: true,
      proEmails: emptyProEmails,
    });
    expect(roSession?.workspace.plan).toBe('free');
    expect(getWorkspacePlan(team.workspace.id)).toBe('pro');

    const rwPat = authStore.verifyPersonalAccessToken(memberPat.token, {
      proEmails: emptyProEmails,
    });
    expect(rwPat?.workspacePlan).toBe('free');
    expect(getWorkspacePlan(team.workspace.id)).toBe('free');
  });

  it('reconciles personal workspace before createTeamWorkspace and rejects expired legacy Pro', () => {
    const alice = createVerifiedUser({
      providerUserId: 'gh-alice-team-plan',
      email: 'alice-team-plan@example.com',
      name: 'Alice',
    });
    const emptyProEmails = new Set<string>();
    setUserPlanState(alice.user.id, new Date(nowMs + 30 * DAY_MS).toISOString(), 'manual_payment');
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, emptyProEmails);
    expect(getWorkspacePlan(alice.workspace.id)).toBe('pro');

    nowMs += 31 * DAY_MS;
    expect(() =>
      authStore.createTeamWorkspace({
        userId: alice.user.id,
        sessionId: alice.session.session.id,
        name: 'Expired Team',
        maxTeams: 5,
        proEmails: emptyProEmails,
      }),
    ).toThrowError(StoreError);
    expect(getWorkspacePlan(alice.workspace.id)).toBe('free');
  });
});
