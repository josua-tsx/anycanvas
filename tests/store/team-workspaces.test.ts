import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reconcileWorkspaceAssets } from '../../src/server/asset-gc.js';
import type { AssetStore } from '../../src/server/asset-store.js';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { resolveWorkspaceLimits } from '../../src/server/workspace-quota.js';
import { StoreError } from '../../src/shared/types.js';

let tempDir = '';
let dbPath = '';
let nowMs = Date.parse('2026-12-11T00:00:00.000Z');
let canvasStore: SqliteCanvasStore;
let authStore: SqliteAuthStore;

function openStores(path: string): { canvas: SqliteCanvasStore; auth: SqliteAuthStore } {
  return {
    canvas: new SqliteCanvasStore(path),
    auth: new SqliteAuthStore(path, { now: () => new Date(nowMs) }),
  };
}

function expectCode(fn: () => unknown, code: StoreError['code']): void {
  try {
    fn();
    expect.unreachable(`expected ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(StoreError);
    expect((err as StoreError).code).toBe(code);
  }
}

function signIn(providerUserId: string, email: string, name: string) {
  return authStore.upsertOAuthUser({
    provider: 'github',
    providerUserId,
    email,
    emailVerified: true,
    name,
    avatarUrl: null,
  });
}

function promote(userId: string): void {
  authStore.reconcileOwnerWorkspacePlans(userId, new Set(['alice@example.com']));
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-team-store-'));
  dbPath = join(tempDir, 'canvas.db');
  nowMs = Date.parse('2026-12-11T00:00:00.000Z');
  const stores = openStores(dbPath);
  canvasStore = stores.canvas;
  authStore = stores.auth;
});

afterEach(() => {
  authStore.close();
  canvasStore.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('team workspace store', () => {
  it('migrates member and invite tables idempotently and keeps personal lookup off older teams', () => {
    const tables = authStore
      .getDatabase()
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name IN ('workspace_members', 'workspace_invites')
         ORDER BY name`,
      )
      .all() as Array<{ name: string }>;
    expect(tables.map((row) => row.name)).toEqual(['workspace_invites', 'workspace_members']);

    const reopened = openStores(dbPath);
    reopened.auth.close();
    reopened.canvas.close();

    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    promote(alice.user.id);
    const session = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: session.session.id,
      name: 'Older Team',
      maxTeams: 5,
    });
    authStore
      .getDatabase()
      .prepare('UPDATE workspaces SET created_at = ? WHERE id = ?')
      .run('2020-01-01T00:00:00.000Z', team.workspace.id);

    const linked = authStore.upsertOAuthUser({
      provider: 'google',
      providerUserId: 'google-alice',
      email: 'alice@example.com',
      emailVerified: true,
      name: 'Alice',
      avatarUrl: null,
    });
    expect(linked.workspace.id).toBe(alice.workspace.id);
    expect(linked.workspace.kind).toBe('personal');
  });

  it('creates, lists, renames, and switches teams against the personal plan and the owned cap', () => {
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn('gh-bob', 'bob@example.com', 'Bob');
    const aliceSession = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    expectCode(
      () =>
        authStore.createTeamWorkspace({
          userId: alice.user.id,
          sessionId: aliceSession.session.id,
          name: '   ',
          maxTeams: 5,
        }),
      'VALIDATION_ERROR',
    );
    expectCode(
      () =>
        authStore.createTeamWorkspace({
          userId: alice.user.id,
          sessionId: aliceSession.session.id,
          name: 'Studio',
          maxTeams: 5,
        }),
      'QUOTA_EXCEEDED',
    );

    promote(alice.user.id);
    const first = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: aliceSession.session.id,
      name: '  Studio  ',
      maxTeams: 5,
    });
    expect(first.workspace.kind).toBe('team');
    expect(first.workspace.plan).toBe('pro');
    expect(first.workspace.name).toBe('Studio');
    expect(first.role).toBe('owner');
    expect(authStore.getSessionById(aliceSession.session.id)?.workspaceId).toBe(first.workspace.id);
    expect(authStore.verifySession(aliceSession.token)?.role).toBe('owner');

    authStore
      .getDatabase()
      .prepare("UPDATE workspaces SET plan = 'free' WHERE id = ?")
      .run(alice.workspace.id);
    expectCode(
      () =>
        authStore.createTeamWorkspace({
          userId: alice.user.id,
          sessionId: aliceSession.session.id,
          name: 'Second',
          maxTeams: 5,
        }),
      'QUOTA_EXCEEDED',
    );
    expect(authStore.getSessionById(aliceSession.session.id)?.workspaceId).toBe(first.workspace.id);
    promote(alice.user.id);

    const names = ['North', 'South', 'East', 'West'];
    let currentId = first.workspace.id;
    for (const name of names) {
      const created = authStore.createTeamWorkspace({
        userId: alice.user.id,
        sessionId: aliceSession.session.id,
        name,
        maxTeams: 5,
      });
      currentId = created.workspace.id;
    }
    expect(authStore.getSessionById(aliceSession.session.id)?.workspaceId).toBe(currentId);
    expectCode(
      () =>
        authStore.createTeamWorkspace({
          userId: alice.user.id,
          sessionId: aliceSession.session.id,
          name: 'Sixth',
          maxTeams: 5,
        }),
      'QUOTA_EXCEEDED',
    );

    const listed = authStore.listUserWorkspaces(alice.user.id);
    expect(listed[0]).toMatchObject({ id: alice.workspace.id, kind: 'personal', role: 'owner' });
    expect(listed.filter((workspace) => workspace.kind === 'team')).toHaveLength(5);

    const renamed = authStore.renameTeamWorkspace({
      workspaceId: first.workspace.id,
      userId: alice.user.id,
      name: 'Studio West',
    });
    expect(renamed.name).toBe('Studio West');

    authStore.addWorkspaceMember({
      workspaceId: first.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });
    const bobSession = authStore.createSession({
      userId: bob.user.id,
      workspaceId: bob.workspace.id,
    });
    expect(
      authStore
        .listUserWorkspaces(bob.user.id)
        .find((workspace) => workspace.id === first.workspace.id),
    ).toMatchObject({ role: 'editor', memberCount: 2 });

    const switched = authStore.switchSessionWorkspace({
      sessionId: bobSession.session.id,
      userId: bob.user.id,
      workspaceId: first.workspace.id,
    });
    expect(switched.role).toBe('editor');
    expect(authStore.verifySession(bobSession.token)?.role).toBe('editor');

    expectCode(
      () =>
        authStore.renameTeamWorkspace({
          workspaceId: first.workspace.id,
          userId: bob.user.id,
          name: 'Hijack',
        }),
      'FORBIDDEN',
    );
    expectCode(
      () =>
        authStore.deleteTeamWorkspace({
          workspaceId: first.workspace.id,
          actorUserId: bob.user.id,
        }),
      'FORBIDDEN',
    );
    expectCode(
      () =>
        authStore.renameTeamWorkspace({
          workspaceId: alice.workspace.id,
          userId: alice.user.id,
          name: 'Personal',
        }),
      'VALIDATION_ERROR',
    );
    expectCode(
      () =>
        authStore.switchSessionWorkspace({
          sessionId: bobSession.session.id,
          userId: bob.user.id,
          workspaceId: 'missing-workspace',
        }),
      'NOT_FOUND',
    );

    const guest = authStore.createGuestWorkspace();
    expectCode(
      () =>
        authStore.switchSessionWorkspace({
          sessionId: guest.session.id,
          userId: guest.user.id,
          workspaceId: guest.workspace.id,
        }),
      'FORBIDDEN',
    );
    expectCode(
      () =>
        authStore.createTeamWorkspace({
          userId: guest.user.id,
          sessionId: guest.session.id,
          name: 'Guest Team',
          maxTeams: 5,
        }),
      'QUOTA_EXCEEDED',
    );
  });

  it('sends a team session without membership back to personal, and skips the write when readOnly', () => {
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    promote(alice.user.id);
    const session = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: session.session.id,
      name: 'Studio',
      maxTeams: 5,
    });
    authStore
      .getDatabase()
      .prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
      .run(team.workspace.id, alice.user.id);

    const readOnly = authStore.verifySession(session.token, { readOnly: true });
    expect(readOnly?.workspace.id).toBe(alice.workspace.id);
    expect(readOnly?.role).toBe('owner');
    expect(authStore.getSessionById(session.session.id)?.workspaceId).toBe(team.workspace.id);

    const writable = authStore.verifySession(session.token);
    expect(writable?.workspace.id).toBe(alice.workspace.id);
    expect(writable?.session.workspaceId).toBe(alice.workspace.id);
    expect(authStore.getSessionById(session.session.id)?.workspaceId).toBe(alice.workspace.id);
  });

  it('downgrades personal and team plans together and leaves members in place', () => {
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn('gh-bob', 'bob@example.com', 'Bob');
    promote(alice.user.id);
    const session = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: session.session.id,
      name: 'Studio',
      maxTeams: 5,
    });
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'viewer',
    });

    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set());
    expect(authStore.getUserPersonalWorkspace(alice.user.id)?.plan).toBe('free');
    expect(
      authStore.listUserWorkspaces(alice.user.id).find((w) => w.id === team.workspace.id)?.plan,
    ).toBe('free');
    expect(authStore.getWorkspaceRole(team.workspace.id, bob.user.id)).toBe('viewer');
    expectCode(
      () =>
        authStore.createTeamWorkspace({
          userId: alice.user.id,
          sessionId: session.session.id,
          name: 'Another',
          maxTeams: 5,
        }),
      'QUOTA_EXCEEDED',
    );

    authStore.reconcileAllWorkspacePlans(new Set(['alice@example.com']));
    expect(authStore.getUserPersonalWorkspace(alice.user.id)?.plan).toBe('pro');
    expect(
      authStore.listUserWorkspaces(alice.user.id).find((w) => w.id === team.workspace.id)?.plan,
    ).toBe('pro');
    expect(authStore.getWorkspaceRole(team.workspace.id, bob.user.id)).toBe('viewer');
  });

  it('moves every team session home, cascades team rows, and reclaims recent unreferenced assets', async () => {
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn('gh-bob', 'bob@example.com', 'Bob');
    promote(alice.user.id);
    const aliceSession = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: aliceSession.session.id,
      name: 'Studio',
      maxTeams: 5,
    });
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });
    const bobSession = authStore.createSession({
      userId: bob.user.id,
      workspaceId: bob.workspace.id,
    });
    authStore.switchSessionWorkspace({
      sessionId: bobSession.session.id,
      userId: bob.user.id,
      workspaceId: team.workspace.id,
    });
    const personalSession = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });

    const sharedKey = 'aaaaaaaaaaaaaaaaaaaaaaaa.png';
    const teamOnlyKey = 'bbbbbbbbbbbbbbbbbbbbbbbb.png';
    authStore.recordWorkspaceAsset(team.workspace.id, sharedKey, 12);
    authStore.recordWorkspaceAsset(alice.workspace.id, sharedKey, 12);
    authStore.recordWorkspaceAsset(team.workspace.id, teamOnlyKey, 8);
    nowMs += 1000;
    const cutoffIso = authStore.nowIso();
    const candidateKeys = authStore.listWorkspaceAssetKeys(team.workspace.id);

    const board = await canvasStore.createBoard({
      name: 'Team Board',
      workspaceId: team.workspace.id,
      tokensCss: `url(/oc-assets/${teamOnlyKey})`,
    });
    const pat = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: team.workspace.id,
      label: 'Team agent',
      maxTokens: 5,
    });
    const ts = authStore.nowIso();
    authStore
      .getDatabase()
      .prepare(
        `INSERT INTO workspace_invites (
           id, workspace_id, token, role, created_by_user_id, max_uses, uses_count, expires_at, created_at
         ) VALUES (?, ?, ?, 'editor', ?, NULL, 0, ?, ?)`,
      )
      .run('invite-1', team.workspace.id, 'invite-token', alice.user.id, ts, ts);

    const deleted = authStore.deleteTeamWorkspace({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
    });
    expect(deleted.fallbackWorkspaceId).toBe(alice.workspace.id);
    expect(deleted.closedSessionIds.sort()).toEqual(
      [aliceSession.session.id, bobSession.session.id].sort(),
    );
    expect(authStore.getSessionById(aliceSession.session.id)?.workspaceId).toBe(alice.workspace.id);
    expect(authStore.getSessionById(bobSession.session.id)?.workspaceId).toBe(bob.workspace.id);
    expect(authStore.getSessionById(personalSession.session.id)?.workspaceId).toBe(
      alice.workspace.id,
    );
    expect(await canvasStore.getBoard(board.id)).toBeNull();
    expect(authStore.verifyPersonalAccessToken(pat.token)).toBeNull();
    expect(authStore.getWorkspaceRole(team.workspace.id, bob.user.id)).toBeNull();
    const inviteCount = authStore
      .getDatabase()
      .prepare('SELECT COUNT(*) AS cnt FROM workspace_invites WHERE workspace_id = ?')
      .get(team.workspace.id) as { cnt: number };
    expect(inviteCount.cnt).toBe(0);
    expect(authStore.listWorkspaceAssetKeys(team.workspace.id).sort()).toEqual(
      [sharedKey, teamOnlyKey].sort(),
    );

    const assetStore: AssetStore = {
      async put() {
        throw new Error('unused');
      },
      async get() {
        return null;
      },
      async delete(assetKey: string) {
        deletedObjects.push(assetKey);
        return true;
      },
      getUrl(assetKey: string) {
        return `/oc-assets/${assetKey}`;
      },
    };
    const deletedObjects: string[] = [];
    const reconciled = await reconcileWorkspaceAssets(
      { authStore, assetStore },
      team.workspace.id,
      candidateKeys,
      cutoffIso,
    );
    expect(reconciled.deletedObjectKeys).toEqual([teamOnlyKey]);
    expect(deletedObjects).toEqual([teamOnlyKey]);
    expect(authStore.listWorkspaceAssetKeys(team.workspace.id)).toEqual([]);
    expect(authStore.hasWorkspaceAsset(alice.workspace.id, sharedKey)).toBe(true);
  });

  it("applies the owner's plan to team members' limits without touching existing content", async () => {
    const runtimeConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
    });
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn('gh-bob', 'bob@example.com', 'Bob');
    promote(alice.user.id);
    const session = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: session.session.id,
      name: 'Studio',
      maxTeams: 5,
    });
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });

    const teamPlan = (userId: string) =>
      authStore.listUserWorkspaces(userId).find((w) => w.id === team.workspace.id)?.plan ?? 'free';
    const teamLimits = (userId: string) =>
      resolveWorkspaceLimits(runtimeConfig, 'team', teamPlan(userId));

    // Pro ceilings apply to the owner and to every member alike.
    const freeMaxBoards = runtimeConfig.quotas.maxBoardsPerWorkspace;
    expect(teamLimits(alice.user.id).maxBoards).toBe(runtimeConfig.proQuotas.maxBoardsPerWorkspace);
    expect(teamLimits(bob.user.id).maxBoards).toBe(runtimeConfig.proQuotas.maxBoardsPerWorkspace);

    // Build the team past the Free ceiling while the owner is still Pro.
    const overFreeCeiling = freeMaxBoards + 1;
    for (let index = 0; index < overFreeCeiling; index += 1) {
      await canvasStore.createBoard({
        name: `Board ${index}`,
        workspaceId: team.workspace.id,
        maxBoards: teamLimits(alice.user.id).maxBoards,
      });
    }

    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set());

    // Members inherit the downgraded ceilings...
    expect(teamPlan(bob.user.id)).toBe('free');
    expect(teamLimits(bob.user.id).maxBoards).toBe(freeMaxBoards);
    expect(teamLimits(bob.user.id).maxPats).toBe(runtimeConfig.quotas.maxPatsPerUser);

    // ...but nothing is removed: every board created under Pro stays listed and editable.
    const boards = await canvasStore.listBoards(team.workspace.id);
    expect(boards).toHaveLength(overFreeCeiling);
    const renamed = await canvasStore.updateBoard(boards[0]!.id, { name: 'Still editable' });
    expect(renamed.name).toBe('Still editable');

    // Creating more is refused, and the message says the workspace is already over the
    // ceiling rather than implying the existing boards are gone.
    let message = '';
    try {
      await canvasStore.createBoard({
        name: 'One too many',
        workspaceId: team.workspace.id,
        maxBoards: teamLimits(bob.user.id).maxBoards,
      });
      expect.unreachable('expected QUOTA_EXCEEDED');
    } catch (err) {
      expect(err).toBeInstanceOf(StoreError);
      expect((err as StoreError).code).toBe('QUOTA_EXCEEDED');
      message = (err as StoreError).message;
    }
    expect(message).toContain(`already has ${overFreeCeiling}`);
    expect(message).toContain('Existing content stays editable');
    expect(message).not.toContain('limit reached');

    // Re-upgrading the owner restores Pro ceilings for the whole team.
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set(['alice@example.com']));
    expect(teamPlan(bob.user.id)).toBe('pro');
    const extra = await canvasStore.createBoard({
      name: 'Back under Pro',
      workspaceId: team.workspace.id,
      maxBoards: teamLimits(bob.user.id).maxBoards,
    });
    expect(extra.id).toBeTruthy();
  });

  it('rejects CR/LF and control characters in team names on create and rename', () => {
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    promote(alice.user.id);
    const aliceSession = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });

    // The name is interpolated into the Resend invite `subject` header, so interior control
    // characters must never reach a mail header even though `trim()` leaves them intact.
    const injected = [
      'Studio\r\nBcc: victim@example.com',
      'Studio\nSubject: spoofed',
      'Studio\rWest',
      'Studio\u0000West',
      'Studio\u007fWest',
      'Studio\u009fWest',
    ];
    for (const name of injected) {
      expectCode(
        () =>
          authStore.createTeamWorkspace({
            userId: alice.user.id,
            sessionId: aliceSession.session.id,
            name,
            maxTeams: 5,
          }),
        'VALIDATION_ERROR',
      );
    }

    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: aliceSession.session.id,
      name: 'Studio',
      maxTeams: 5,
    });
    for (const name of injected) {
      expectCode(
        () =>
          authStore.renameTeamWorkspace({
            workspaceId: team.workspace.id,
            userId: alice.user.id,
            name,
          }),
        'VALIDATION_ERROR',
      );
    }
    expect(authStore.listUserWorkspaces(alice.user.id).find((w) => w.kind === 'team')?.name).toBe(
      'Studio',
    );

    // Leading/trailing whitespace still trims, and non-ASCII names stay allowed.
    const renamed = authStore.renameTeamWorkspace({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      name: '  Studio \u0631\u0634\u064a\u062f \u2014 Caf\u00e9  ',
    });
    expect(renamed.name).toBe('Studio \u0631\u0634\u064a\u062f \u2014 Caf\u00e9');
  });
});
