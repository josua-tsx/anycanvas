import {
  Check,
  ChevronDown,
  Copy,
  Link2,
  Mail,
  MoreHorizontal,
  Pencil,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { WorkspaceInvite, WorkspaceMember } from '../../../shared/types.js';
import { useAnimatedPresence } from '../../hooks/useAnimatedPresence.js';
import * as api from '../../lib/api.js';
import { workspaceInitials } from '../../lib/workspace-gallery.js';
import { ConfirmDialog } from '../ConfirmDialog.js';

export interface WorkspaceMembersViewProps {
  workspaceId: string;
  workspaceName: string;
  isOwner: boolean;
  selfUserId: string;
  invitesNonce: number;
  onOpenInviteModal: () => void;
  onWorkspaceChanged: () => Promise<void>;
  onLeftWorkspace: () => Promise<void>;
}

type PendingAction =
  | {
      kind: 'role';
      member: WorkspaceMember;
      nextRole: 'editor' | 'viewer';
    }
  | {
      kind: 'remove';
      member: WorkspaceMember;
    }
  | {
      kind: 'revoke';
      invite: WorkspaceInvite;
    }
  | {
      kind: 'leave';
    }
  | {
      kind: 'delete-workspace';
    };

export function WorkspaceMembersView({
  workspaceId,
  workspaceName,
  isOwner,
  selfUserId,
  invitesNonce,
  onOpenInviteModal,
  onWorkspaceChanged,
  onLeftWorkspace,
}: WorkspaceMembersViewProps) {
  const [tab, setTab] = useState<'people' | 'invites'>('people');
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openRolePickerUserId, setOpenRolePickerUserId] = useState<string | null>(null);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState(workspaceName);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const renamePresence = useAnimatedPresence(renameOpen, 165);

  const handleCopyInviteLink = async (invite: WorkspaceInvite) => {
    const url = `${window.location.origin}/invite/${invite.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInviteId(invite.id);
      window.setTimeout(() => {
        setCopiedInviteId((prev) => (prev === invite.id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [memberRows, inviteRows] = await Promise.all([
        api.listWorkspaceMembers(workspaceId),
        isOwner ? api.listWorkspaceInvites(workspaceId) : Promise.resolve([]),
      ]);
      setMembers(memberRows);
      setInvites(inviteRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load workspace members.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, isOwner]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: invitesNonce triggers refresh after invite creation
  useEffect(() => {
    void loadData();
  }, [loadData, invitesNonce]);

  useEffect(() => {
    if (!isOwner && tab === 'invites') {
      setTab('people');
    }
  }, [isOwner, tab]);

  useEffect(() => {
    if (!openRolePickerUserId && !settingsMenuOpen) {
      return;
    }
    const onPointerDown = () => {
      setOpenRolePickerUserId(null);
      setSettingsMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [openRolePickerUserId, settingsMenuOpen]);

  const executePendingAction = async () => {
    if (!pendingAction || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (pendingAction.kind === 'role') {
        await api.updateWorkspaceMemberRole(
          workspaceId,
          pendingAction.member.userId,
          pendingAction.nextRole,
        );
        await loadData();
      } else if (pendingAction.kind === 'remove') {
        await api.removeWorkspaceMember(workspaceId, pendingAction.member.userId);
        await loadData();
        await onWorkspaceChanged();
      } else if (pendingAction.kind === 'revoke') {
        await api.revokeWorkspaceInvite(workspaceId, pendingAction.invite.id);
        await loadData();
      } else if (pendingAction.kind === 'leave') {
        await api.leaveWorkspace(workspaceId);
        await onLeftWorkspace();
      } else if (pendingAction.kind === 'delete-workspace') {
        await api.deleteTeamWorkspace(workspaceId);
        await onLeftWorkspace();
      }
      setPendingAction(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
      setPendingAction(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = renameValue.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.renameTeamWorkspace(workspaceId, trimmed);
      await onWorkspaceChanged();
      setRenameOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmProps = (() => {
    if (!pendingAction) {
      return null;
    }
    if (pendingAction.kind === 'role') {
      const toViewer = pendingAction.nextRole === 'viewer';
      return {
        title: `Make ${pendingAction.member.name} ${toViewer ? 'a viewer' : 'an editor'}?`,
        description: toViewer
          ? 'They can still view and comment on every board. They lose editing access and their workspace agent tokens will be revoked.'
          : `They will be able to create, edit, and share all boards in ${workspaceName} and connect agents.`,
        confirmLabel: 'Change role',
        destructive: toViewer,
      };
    }
    if (pendingAction.kind === 'remove') {
      return {
        title: `Remove ${pendingAction.member.name}?`,
        description: `They will lose access to all boards in ${workspaceName}. Their workspace agent tokens will be revoked. Their contributions will stay.`,
        confirmLabel: 'Remove member',
        destructive: true,
      };
    }
    if (pendingAction.kind === 'revoke') {
      const isEmail = Boolean(pendingAction.invite.invitedEmail);
      return {
        title: isEmail ? 'Revoke invitation?' : `Revoke ${pendingAction.invite.role} link?`,
        description: isEmail
          ? `${pendingAction.invite.invitedEmail} will no longer be able to join with this invitation.`
          : 'Nobody else can join with this link. Existing members keep their access.',
        confirmLabel: 'Revoke',
        destructive: true,
      };
    }
    if (pendingAction.kind === 'leave') {
      return {
        title: `Leave ${workspaceName}?`,
        description: 'You will lose access to all boards in this workspace and return to Personal.',
        confirmLabel: 'Leave team',
        destructive: true,
      };
    }
    return {
      title: `Delete ${workspaceName}?`,
      description:
        'All boards, screens, and team invitations in this workspace will be permanently deleted.',
      confirmLabel: 'Delete workspace',
      destructive: true,
    };
  })();

  return (
    <div data-testid="workspace-members-view" className="flex-1 min-w-0 flex flex-col h-full">
      <header
        className="px-4 sm:px-7 py-3.5 border-b flex items-center justify-between gap-3 shrink-0"
        style={{ borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center gap-2 text-[13px] min-w-0">
          <span className="font-medium truncate" style={{ color: 'var(--oc-text-muted)' }}>
            {workspaceName}
          </span>
          <span style={{ color: 'var(--oc-text-subtle)' }}>/</span>
          <span className="font-semibold">Members</span>
        </div>

        <div className="flex items-center gap-2">
          {isOwner ? (
            <>
              <button
                type="button"
                data-testid="members-invite-btn"
                onClick={onOpenInviteModal}
                className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Invite teammates</span>
              </button>

              <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  data-testid="workspace-settings-menu-btn"
                  aria-label="Workspace settings"
                  aria-expanded={settingsMenuOpen}
                  onClick={() => setSettingsMenuOpen((v) => !v)}
                  className="w-8 h-8 rounded-xl border inline-flex items-center justify-center cursor-pointer"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text-muted)',
                  }}
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {settingsMenuOpen && (
                  <div
                    data-testid="workspace-settings-menu"
                    className="absolute right-0 top-9 w-48 rounded-xl p-1 z-30 shadow-lg border"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border-strong)',
                    }}
                  >
                    <button
                      type="button"
                      data-testid="workspace-rename-btn"
                      onClick={() => {
                        setSettingsMenuOpen(false);
                        setRenameValue(workspaceName);
                        setRenameOpen(true);
                      }}
                      className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer hover:bg-white/[0.04]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Rename workspace</span>
                    </button>
                    <button
                      type="button"
                      data-testid="workspace-delete-btn"
                      onClick={() => {
                        setSettingsMenuOpen(false);
                        setPendingAction({ kind: 'delete-workspace' });
                      }}
                      className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer hover:bg-white/[0.04]"
                      style={{ color: 'var(--oc-danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete workspace…</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              data-testid="leave-team-btn"
              onClick={() => setPendingAction({ kind: 'leave' })}
              className="h-8 px-3 rounded-xl text-[12.5px] font-medium border cursor-pointer"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-danger)',
              }}
            >
              Leave team
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 py-6 space-y-5 max-w-3xl">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Members</h1>
          <p className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
            Everyone here has access to all boards in {workspaceName}.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Members sections"
          className="flex items-center gap-6 border-b"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <button
            type="button"
            role="tab"
            data-testid="members-tab-people"
            aria-selected={tab === 'people'}
            onClick={() => setTab('people')}
            className="relative pb-2.5 text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer transition-colors"
            style={{
              color: tab === 'people' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              fontWeight: tab === 'people' ? 600 : 500,
            }}
          >
            <span>People</span>
            <span
              className="px-1.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums"
              style={{
                background: tab === 'people' ? 'var(--oc-soft)' : 'var(--oc-surface-2)',
                color: tab === 'people' ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
              }}
            >
              {members.length}
            </span>
            {tab === 'people' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 -bottom-px h-[2px] rounded-full"
                style={{ background: 'var(--oc-accent)' }}
              />
            )}
          </button>

          {isOwner && (
            <button
              type="button"
              role="tab"
              data-testid="members-tab-invites"
              aria-selected={tab === 'invites'}
              onClick={() => setTab('invites')}
              className="relative pb-2.5 text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer transition-colors"
              style={{
                color: tab === 'invites' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                fontWeight: tab === 'invites' ? 600 : 500,
              }}
            >
              <span>Invitations</span>
              <span
                className="px-1.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums"
                style={{
                  background: tab === 'invites' ? 'var(--oc-soft)' : 'var(--oc-surface-2)',
                  color: tab === 'invites' ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                }}
              >
                {invites.length}
              </span>
              {tab === 'invites' && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-px h-[2px] rounded-full"
                  style={{ background: 'var(--oc-accent)' }}
                />
              )}
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="text-[12.5px]" style={{ color: 'var(--oc-danger)' }}>
            {error}
          </p>
        )}

        {loading ? (
          <p className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
            Loading members…
          </p>
        ) : tab === 'people' ? (
          <div
            data-testid="members-people-list"
            className="rounded-2xl border divide-y divide-[var(--oc-border)]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
            }}
          >
            {members.map((member) => {
              const isSelf = member.userId === selfUserId;
              const canManageRow = isOwner && !isSelf && member.role !== 'owner';
              const pickerOpen = openRolePickerUserId === member.userId;

              return (
                <div
                  key={member.userId}
                  data-testid={`member-row-${member.userId}`}
                  className="px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-8 h-8 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0"
                      style={{
                        background: 'var(--oc-accent-soft)',
                        color: 'var(--oc-accent)',
                      }}
                    >
                      {workspaceInitials(member.name)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium truncate flex items-center gap-1.5">
                        <span className="truncate">{member.name}</span>
                        {isSelf && (
                          <span
                            className="px-1.5 py-0.5 rounded-md text-[10.5px] font-medium shrink-0"
                            style={{
                              background: 'var(--oc-surface-2)',
                              color: 'var(--oc-text-muted)',
                            }}
                          >
                            you
                          </span>
                        )}
                      </div>
                      {member.email && (
                        <div
                          className="text-[12px] truncate"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          {member.email}
                        </div>
                      )}
                    </div>
                  </div>

                  {canManageRow ? (
                    <div className="relative shrink-0" onPointerDown={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        data-testid={`member-role-btn-${member.userId}`}
                        aria-expanded={pickerOpen}
                        onClick={() => setOpenRolePickerUserId(pickerOpen ? null : member.userId)}
                        className="h-8 px-2.5 rounded-xl text-[12px] font-medium border inline-flex items-center gap-1.5 cursor-pointer capitalize"
                        style={{
                          background: 'var(--oc-surface-2)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      >
                        <span>{member.role}</span>
                        <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                      </button>

                      {pickerOpen && (
                        <div
                          data-testid={`member-role-menu-${member.userId}`}
                          className="absolute right-0 top-9 w-64 rounded-2xl p-1.5 z-30 shadow-xl border space-y-1"
                          style={{
                            background: 'var(--oc-surface)',
                            borderColor: 'var(--oc-border-strong)',
                          }}
                        >
                          {(['editor', 'viewer'] as const).map((option) => (
                            <button
                              key={option}
                              type="button"
                              data-testid={`member-set-role-${option}-${member.userId}`}
                              onClick={() => {
                                setOpenRolePickerUserId(null);
                                if (member.role === option) {
                                  return;
                                }
                                setPendingAction({ kind: 'role', member, nextRole: option });
                              }}
                              className="w-full px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer hover:bg-white/[0.04]"
                            >
                              <div>
                                <div className="text-[12.5px] font-semibold capitalize">
                                  {option}
                                </div>
                                <div
                                  className="text-[11px]"
                                  style={{ color: 'var(--oc-text-muted)' }}
                                >
                                  {option === 'editor'
                                    ? 'Edit boards, share them, and use agents.'
                                    : 'View boards, comment, and export handoffs.'}
                                </div>
                              </div>
                              {member.role === option && (
                                <Check
                                  className="w-3.5 h-3.5 shrink-0"
                                  style={{ color: 'var(--oc-accent)' }}
                                />
                              )}
                            </button>
                          ))}
                          <div
                            className="pt-1 border-t"
                            style={{ borderColor: 'var(--oc-border)' }}
                          >
                            <button
                              type="button"
                              data-testid={`member-remove-${member.userId}`}
                              onClick={() => {
                                setOpenRolePickerUserId(null);
                                setPendingAction({ kind: 'remove', member });
                              }}
                              className="w-full h-8 px-2.5 rounded-xl text-left text-[12px] font-medium cursor-pointer hover:bg-white/[0.04]"
                              style={{ color: 'var(--oc-danger)' }}
                            >
                              Remove from workspace
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <span
                      className="px-2.5 py-1 rounded-lg text-[12px] font-medium capitalize shrink-0 border"
                      style={
                        member.role === 'owner'
                          ? {
                              background: 'var(--oc-soft)',
                              borderColor: 'color-mix(in srgb, var(--oc-accent) 22%, transparent)',
                              color: 'var(--oc-accent)',
                            }
                          : {
                              background: 'var(--oc-surface-2)',
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }
                      }
                    >
                      {member.role}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : invites.length === 0 ? (
          <div
            data-testid="members-invites-empty"
            className="rounded-2xl border p-8 text-center space-y-3"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
            }}
          >
            <div
              className="w-10 h-10 rounded-2xl mx-auto flex items-center justify-center border"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              <Link2 className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <div className="text-[14px] font-semibold">No active invitations</div>
              <p className="text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                Create a reusable invite link or send an email invite to add teammates.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenInviteModal}
              className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Invite teammates</span>
            </button>
          </div>
        ) : (
          <div
            data-testid="members-invites-list"
            className="rounded-2xl border divide-y divide-[var(--oc-border)]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
            }}
          >
            {invites.map((invite) => {
              const isEmail = Boolean(invite.invitedEmail);
              const label =
                invite.invitedEmail ?? `${invite.role === 'editor' ? 'Editor' : 'Viewer'} link`;
              const isCopied = copiedInviteId === invite.id;
              const expiresLabel = new Date(invite.expiresAt).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              });
              const usesLabel = invite.usesCount === 1 ? '1 joined' : `${invite.usesCount} joined`;

              return (
                <div
                  key={invite.id}
                  data-testid={`invite-row-${invite.id}`}
                  className="px-4 py-3.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-9 h-9 rounded-xl border inline-flex items-center justify-center shrink-0"
                      style={
                        isEmail
                          ? {
                              background: 'var(--oc-surface-2)',
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }
                          : {
                              background: 'var(--oc-soft)',
                              borderColor: 'color-mix(in srgb, var(--oc-accent) 20%, transparent)',
                              color: 'var(--oc-accent)',
                            }
                      }
                    >
                      {isEmail ? <Mail className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13.5px] font-medium truncate">{label}</span>
                        <span
                          className="px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border shrink-0"
                          style={{
                            background: 'var(--oc-surface-2)',
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text-muted)',
                          }}
                        >
                          {invite.role}
                        </span>
                      </div>
                      <div className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                        {isEmail ? 'Single-use email invite' : `Reusable link · ${usesLabel}`} ·{' '}
                        Expires {expiresLabel}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid={`invite-copy-${invite.id}`}
                      onClick={() => void handleCopyInviteLink(invite)}
                      className="h-8 px-2.5 rounded-xl text-[12px] font-medium border inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--oc-orb)]"
                      style={{
                        background: 'var(--oc-surface-2)',
                        borderColor: 'var(--oc-border)',
                        color: isCopied ? 'var(--oc-success)' : 'var(--oc-text)',
                      }}
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy link</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid={`invite-revoke-${invite.id}`}
                      onClick={() => setPendingAction({ kind: 'revoke', invite })}
                      className="h-8 px-2.5 rounded-xl text-[12px] font-medium border cursor-pointer hover:bg-[var(--oc-orb)]"
                      style={{
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-danger)',
                      }}
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Rename Workspace Dialog */}
      {renamePresence.mounted && (
        <div
          data-state={renamePresence.state}
          className="oc-backdrop fixed inset-0 z-[97] flex items-center justify-center p-4 backdrop-blur-[4px]"
          style={{ background: 'var(--oc-veil)' }}
          onPointerDown={() => setRenameOpen(false)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Rename workspace"
            data-testid="workspace-rename-dialog"
            data-state={renamePresence.state}
            onPointerDown={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleRenameSubmit(e)}
            className="oc-modal-surface w-full max-w-sm rounded-2xl p-5 space-y-4 border shadow-xl"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <h2 className="text-[16px] font-semibold">Rename workspace</h2>
            <input
              type="text"
              data-testid="workspace-rename-input"
              aria-label="Workspace name"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={80}
              required
              autoFocus
              className="w-full h-9 rounded-xl px-3 text-[13px] border outline-none"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameOpen(false)}
                className="h-8 px-3 rounded-xl text-[12.5px] font-medium border cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="workspace-rename-submit"
                disabled={submitting || !renameValue.trim()}
                className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmProps && (
        <ConfirmDialog
          title={confirmProps.title}
          description={confirmProps.description}
          confirmLabel={confirmProps.confirmLabel}
          destructive={confirmProps.destructive}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => void executePendingAction()}
        />
      )}
    </div>
  );
}
