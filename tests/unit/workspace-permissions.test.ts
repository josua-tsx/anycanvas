import { describe, expect, it } from 'vitest';
import { deriveWorkspacePermissions } from '../../src/client/lib/workspace-permissions.js';

describe('workspace-permissions derivation', () => {
  it('enables board edits and hides team controls in local mode', () => {
    expect(
      deriveWorkspacePermissions({
        cloudMode: false,
        role: null,
        workspaceKind: null,
        personalPlan: null,
        ownedTeamCount: 0,
        maxTeamsPerOwner: 5,
      }),
    ).toEqual({
      isViewer: false,
      canEditBoards: true,
      canManageMembers: false,
      canInviteTeammates: false,
      canCreateTeam: false,
      teamCapReached: false,
      canLeaveTeam: false,
      canManageWorkspaceSettings: false,
      canManageTokens: false,
    });
  });

  it('enforces team owner, editor, and viewer capabilities and team cap', () => {
    const ownerAtCap = deriveWorkspacePermissions({
      cloudMode: true,
      role: 'owner',
      workspaceKind: 'team',
      personalPlan: 'pro',
      ownedTeamCount: 5,
      maxTeamsPerOwner: 5,
    });
    expect(ownerAtCap.canManageMembers).toBe(true);
    expect(ownerAtCap.canInviteTeammates).toBe(true);
    expect(ownerAtCap.canManageWorkspaceSettings).toBe(true);
    expect(ownerAtCap.canLeaveTeam).toBe(false);
    expect(ownerAtCap.teamCapReached).toBe(true);
    expect(ownerAtCap.canCreateTeam).toBe(false);

    const editor = deriveWorkspacePermissions({
      cloudMode: true,
      role: 'editor',
      workspaceKind: 'team',
      personalPlan: 'free',
      ownedTeamCount: 0,
      maxTeamsPerOwner: 5,
    });
    expect(editor.isViewer).toBe(false);
    expect(editor.canEditBoards).toBe(true);
    expect(editor.canManageTokens).toBe(true);
    expect(editor.canManageMembers).toBe(false);
    expect(editor.canLeaveTeam).toBe(true);

    const viewer = deriveWorkspacePermissions({
      cloudMode: true,
      role: 'viewer',
      workspaceKind: 'team',
      personalPlan: 'free',
      ownedTeamCount: 0,
      maxTeamsPerOwner: 5,
    });
    expect(viewer.isViewer).toBe(true);
    expect(viewer.canEditBoards).toBe(false);
    expect(viewer.canManageTokens).toBe(false);
    expect(viewer.canLeaveTeam).toBe(true);
  });
});
