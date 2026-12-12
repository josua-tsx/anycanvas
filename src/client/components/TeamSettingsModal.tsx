import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { WorkspaceMember } from '../../shared/types.js';
import * as api from '../lib/api.js';

export function TeamSettingsModal({
  workspaceId,
  workspaceName,
  isOwner,
  emailEnabled,
  selfUserId,
  onClose,
  onChanged,
}: {
  workspaceId: string;
  workspaceName: string;
  isOwner: boolean;
  emailEnabled: boolean;
  selfUserId: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [copied, setCopied] = useState(false);

  const reload = () => api.listWorkspaceMembers(workspaceId).then(setMembers);

  useEffect(() => {
    let cancelled = false;
    void api
      .listWorkspaceMembers(workspaceId)
      .then((next) => {
        if (!cancelled) {
          setMembers(next);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load members.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-6"
      style={{ background: 'rgba(0,0,0,0.35)' }}
      onPointerDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Team settings"
        data-testid="team-settings-modal"
        className="w-full max-w-md rounded-2xl p-4 space-y-4"
        style={{
          background: 'var(--oc-surface)',
          color: 'var(--oc-text)',
          border: '1px solid var(--oc-border)',
        }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold">Team settings</h2>
            <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
              {workspaceName}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-[12px] cursor-pointer">
            Close
          </button>
        </div>

        {error && (
          <p className="text-[12px]" style={{ color: 'var(--oc-danger)' }}>
            {error}
          </p>
        )}

        <ul className="space-y-2" data-testid="team-member-list">
          {members.map((member) => (
            <li key={member.userId} className="flex items-center justify-between gap-2 text-[12px]">
              <span className="truncate">
                {member.name}
                <span style={{ color: 'var(--oc-text-muted)' }}> · {member.role}</span>
              </span>
              {isOwner && member.userId !== selfUserId && member.role !== 'owner' && (
                <span className="inline-flex items-center gap-1 shrink-0">
                  <select
                    data-testid={`member-role-${member.userId}`}
                    aria-label={`Role for ${member.name}`}
                    value={member.role}
                    onChange={(event) => {
                      const role = event.target.value === 'viewer' ? 'viewer' : 'editor';
                      void api
                        .updateWorkspaceMemberRole(workspaceId, member.userId, role)
                        .then(reload)
                        .catch((err: unknown) =>
                          setError(err instanceof Error ? err.message : 'Could not update role.'),
                        );
                    }}
                    className="h-7 rounded-lg px-1 text-[11px]"
                    style={{
                      background: 'var(--oc-surface-2)',
                      border: '1px solid var(--oc-border)',
                    }}
                  >
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button
                    type="button"
                    data-testid={`member-remove-${member.userId}`}
                    className="h-7 px-2 rounded-lg cursor-pointer"
                    style={{ color: 'var(--oc-danger)', border: '1px solid var(--oc-border)' }}
                    onClick={() => {
                      void api
                        .removeWorkspaceMember(workspaceId, member.userId)
                        .then(reload)
                        .catch((err: unknown) =>
                          setError(err instanceof Error ? err.message : 'Could not remove member.'),
                        );
                    }}
                  >
                    Remove
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>

        {isOwner ? (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-[12px]">
              Invite as
              <select
                data-testid="invite-role"
                value={inviteRole}
                onChange={(event) =>
                  setInviteRole(event.target.value === 'viewer' ? 'viewer' : 'editor')
                }
                className="h-8 rounded-lg px-1"
                style={{ background: 'var(--oc-surface-2)', border: '1px solid var(--oc-border)' }}
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
            </label>
            <button
              type="button"
              data-testid="copy-invite-link"
              className="h-8 px-3 rounded-xl text-[12px] font-semibold cursor-pointer"
              style={{ background: 'var(--oc-surface-2)', border: '1px solid var(--oc-border)' }}
              onClick={() => {
                void api
                  .createWorkspaceInvite(workspaceId, { role: inviteRole })
                  .then(async (created) => {
                    try {
                      await navigator.clipboard.writeText(created.inviteUrl);
                    } catch {
                      // The invite exists even when the browser blocks clipboard writes.
                    }
                    setCopied(true);
                  })
                  .catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : 'Could not create invite.'),
                  );
              }}
            >
              {copied ? 'Invite link copied' : 'Copy invite link'}
            </button>
            {emailEnabled && (
              <form
                className="flex items-center gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void api
                    .createWorkspaceInvite(workspaceId, { role: inviteRole, email })
                    .then(() => setEmail(''))
                    .catch((err: unknown) =>
                      setError(err instanceof Error ? err.message : 'Could not send invite.'),
                    );
                }}
              >
                <input
                  data-testid="invite-email-input"
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="teammate@studio.com"
                  className="h-8 flex-1 min-w-0 rounded-lg px-2 text-[12px]"
                  style={{
                    background: 'var(--oc-surface-2)',
                    border: '1px solid var(--oc-border)',
                  }}
                />
                <button
                  type="submit"
                  data-testid="invite-email-send"
                  className="h-8 px-2.5 rounded-lg text-[12px] cursor-pointer"
                >
                  Send
                </button>
              </form>
            )}
          </div>
        ) : (
          <button
            type="button"
            data-testid="leave-team-btn"
            className="h-8 px-3 rounded-xl text-[12px] font-semibold cursor-pointer"
            style={{ color: 'var(--oc-danger)', border: '1px solid var(--oc-border)' }}
            onClick={() => {
              void api
                .leaveWorkspace(workspaceId)
                .then(() => onChanged())
                .catch((err: unknown) =>
                  setError(err instanceof Error ? err.message : 'Could not leave the team.'),
                );
            }}
          >
            Leave team
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
