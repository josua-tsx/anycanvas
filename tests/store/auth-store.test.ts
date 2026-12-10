import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import { SqliteAuthStore } from '../../src/server/auth-store.js';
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
    expect(consumed).toEqual({ codeVerifier: 'verifier-1' });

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

    const listed = authStore.listPersonalAccessTokens(user.id);
    expect(listed).toHaveLength(2);

    // First verify sets last_used_at
    const v1 = authStore.verifyPersonalAccessToken(pat1.token);
    expect(v1?.workspaceId).toBe(workspace.id);
    const firstUsedAt = authStore
      .listPersonalAccessTokens(user.id)
      .find((t) => t.id === pat1.summary.id)?.lastUsedAt;
    expect(firstUsedAt).not.toBeNull();

    // Within 60s: throttled (unchanged)
    nowMs += 30_000;
    authStore.verifyPersonalAccessToken(pat1.token);
    const throttledUsedAt = authStore
      .listPersonalAccessTokens(user.id)
      .find((t) => t.id === pat1.summary.id)?.lastUsedAt;
    expect(throttledUsedAt).toBe(firstUsedAt);

    // After >= 60s: updated
    nowMs += 31_000;
    authStore.verifyPersonalAccessToken(pat1.token);
    const updatedUsedAt = authStore
      .listPersonalAccessTokens(user.id)
      .find((t) => t.id === pat1.summary.id)?.lastUsedAt;
    expect(updatedUsedAt).not.toBe(firstUsedAt);

    // Cannot revoke another user's PAT
    expect(authStore.revokePersonalAccessToken(other.user.id, pat1.summary.id)).toBe(false);
    expect(authStore.revokePersonalAccessToken(user.id, pat1.summary.id)).toBe(true);
    expect(authStore.verifyPersonalAccessToken(pat1.token)).toBeNull();
    expect(authStore.listPersonalAccessTokens(user.id)).toHaveLength(1);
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
});
