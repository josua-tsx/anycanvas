import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { InviteRateLimitError } from '../../src/server/auth-store-teams.js';
import { StoreError } from '../../src/shared/types.js';

let tempDir = '';
let nowMs = Date.parse('2026-12-11T00:00:00.000Z');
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

function signIn(providerUserId: string, email: string) {
  return authStore.upsertOAuthUser({
    provider: 'github',
    providerUserId,
    email,
    emailVerified: true,
    name: providerUserId,
    avatarUrl: null,
  });
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-team-invites-'));
  nowMs = Date.parse('2026-12-11T00:00:00.000Z');
  authStore = new SqliteAuthStore(join(tempDir, 'canvas.db'), { now: () => new Date(nowMs) });
});

afterEach(() => {
  authStore.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('team invite and membership store', () => {
  it('mints link and email invites, blocks the hourly email cap, and keeps idempotent accepts from burning uses', () => {
    const alice = signIn('alice', 'alice@example.com');
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set(['alice@example.com']));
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
    const bob = signIn('bob', 'bob@example.com');
    const carol = signIn('carol', 'carol@example.com');
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });

    const link = authStore.createWorkspaceInvite({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      role: 'editor',
      email: null,
      expiresInDays: 7,
      emailCap: null,
    });
    expect(link.maxUses).toBeNull();
    expect(link.expiresAt).toBe(new Date(nowMs + 7 * 86_400_000).toISOString());
    expect(link.role).toBe('editor');

    const single = authStore.createWorkspaceInvite({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      role: 'viewer',
      email: 'new@example.com',
      expiresInDays: 7,
      emailCap: 2,
    });
    expect(single.maxUses).toBe(1);
    authStore.createWorkspaceInvite({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      role: 'viewer',
      email: 'second@example.com',
      expiresInDays: 7,
      emailCap: 2,
    });
    expect(() =>
      authStore.createWorkspaceInvite({
        workspaceId: team.workspace.id,
        userId: alice.user.id,
        role: 'viewer',
        email: 'third@example.com',
        expiresInDays: 7,
        emailCap: 2,
      }),
    ).toThrow(InviteRateLimitError);
    const emailRows = authStore
      .getDatabase()
      .prepare(
        'SELECT COUNT(*) AS cnt FROM workspace_invites WHERE workspace_id = ? AND invited_email IS NOT NULL',
      )
      .get(team.workspace.id) as { cnt: number };
    expect(emailRows.cnt).toBe(2);

    const bobSession = authStore.createSession({
      userId: bob.user.id,
      workspaceId: bob.workspace.id,
    });
    const bobAccept = authStore.acceptWorkspaceInvite({
      token: single.token,
      userId: bob.user.id,
      sessionId: bobSession.session.id,
      maxMembers: 25,
    });
    expect(bobAccept.alreadyMember).toBe(true);
    expect(bobAccept.role).toBe('editor');
    expect(authStore.getSessionById(bobSession.session.id)?.workspaceId).toBe(team.workspace.id);
    const afterBob = authStore
      .listWorkspaceInvites(team.workspace.id, alice.user.id)
      .find((invite) => invite.id === single.id);
    expect(afterBob?.usesCount).toBe(0);

    const carolSession = authStore.createSession({
      userId: carol.user.id,
      workspaceId: carol.workspace.id,
    });
    const carolAccept = authStore.acceptWorkspaceInvite({
      token: single.token,
      userId: carol.user.id,
      sessionId: carolSession.session.id,
      maxMembers: 25,
    });
    expect(carolAccept.alreadyMember).toBe(false);
    expect(carolAccept.role).toBe('viewer');
    expect(
      authStore
        .listWorkspaceInvites(team.workspace.id, alice.user.id)
        .find((invite) => invite.id === single.id),
    ).toBeUndefined();

    const retry = authStore.acceptWorkspaceInvite({
      token: single.token,
      userId: carol.user.id,
      sessionId: carolSession.session.id,
      maxMembers: 25,
    });
    expect(retry.alreadyMember).toBe(true);
    expect(retry.role).toBe('viewer');

    const guest = authStore.createGuestWorkspace();
    expectCode(
      () =>
        authStore.acceptWorkspaceInvite({
          token: link.token,
          userId: guest.user.id,
          sessionId: guest.session.id,
          maxMembers: 25,
        }),
      'FORBIDDEN',
    );

    expect(
      authStore.getInvitePreview({ token: 'unknown-token', userId: null, viewerKind: 'anonymous' }),
    ).toEqual({ status: 'invalid' });

    const openPreview = authStore.getInvitePreview({
      token: link.token,
      userId: null,
      viewerKind: 'anonymous',
    });
    expect(openPreview).toEqual({
      status: 'open',
      preview: {
        workspaceName: 'Studio',
        role: 'editor',
        expiresAt: link.expiresAt,
        alreadyMember: false,
        viewerKind: 'anonymous',
      },
    });

    const exhaustedPreview = authStore.getInvitePreview({
      token: single.token,
      userId: null,
      viewerKind: 'anonymous',
    });
    expect(exhaustedPreview).toEqual({
      status: 'expired',
      workspaceName: 'Studio',
    });

    const expiringInvite = authStore.createWorkspaceInvite({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      role: 'viewer',
      email: null,
      expiresInDays: 1,
      emailCap: null,
    });
    nowMs += 2 * 86_400_000;
    expect(
      authStore.getInvitePreview({
        token: expiringInvite.token,
        userId: null,
        viewerKind: 'anonymous',
      }),
    ).toEqual({
      status: 'expired',
      workspaceName: 'Studio',
    });

    authStore.revokeWorkspaceInvite({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      inviteId: link.id,
    });
    expect(
      authStore.getInvitePreview({ token: link.token, userId: null, viewerKind: 'anonymous' }),
    ).toEqual({
      status: 'expired',
      workspaceName: 'Studio',
    });
    expectCode(
      () =>
        authStore.acceptWorkspaceInvite({
          token: link.token,
          userId: alice.user.id,
          sessionId: aliceSession.session.id,
          maxMembers: 25,
        }),
      'NOT_FOUND',
    );
  });

  it('promotes a viewer without taking a seat, rejects a full team, and revokes team PATs on demotion, removal, and leave', () => {
    const alice = signIn('alice', 'alice@example.com');
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set(['alice@example.com']));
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
    const bob = signIn('bob', 'bob@example.com');
    const carol = signIn('carol', 'carol@example.com');
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'viewer',
    });
    const editorInvite = authStore.createWorkspaceInvite({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      role: 'editor',
      email: 'bob@example.com',
      expiresInDays: 3,
      emailCap: null,
    });
    const bobSession = authStore.createSession({
      userId: bob.user.id,
      workspaceId: bob.workspace.id,
    });
    const promoted = authStore.acceptWorkspaceInvite({
      token: editorInvite.token,
      userId: bob.user.id,
      sessionId: bobSession.session.id,
      maxMembers: 2,
    });
    expect(promoted.role).toBe('editor');
    expect(promoted.alreadyMember).toBe(false);
    expect(authStore.listWorkspaceMembers(team.workspace.id, alice.user.id)).toHaveLength(2);

    const carolSession = authStore.createSession({
      userId: carol.user.id,
      workspaceId: carol.workspace.id,
    });
    const openLink = authStore.createWorkspaceInvite({
      workspaceId: team.workspace.id,
      userId: alice.user.id,
      role: 'viewer',
      email: null,
      expiresInDays: 7,
      emailCap: null,
    });
    expectCode(
      () =>
        authStore.acceptWorkspaceInvite({
          token: openLink.token,
          userId: carol.user.id,
          sessionId: carolSession.session.id,
          maxMembers: 2,
        }),
      'QUOTA_EXCEEDED',
    );
    expect(authStore.getWorkspaceRole(team.workspace.id, carol.user.id)).toBeNull();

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
    const demoted = authStore.updateWorkspaceMemberRole({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
      targetUserId: bob.user.id,
      role: 'viewer',
    });
    expect(demoted.role).toBe('viewer');
    expect(demoted.closedSessionIds).toEqual([bobSession.session.id]);
    expect(authStore.getSessionById(bobSession.session.id)?.workspaceId).toBe(team.workspace.id);
    expect(authStore.verifyPersonalAccessToken(teamPat.token)).toBeNull();
    expect(authStore.verifyPersonalAccessToken(personalPat.token)?.workspaceId).toBe(
      bob.workspace.id,
    );

    expectCode(
      () =>
        authStore.updateWorkspaceMemberRole({
          workspaceId: team.workspace.id,
          actorUserId: alice.user.id,
          targetUserId: alice.user.id,
          role: 'editor',
        }),
      'VALIDATION_ERROR',
    );
    expectCode(
      () => authStore.leaveTeamWorkspace({ workspaceId: team.workspace.id, userId: alice.user.id }),
      'VALIDATION_ERROR',
    );

    const removed = authStore.removeWorkspaceMember({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
      targetUserId: bob.user.id,
    });
    expect(removed.closedSessionIds).toEqual([bobSession.session.id]);
    expect(removed.workspaceName).toBe('Studio');
    expect(authStore.getSessionById(bobSession.session.id)?.workspaceId).toBe(bob.workspace.id);
    expect(authStore.getWorkspaceRole(team.workspace.id, bob.user.id)).toBeNull();

    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: carol.user.id,
      role: 'editor',
    });
    authStore.switchSessionWorkspace({
      sessionId: carolSession.session.id,
      userId: carol.user.id,
      workspaceId: team.workspace.id,
    });
    const carolPat = authStore.createPersonalAccessToken({
      userId: carol.user.id,
      workspaceId: team.workspace.id,
      label: 'Carol',
      maxTokens: 5,
    });
    const left = authStore.leaveTeamWorkspace({
      workspaceId: team.workspace.id,
      userId: carol.user.id,
    });
    expect(left.fallbackWorkspaceId).toBe(carol.workspace.id);
    expect(authStore.getSessionById(carolSession.session.id)?.workspaceId).toBe(carol.workspace.id);
    expect(authStore.verifyPersonalAccessToken(carolPat.token)).toBeNull();
  });
});
