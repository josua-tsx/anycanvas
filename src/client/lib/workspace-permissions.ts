import type { WorkspaceKind, WorkspacePlan, WorkspaceRole } from '../../shared/types.js';

export interface WorkspacePermissionsInput {
  cloudMode: boolean;
  role: WorkspaceRole | null;
  workspaceKind: WorkspaceKind | null;
  personalPlan: WorkspacePlan | null;
  ownedTeamCount: number;
  maxTeamsPerOwner: number;
}

export interface WorkspacePermissions {
  isViewer: boolean;
  canEditBoards: boolean;
  canManageMembers: boolean;
  canInviteTeammates: boolean;
  canCreateTeam: boolean;
  teamCapReached: boolean;
  canLeaveTeam: boolean;
  canManageWorkspaceSettings: boolean;
  canManageTokens: boolean;
}

/**
 * Derive UI capability flags for local, personal, guest, and team workspaces.
 */
export function deriveWorkspacePermissions(input: WorkspacePermissionsInput): WorkspacePermissions {
  if (!input.cloudMode) {
    return {
      isViewer: false,
      canEditBoards: true,
      canManageMembers: false,
      canInviteTeammates: false,
      canCreateTeam: false,
      teamCapReached: false,
      canLeaveTeam: false,
      canManageWorkspaceSettings: false,
      canManageTokens: false,
    };
  }

  const isTeam = input.workspaceKind === 'team';
  const isViewer = isTeam && input.role === 'viewer';
  const isOwner = isTeam && input.role === 'owner';
  const isProPersonal = input.personalPlan === 'pro';
  const teamCapReached = isProPersonal && input.ownedTeamCount >= input.maxTeamsPerOwner;

  return {
    isViewer,
    canEditBoards: !isViewer,
    canManageMembers: isOwner,
    canInviteTeammates: isOwner,
    canCreateTeam: isProPersonal && !teamCapReached,
    teamCapReached,
    canLeaveTeam: isTeam && !isOwner,
    canManageWorkspaceSettings: isOwner,
    canManageTokens: !isViewer,
  };
}
