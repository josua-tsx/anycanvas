import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { StoreError } from '../../src/shared/types.js';

let tempDir = '';
let authStore: SqliteAuthStore;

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

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-team-pats-'));
  authStore = new SqliteAuthStore(join(tempDir, 'canvas.db'));
});

afterEach(() => {
  authStore.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('team personal access tokens', () => {
  it('counts, lists, and revokes tokens inside the active workspace', () => {
    const index = authStore
      .getDatabase()
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_pats_workspace'`,
      )
      .get() as { name: string } | undefined;
    expect(index?.name).toBe('idx_pats_workspace');

    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn('gh-bob', 'bob@example.com', 'Bob');
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set(['alice@example.com']));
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

    authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
      label: 'Personal 1',
      maxTokens: 2,
    });
    authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
      label: 'Personal 2',
      maxTokens: 2,
    });
    expectCode(
      () =>
        authStore.createPersonalAccessToken({
          userId: alice.user.id,
          workspaceId: alice.workspace.id,
          label: 'Personal 3',
          maxTokens: 2,
        }),
      'QUOTA_EXCEEDED',
    );

    const aliceTeam = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: team.workspace.id,
      label: 'Owner Agent',
      maxTokens: 2,
    });
    const bobTeam = authStore.createPersonalAccessToken({
      userId: bob.user.id,
      workspaceId: team.workspace.id,
      label: 'Editor Agent',
      maxTokens: 2,
    });
    expectCode(
      () =>
        authStore.createPersonalAccessToken({
          userId: alice.user.id,
          workspaceId: team.workspace.id,
          label: 'Third Team',
          maxTokens: 2,
        }),
      'QUOTA_EXCEEDED',
    );

    const limits = { maxBoards: 1, maxArtboards: 1, maxAssetBytes: 1, maxTokens: 2 };
    expect(
      authStore.getWorkspaceUsage(alice.user.id, alice.workspace.id, limits).activeTokens,
    ).toBe(2);
    expect(authStore.getWorkspaceUsage(alice.user.id, team.workspace.id, limits).activeTokens).toBe(
      2,
    );

    const own = authStore.listPersonalAccessTokens({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
    });
    expect(own.map((token) => token.label)).toEqual(['Editor Agent']);
    expect(own[0]).toMatchObject({
      createdByUserId: bob.user.id,
      createdByName: 'Bob',
    });

    const all = authStore.listPersonalAccessTokens({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      allMembers: true,
    });
    expect(all.map((token) => token.label).sort()).toEqual(['Editor Agent', 'Owner Agent']);
    expect(all.find((token) => token.id === aliceTeam.summary.id)).toMatchObject({
      createdByUserId: alice.user.id,
      createdByName: 'Alice',
    });
    expect(all.find((token) => token.id === bobTeam.summary.id)).toMatchObject({
      createdByUserId: bob.user.id,
      createdByName: 'Bob',
    });

    expect(
      authStore.revokePersonalAccessToken({
        workspaceId: team.workspace.id,
        tokenId: aliceTeam.summary.id,
        userId: bob.user.id,
      }),
    ).toBe(false);
    expect(authStore.verifyPersonalAccessToken(aliceTeam.token)?.workspaceId).toBe(
      team.workspace.id,
    );
    expect(
      authStore.revokePersonalAccessToken({
        workspaceId: team.workspace.id,
        tokenId: bobTeam.summary.id,
        userId: alice.user.id,
        anyMember: true,
      }),
    ).toBe(true);
    expect(authStore.verifyPersonalAccessToken(bobTeam.token)).toBeNull();
    expect(
      authStore.listPersonalAccessTokens({
        workspaceId: team.workspace.id,
        userId: alice.user.id,
        allMembers: true,
      }),
    ).toHaveLength(1);
  });

  it('keeps team kind and plan on verify, and cuts off tokens when membership ends', () => {
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn('gh-bob', 'bob@example.com', 'Bob');
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set(['alice@example.com']));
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
    const bobSession = authStore.createSession({
      userId: bob.user.id,
      workspaceId: bob.workspace.id,
    });
    authStore.switchSessionWorkspace({
      sessionId: bobSession.session.id,
      userId: bob.user.id,
      workspaceId: team.workspace.id,
    });

    const teamPat = authStore.createPersonalAccessToken({
      userId: bob.user.id,
      workspaceId: team.workspace.id,
      label: 'Team',
      maxTokens: 5,
    });
    const personalPat = authStore.createPersonalAccessToken({
      userId: bob.user.id,
      workspaceId: bob.workspace.id,
      label: 'Personal',
      maxTokens: 5,
    });
    expect(authStore.verifyPersonalAccessToken(teamPat.token)).toMatchObject({
      workspaceId: team.workspace.id,
      workspaceKind: 'team',
      workspacePlan: 'pro',
    });

    authStore
      .getDatabase()
      .prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?')
      .run('viewer', team.workspace.id, bob.user.id);
    expect(authStore.verifyPersonalAccessToken(teamPat.token)).toBeNull();
    const stillActive = authStore
      .getDatabase()
      .prepare('SELECT revoked_at FROM personal_access_tokens WHERE id = ?')
      .get(teamPat.summary.id) as { revoked_at: string | null };
    expect(stillActive.revoked_at).toBeNull();

    authStore
      .getDatabase()
      .prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?')
      .run('editor', team.workspace.id, bob.user.id);
    expect(authStore.verifyPersonalAccessToken(teamPat.token)?.workspaceKind).toBe('team');

    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set());
    expect(authStore.verifyPersonalAccessToken(teamPat.token)).toMatchObject({
      workspaceKind: 'team',
      workspacePlan: 'free',
    });
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set(['alice@example.com']));

    authStore.updateWorkspaceMemberRole({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
      targetUserId: bob.user.id,
      role: 'viewer',
    });
    expect(authStore.verifyPersonalAccessToken(teamPat.token)).toBeNull();
    expect(authStore.verifyPersonalAccessToken(personalPat.token)?.workspaceId).toBe(
      bob.workspace.id,
    );

    const ownerPat = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: team.workspace.id,
      label: 'Owner',
      maxTokens: 5,
    });
    authStore.deleteTeamWorkspace({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
    });
    expect(authStore.verifyPersonalAccessToken(ownerPat.token)).toBeNull();
    expect(authStore.verifyPersonalAccessToken(personalPat.token)?.workspaceKind).toBe('personal');
  });
});
