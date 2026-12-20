import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { StoreError } from '../../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const DAY_MS = 24 * 60 * 60 * 1000;

function createUser(
  authStore: SqliteAuthStore,
  opts: { providerUserId: string; email: string; name: string },
) {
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

function setUserProExpiry(
  authStore: SqliteAuthStore,
  userId: string,
  expiresAt: string | null,
  source: 'manual_payment' | 'admin_grant' | null = 'manual_payment',
) {
  authStore
    .getDatabase()
    .prepare('UPDATE users SET pro_expires_at = ?, pro_source = ? WHERE id = ?')
    .run(expiresAt, source, userId);
}

function getWorkspacePlan(authStore: SqliteAuthStore, workspaceId: string): string {
  const row = authStore
    .getDatabase()
    .prepare('SELECT plan FROM workspaces WHERE id = ?')
    .get(workspaceId) as { plan: string } | undefined;
  return row?.plan ?? 'missing';
}

describe('AC-8: DB-backed Pro expiry, reconciliation, team ownership, and readOnly checks', () => {
  let tempDir: string;
  let nowMs: number;
  let authStore: SqliteAuthStore;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-pro-expiry-'));
    nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    authStore = new SqliteAuthStore(join(tempDir, 'canvas.db'), { now: () => new Date(nowMs) });
  });

  afterEach(() => {
    authStore.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('migrates legacy users table by adding pro_expires_at and pro_source columns', () => {
    const legacyPath = join(tempDir, 'legacy.db');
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

  it('preserves active DB-backed Pro across restart and re-login even when proEmails is empty, then reverts at expiry', () => {
    const alice = createUser(authStore, {
      providerUserId: 'gh-alice',
      email: 'alice@example.com',
      name: 'Alice',
    });
    const expiresAt = new Date(nowMs + 30 * DAY_MS).toISOString();
    setUserProExpiry(authStore, alice.user.id, expiresAt, 'manual_payment');

    // Empty OPEN_CANVAS_PRO_EMAILS
    const emptyProEmails = new Set<string>();

    // Simulate server restart reconciliation
    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('pro');

    // Simulate re-login reconciliation
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('pro');

    // Verify session and PAT stay pro at day 29
    const pat = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
      label: 'Agent',
      maxTokens: 20,
    });
    nowMs += 29 * DAY_MS;
    expect(
      authStore.verifySession(alice.session.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('pro');
    expect(
      authStore.verifyPersonalAccessToken(pat.token, { proEmails: emptyProEmails })?.workspacePlan,
    ).toBe('pro');

    // Advance exactly to expiry (day 30) -> reverts to free on read-write reconcile
    nowMs += 1 * DAY_MS;
    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('free');
    expect(
      authStore.verifySession(alice.session.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('free');
    expect(
      authStore.verifyPersonalAccessToken(pat.token, { proEmails: emptyProEmails })?.workspacePlan,
    ).toBe('free');
  });

  it('preserves env-allowlisted OPEN_CANVAS_PRO_EMAILS users even when pro_expires_at is in the past', () => {
    const founder = createUser(authStore, {
      providerUserId: 'gh-founder',
      email: 'founder@example.com',
      name: 'Founder',
    });
    const pastExpiry = new Date(nowMs - 5 * DAY_MS).toISOString();
    setUserProExpiry(authStore, founder.user.id, pastExpiry, 'manual_payment');

    const proEmails = new Set(['founder@example.com']);
    authStore.reconcileAllWorkspacePlans(proEmails);
    expect(getWorkspacePlan(authStore, founder.workspace.id)).toBe('pro');

    authStore.reconcileOwnerWorkspacePlans(founder.user.id, proEmails);
    expect(getWorkspacePlan(authStore, founder.workspace.id)).toBe('pro');

    expect(authStore.verifySession(founder.session.token, { proEmails })?.workspace.plan).toBe(
      'pro',
    );
  });

  it('resolves team member session and PAT expiry strictly against workspace.owner_user_id', () => {
    const owner = createUser(authStore, {
      providerUserId: 'gh-owner',
      email: 'owner@example.com',
      name: 'Owner',
    });
    const member = createUser(authStore, {
      providerUserId: 'gh-member',
      email: 'member@example.com',
      name: 'Member',
    });

    const emptyProEmails = new Set<string>();
    const ownerExpiry = new Date(nowMs + 10 * DAY_MS).toISOString();
    setUserProExpiry(authStore, owner.user.id, ownerExpiry, 'manual_payment');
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

    // Member is NOT Pro personally, yet team stays Pro while owner is active
    expect(
      authStore.verifySession(memberSession.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('pro');
    expect(
      authStore.verifyPersonalAccessToken(memberPat.token, { proEmails: emptyProEmails })
        ?.workspacePlan,
    ).toBe('pro');

    // Now give MEMBER a long Pro expiry while OWNER expires -> team MUST revert to free!
    setUserProExpiry(
      authStore,
      member.user.id,
      new Date(nowMs + 90 * DAY_MS).toISOString(),
      'manual_payment',
    );
    nowMs += 11 * DAY_MS;

    // readOnly check returns effective 'free' WITHOUT mutating DB row
    const roSession = authStore.verifySession(memberSession.token, {
      readOnly: true,
      proEmails: emptyProEmails,
    });
    expect(roSession?.workspace.plan).toBe('free');
    expect(getWorkspacePlan(authStore, team.workspace.id)).toBe('pro');

    const roPat = authStore.verifyPersonalAccessToken(memberPat.token, {
      readOnly: true,
      proEmails: emptyProEmails,
    });
    expect(roPat?.workspacePlan).toBe('free');
    expect(getWorkspacePlan(authStore, team.workspace.id)).toBe('pro');

    // Non-readOnly check persists downgrade to SQLite
    const rwPat = authStore.verifyPersonalAccessToken(memberPat.token, {
      proEmails: emptyProEmails,
    });
    expect(rwPat?.workspacePlan).toBe('free');
    expect(getWorkspacePlan(authStore, team.workspace.id)).toBe('free');
  });

  it('reconciles personal workspace before createTeamWorkspace and rejects expired Pro', () => {
    const alice = createUser(authStore, {
      providerUserId: 'gh-alice-team',
      email: 'alice-team@example.com',
      name: 'Alice',
    });
    const emptyProEmails = new Set<string>();
    setUserProExpiry(
      authStore,
      alice.user.id,
      new Date(nowMs + 30 * DAY_MS).toISOString(),
      'manual_payment',
    );
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('pro');

    // Advance past expiry WITHOUT calling verifySession/reconcile first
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
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('free');
  });
});
