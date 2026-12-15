import { describe, expect, it, vi } from 'vitest';
import {
  isMembershipRevokedError,
  rotateTeamInviteSafely,
  shouldFetchTeamInvites,
  shouldShowTeamChrome,
} from '../../src/client/components/workspace/TeamSettingsModal.js';
import { ApiError } from '../../src/client/lib/api.js';
import { parseWorkspaceRoute } from '../../src/client/lib/workspace-routes.js';

describe('TeamSettingsModal & solo/local chrome helpers (AC-7, AC-8)', () => {
  it('redirects legacy /members to /boards with openTeamSettings=true', () => {
    expect(parseWorkspaceRoute({ pathname: '/members' })).toEqual({
      route: { kind: 'boards', openTeamSettings: true },
      isLegacyParam: true,
    });
  });

  it('hides team chrome in Local mode and for solo Cloud users with 0 teams', () => {
    expect(shouldShowTeamChrome({ isCloud: false, workspaceKind: 'personal', teamCount: 0 })).toBe(
      false,
    );
    expect(shouldShowTeamChrome({ isCloud: false, workspaceKind: 'team', teamCount: 2 })).toBe(
      false,
    );
    expect(shouldShowTeamChrome({ isCloud: true, workspaceKind: 'personal', teamCount: 0 })).toBe(
      false,
    );
    expect(shouldShowTeamChrome({ isCloud: true, workspaceKind: 'personal', teamCount: 1 })).toBe(
      true,
    );
    expect(shouldShowTeamChrome({ isCloud: true, workspaceKind: 'team', teamCount: 1 })).toBe(true);
  });

  it('gates /invites fetch strictly to owner role', () => {
    expect(shouldFetchTeamInvites('owner')).toBe(true);
    expect(shouldFetchTeamInvites('editor')).toBe(false);
    expect(shouldFetchTeamInvites('viewer')).toBe(false);
    expect(shouldFetchTeamInvites(null)).toBe(false);
  });

  it('rotates invite by creating new invite before deleting old invite', async () => {
    const order: string[] = [];
    const createInvite = vi.fn(async () => {
      order.push('create');
      return { id: 'inv-new' };
    });
    const deleteInvite = vi.fn(async (id: string) => {
      order.push(`delete:${id}`);
    });

    const created = await rotateTeamInviteSafely({
      oldInviteId: 'inv-old',
      createInvite,
      deleteInvite,
    });
    expect(created).toEqual({ id: 'inv-new', deleteError: null });
    expect(order).toEqual(['create', 'delete:inv-old']);

    // If create fails, delete is never called
    const deleteNever = vi.fn(async () => {});
    await expect(
      rotateTeamInviteSafely({
        oldInviteId: 'inv-old',
        createInvite: async () => {
          throw new Error('Create failed');
        },
        deleteInvite: deleteNever,
      }),
    ).rejects.toThrow('Create failed');
    expect(deleteNever).not.toHaveBeenCalled();

    // If delete fails after create, returns new invite with deleteError so caller can reload invites
    const partial = await rotateTeamInviteSafely({
      oldInviteId: 'inv-old',
      createInvite: async () => ({ id: 'inv-2' }),
      deleteInvite: async () => {
        throw new Error('Delete failed');
      },
    });
    expect(partial.id).toBe('inv-2');
    expect(partial.deleteError).toBeInstanceOf(Error);
  });

  it('does not treat REST 403 FORBIDDEN as membership revocation', () => {
    expect(isMembershipRevokedError(new ApiError(403, 'FORBIDDEN', 'Owner required'))).toBe(false);
    expect(isMembershipRevokedError(new ApiError(404, 'NOT_FOUND', 'Workspace not found'))).toBe(
      true,
    );
    expect(isMembershipRevokedError(new Error('Network error'))).toBe(false);
  });
});
