import { Check, Copy, Link2, LogOut, RefreshCw, Shield, Trash2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkspaceInvite, WorkspaceMember, WorkspaceRole } from '../../../shared/types.js';
import * as api from '../../lib/api.js';
import { ApiError } from '../../lib/api.js';
import { OcSelect } from '../OcSelect.js';

export function shouldShowTeamChrome(input: {
  isCloud: boolean;
  workspaceKind: 'personal' | 'guest' | 'team' | null | undefined;
  teamCount: number;
}): boolean {
  if (!input.isCloud) {
    return false;
  }
  return input.workspaceKind === 'team' || input.teamCount > 0;
}

export function shouldFetchTeamInvites(role: WorkspaceRole | null | undefined): boolean {
  return role === 'owner';
}

export async function rotateTeamInviteSafely<T extends { id: string }>(input: {
  oldInviteId: string;
  createInvite: () => Promise<T>;
  deleteInvite: (inviteId: string) => Promise<void>;
}): Promise<T & { deleteError: unknown }> {
  const created = await input.createInvite();
  let deleteError: unknown = null;
  try {
    await input.deleteInvite(input.oldInviteId);
  } catch (err) {
    deleteError = err;
  }
  return { ...created, deleteError };
}

export function isMembershipRevokedError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

export interface TeamSettingsModalProps {
  open: boolean;
  workspaceId: string;
  workspaceName: string;
  currentUserId: string;
  role: WorkspaceRole;
  onClose: () => void;
  onRefreshAuth: () => Promise<void>;
  onWorkspaceRevoked: (workspaceName?: string) => void;
  onMarkSelfLeft: () => void;
  onShowToast: (message: string) => void;
}

export function TeamSettingsModal({
  open,
  workspaceId,
  workspaceName,
  currentUserId,
  role,
  onClose,
  onRefreshAuth,
  onWorkspaceRevoked,
  onMarkSelfLeft,
  onShowToast,
}: TeamSettingsModalProps) {
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState(workspaceName);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [leavingOrDeleting, setLeavingOrDeleting] = useState(false);
  const inviteLockRef = useRef(false);

  const isOwner = role === 'owner';

  useEffect(() => {
    setRenameDraft(workspaceName);
  }, [workspaceName]);

  const handleRequestError = useCallback(
    (err: unknown, fallback: string) => {
      if (isMembershipRevokedError(err)) {
        onWorkspaceRevoked(workspaceName);
        return;
      }
      if (err instanceof ApiError && err.status === 403) {
        setErrorMessage(err.message || 'You do not have permission for this action.');
        void onRefreshAuth();
        return;
      }
      setErrorMessage(err instanceof Error ? err.message : fallback);
    },
    [onRefreshAuth, onWorkspaceRevoked, workspaceName],
  );

  const loadData = useCallback(async () => {
    if (!open || !workspaceId) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const membersPromise = api.listWorkspaceMembers(workspaceId);
      const invitesPromise = shouldFetchTeamInvites(role)
        ? api.listWorkspaceInvites(workspaceId)
        : Promise.resolve([] as WorkspaceInvite[]);
      const [memberList, inviteList] = await Promise.all([membersPromise, invitesPromise]);
      setMembers(memberList);
      setInvites(inviteList);
    } catch (err) {
      handleRequestError(err, 'Failed to load team settings.');
    } finally {
      setLoading(false);
    }
  }, [open, workspaceId, role, handleRequestError]);

  useEffect(() => {
    if (open) {
      setConfirmDelete(false);
      void loadData();
    }
  }, [open, loadData]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const activeInvite = invites[0] ?? null;

  const copyInviteUrl = async (invite: WorkspaceInvite) => {
    const url = `${window.location.origin}/invite/${invite.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInviteId(invite.id);
      onShowToast('Invite link copied.');
      window.setTimeout(() => setCopiedInviteId(null), 1800);
    } catch {
      onShowToast('Clipboard unavailable.');
    }
  };

  const handleCreateOrRotateInvite = async () => {
    if (!isOwner || inviteLockRef.current) return;
    inviteLockRef.current = true;
    setInviteBusy(true);
    setErrorMessage(null);
    try {
      if (activeInvite) {
        const rotated = await rotateTeamInviteSafely({
          oldInviteId: activeInvite.id,
          createInvite: async () =>
            (await api.createWorkspaceInvite(workspaceId, { role: inviteRole })).invite,
          deleteInvite: (id) => api.revokeWorkspaceInvite(workspaceId, id),
        });
        const { deleteError, ...newInvite } = rotated;
        if (deleteError) {
          const freshInvites = await api.listWorkspaceInvites(workspaceId);
          setInvites(freshInvites);
        } else {
          setInvites((prev) => [newInvite, ...prev.filter((i) => i.id !== activeInvite.id)]);
        }
        await copyInviteUrl(newInvite);
      } else {
        const created = await api.createWorkspaceInvite(workspaceId, { role: inviteRole });
        setInvites((prev) => [created.invite, ...prev]);
        await copyInviteUrl(created.invite);
      }
    } catch (err) {
      handleRequestError(err, 'Failed to update invite link.');
    } finally {
      inviteLockRef.current = false;
      setInviteBusy(false);
    }
  };

  const handleRoleChange = async (member: WorkspaceMember, nextRole: 'editor' | 'viewer') => {
    if (!isOwner) return;
    setErrorMessage(null);
    try {
      await api.updateWorkspaceMemberRole(workspaceId, member.userId, nextRole);
      setMembers((prev) =>
        prev.map((m) => (m.userId === member.userId ? { ...m, role: nextRole } : m)),
      );
      onShowToast(`Updated ${member.name || member.email} to ${nextRole}.`);
    } catch (err) {
      handleRequestError(err, 'Failed to update member role.');
    }
  };

  const handleRemoveMember = async (member: WorkspaceMember) => {
    if (!isOwner) return;
    setErrorMessage(null);
    try {
      await api.removeWorkspaceMember(workspaceId, member.userId);
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
      onShowToast(`Removed ${member.name || member.email}.`);
    } catch (err) {
      handleRequestError(err, 'Failed to remove member.');
    }
  };

  const handleRenameTeam = async () => {
    const trimmed = renameDraft.trim();
    if (!isOwner || !trimmed || trimmed === workspaceName || renaming) return;
    setRenaming(true);
    setErrorMessage(null);
    try {
      await api.renameTeamWorkspace(workspaceId, trimmed);
      await onRefreshAuth();
      onShowToast(`Renamed team to "${trimmed}".`);
    } catch (err) {
      handleRequestError(err, 'Failed to rename team.');
    } finally {
      setRenaming(false);
    }
  };

  const handleLeaveTeam = async () => {
    if (leavingOrDeleting) return;
    setLeavingOrDeleting(true);
    setErrorMessage(null);
    try {
      onMarkSelfLeft();
      await api.leaveWorkspace(workspaceId);
      await onRefreshAuth();
      onClose();
      onShowToast(`Left "${workspaceName}".`);
    } catch (err) {
      handleRequestError(err, 'Failed to leave team.');
    } finally {
      setLeavingOrDeleting(false);
    }
  };

  const handleDeleteTeam = async () => {
    if (!isOwner || leavingOrDeleting) return;
    setLeavingOrDeleting(true);
    setErrorMessage(null);
    try {
      onMarkSelfLeft();
      await api.deleteTeamWorkspace(workspaceId);
      await onRefreshAuth();
      onClose();
      onShowToast(`Deleted "${workspaceName}".`);
    } catch (err) {
      handleRequestError(err, 'Failed to delete team.');
    } finally {
      setLeavingOrDeleting(false);
    }
  };

  return (
    <div
      className="oc-backdrop fixed inset-0 z-[80] flex items-center justify-center backdrop-blur-[5px] p-4"
      style={{ background: 'var(--oc-veil)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Team Settings"
        data-testid="team-settings-modal"
        className="oc-modal-surface w-full max-w-[540px] max-h-[84vh] rounded-[26px] flex flex-col overflow-hidden"
        style={{
          background: 'var(--oc-surface)',
          border: '1px solid var(--oc-border-strong)',
          boxShadow: 'var(--oc-shadow-lg)',
          color: 'var(--oc-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-3 px-6 py-4 border-b shrink-0"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{
                background: 'var(--oc-accent-soft)',
                color: 'var(--oc-accent)',
              }}
            >
              <Users className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[17px] font-bold tracking-[-0.4px] truncate">Team Settings</h2>
              <p className="text-[12px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
                {workspaceName}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="team-settings-close-btn"
            aria-label="Close Team Settings"
            onClick={onClose}
            className="oc-tactile w-8 h-8 rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5">
          {errorMessage && (
            <div
              data-testid="team-settings-error"
              role="alert"
              className="px-3.5 py-2.5 rounded-xl border text-[12px]"
              style={{
                background: 'var(--oc-danger-bg)',
                borderColor: 'var(--oc-danger)',
                color: 'var(--oc-danger)',
              }}
            >
              {errorMessage}
            </div>
          )}

          {isOwner && (
            <section className="space-y-2">
              <label
                htmlFor="team-settings-name-input"
                className="text-[12px] font-semibold block"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Team Name
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="team-settings-name-input"
                  data-testid="team-settings-name-input"
                  type="text"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className="flex-1 h-9 px-3 rounded-xl border text-[13px] outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                />
                <button
                  type="button"
                  data-testid="team-settings-rename-btn"
                  disabled={renaming || !renameDraft.trim() || renameDraft.trim() === workspaceName}
                  onClick={() => void handleRenameTeam()}
                  className="oc-tactile h-9 px-4 rounded-full text-[12px] font-semibold cursor-pointer disabled:opacity-45 transition-colors"
                  style={{
                    background: 'var(--oc-brand)',
                    color: '#ffffff',
                  }}
                >
                  Save
                </button>
              </div>
            </section>
          )}

          {isOwner && (
            <section
              data-testid="team-settings-invite-section"
              className="p-4 rounded-2xl space-y-3"
              style={{ background: 'var(--oc-surface-2)' }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Link2 className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
                  <span className="text-[12.5px] font-semibold">Reusable Invite Link</span>
                </div>
                <OcSelect
                  testId="team-invite-role-select"
                  ariaLabel="Invite role"
                  variant="compact"
                  value={inviteRole}
                  onChange={(val) => setInviteRole(val as 'editor' | 'viewer')}
                  options={[
                    { value: 'editor', label: 'Editor' },
                    { value: 'viewer', label: 'Viewer' },
                  ]}
                />
              </div>

              {activeInvite ? (
                <div className="flex items-center gap-2">
                  <code
                    data-testid="team-invite-url"
                    className="flex-1 px-3 py-2 rounded-xl border text-[11.5px] oc-font-mono truncate"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text-muted)',
                    }}
                  >
                    {`${window.location.origin}/invite/${activeInvite.token}`}
                  </code>
                  <button
                    type="button"
                    data-testid="team-invite-copy-btn"
                    onClick={() => void copyInviteUrl(activeInvite)}
                    className="oc-tactile h-8 px-3 rounded-xl border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    {copiedInviteId === activeInvite.id ? (
                      <Check className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedInviteId === activeInvite.id ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="team-invite-rotate-btn"
                    disabled={inviteBusy}
                    onClick={() => void handleCreateOrRotateInvite()}
                    className="oc-tactile h-8 px-3 rounded-xl border text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 hover:bg-[var(--oc-active)] transition-colors"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Rotate</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="team-invite-create-btn"
                  disabled={inviteBusy}
                  onClick={() => void handleCreateOrRotateInvite()}
                  className="oc-sky-cta h-8 px-3.5 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{inviteBusy ? 'Creating…' : 'Create & Copy Invite Link'}</span>
                </button>
              )}
            </section>
          )}

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-semibold" style={{ color: 'var(--oc-text-muted)' }}>
                Members ({members.length})
              </h3>
              <span
                className="text-[11px] inline-flex items-center gap-1"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                <Shield className="w-3 h-3" />
                <span>Your role: {role}</span>
              </span>
            </div>

            {loading ? (
              <p className="text-[12px] py-3" style={{ color: 'var(--oc-text-muted)' }}>
                Loading members…
              </p>
            ) : (
              <div
                className="rounded-2xl divide-y divide-[var(--oc-border)]"
                style={{ background: 'var(--oc-surface-2)' }}
              >
                {members.map((member) => {
                  const isSelf = member.userId === currentUserId;
                  return (
                    <div
                      key={member.userId}
                      data-testid={`team-member-row-${member.userId}`}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold truncate">
                          {member.name || member.email}
                          {isSelf ? ' (you)' : ''}
                        </div>
                        <div
                          className="text-[11px] truncate"
                          style={{ color: 'var(--oc-text-subtle)' }}
                        >
                          {member.email}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isOwner && !isSelf ? (
                          <>
                            <OcSelect
                              ariaLabel={`Role for ${member.name || member.email}`}
                              variant="compact"
                              value={member.role}
                              onChange={(val) =>
                                void handleRoleChange(member, val as 'editor' | 'viewer')
                              }
                              options={[
                                { value: 'editor', label: 'Editor' },
                                { value: 'viewer', label: 'Viewer' },
                              ]}
                            />
                            <button
                              type="button"
                              aria-label={`Remove ${member.name || member.email}`}
                              onClick={() => void handleRemoveMember(member)}
                              className="oc-tactile w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-danger-bg)] transition-colors"
                              style={{ color: 'var(--oc-danger)' }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <span
                            className="px-2.5 py-0.5 rounded-full text-[11px] font-medium capitalize"
                            style={{
                              background: 'var(--oc-surface)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            {member.role}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <div
          className="flex items-center justify-between gap-3 px-6 py-3.5 border-t shrink-0"
          style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-surface)' }}
        >
          <button
            type="button"
            data-testid="team-leave-btn"
            disabled={leavingOrDeleting}
            onClick={() => void handleLeaveTeam()}
            className="oc-tactile h-8 px-3.5 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 hover:bg-[var(--oc-active)] transition-colors"
            style={{
              background: 'var(--oc-surface-2)',
              color: 'var(--oc-text)',
            }}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Leave Team</span>
          </button>

          {isOwner &&
            (confirmDelete ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="oc-tactile h-8 px-3 rounded-full text-[12px] font-medium cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
                  style={{
                    background: 'var(--oc-surface-2)',
                    color: 'var(--oc-text-muted)',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="team-delete-confirm-btn"
                  disabled={leavingOrDeleting}
                  onClick={() => void handleDeleteTeam()}
                  className="oc-tactile h-8 px-3.5 rounded-full text-[12px] font-semibold cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--oc-danger)', color: '#ffffff' }}
                >
                  Confirm Delete Team
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="team-delete-btn"
                onClick={() => setConfirmDelete(true)}
                className="oc-tactile h-8 px-3.5 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 transition-opacity"
                style={{
                  background: 'var(--oc-danger-bg)',
                  color: 'var(--oc-danger)',
                }}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Team</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}
