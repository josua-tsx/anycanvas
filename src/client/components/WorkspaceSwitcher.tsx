import { useEffect, useRef, useState } from 'react';
import type { AuthState } from '../hooks/useAuth.js';
import { useRuntimeConfig } from '../hooks/useRuntimeConfig.js';
import * as api from '../lib/api.js';
import { TeamSettingsModal } from './TeamSettingsModal.js';

export function WorkspaceSwitcher({
  auth,
  variant = 'sidebar',
}: {
  auth: AuthState;
  variant?: 'sidebar' | 'pill' | 'menu';
}) {
  const { config } = useRuntimeConfig();
  const emailEnabled = config.invites?.emailEnabled === true;
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open && !creating) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setCreating(false);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setCreating(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, creating]);

  if (!auth.required || !auth.user || !auth.workspace || auth.workspace.kind === 'guest') {
    return null;
  }

  const personal = auth.workspaces.find((workspace) => workspace.kind === 'personal');
  const canCreateTeam = personal?.plan === 'pro';
  const active = auth.workspace;
  const isPill = variant === 'pill';

  const switchTo = async (workspaceId: string) => {
    if (workspaceId === active.id) {
      setOpen(false);
      return;
    }
    await api.switchWorkspace(workspaceId);
    await auth.refresh();
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={variant === 'menu' ? '' : 'relative'}>
      <button
        type="button"
        data-testid={variant === 'menu' ? 'account-workspace-switcher' : 'workspace-switcher'}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((value) => !value)}
        className={
          isPill
            ? 'h-7 max-w-[140px] px-2.5 rounded-full text-left text-[12px] font-medium truncate cursor-pointer'
            : 'w-full h-8 px-2.5 rounded-xl text-left text-[12px] font-medium truncate cursor-pointer'
        }
        style={{
          background: 'var(--oc-surface-2)',
          color: 'var(--oc-text)',
          border: '1px solid var(--oc-border)',
        }}
      >
        {active.name}
      </button>
      {(open || creating) && (
        <div
          className={
            isPill ? 'absolute left-0 top-9 w-56 z-50 space-y-1 shadow-lg' : 'mt-1 space-y-1'
          }
        >
          {open && (
            <div
              data-testid="workspace-switcher-menu"
              className="rounded-xl p-1.5 space-y-1"
              style={{ background: 'var(--oc-surface)', border: '1px solid var(--oc-border)' }}
            >
              {auth.workspaces.map((workspace) => (
                <button
                  key={workspace.id}
                  type="button"
                  data-testid={`workspace-option-${workspace.id}`}
                  onClick={() => void switchTo(workspace.id)}
                  className="w-full h-8 px-2 rounded-lg text-left text-[12px] cursor-pointer truncate"
                  style={{
                    background:
                      workspace.id === active.id ? 'var(--oc-accent-soft)' : 'transparent',
                    color: 'var(--oc-text)',
                  }}
                >
                  {workspace.name}
                  <span style={{ color: 'var(--oc-text-muted)' }}> · {workspace.role}</span>
                </button>
              ))}
              {canCreateTeam ? (
                <button
                  type="button"
                  data-testid="create-team-btn"
                  className="w-full h-8 px-2 rounded-lg text-left text-[12px] font-semibold cursor-pointer"
                  style={{ color: 'var(--oc-accent)' }}
                  onClick={() => setCreating(true)}
                >
                  Create team
                </button>
              ) : (
                <p
                  data-testid="workspace-upgrade-hint"
                  className="px-2 py-1 text-[11px] leading-snug"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  Upgrade to Pro to create a team workspace.
                </p>
              )}
              {active.kind === 'team' && (
                <button
                  type="button"
                  data-testid="open-team-settings"
                  className="w-full h-8 px-2 rounded-lg text-left text-[12px] cursor-pointer"
                  onClick={() => {
                    setOpen(false);
                    setSettingsOpen(true);
                  }}
                >
                  Team settings
                </button>
              )}
              {error && (
                <p className="px-2 text-[11px]" style={{ color: 'var(--oc-danger)' }}>
                  {error}
                </p>
              )}
            </div>
          )}
          {creating && (
            <form
              data-testid="create-team-dialog"
              className="flex items-center gap-1.5 rounded-xl p-1.5"
              style={{ background: 'var(--oc-surface)', border: '1px solid var(--oc-border)' }}
              onSubmit={(event) => {
                event.preventDefault();
                void api
                  .createTeamWorkspace(name.trim())
                  .then(() => auth.refresh())
                  .then(() => {
                    setName('');
                    setCreating(false);
                    setOpen(false);
                  })
                  .catch((err: unknown) =>
                    setError(err instanceof Error ? err.message : 'Could not create the team.'),
                  );
              }}
            >
              <input
                data-testid="create-team-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Team name"
                required
                className="h-8 flex-1 min-w-0 rounded-lg px-2 text-[12px]"
                style={{ background: 'var(--oc-surface-2)', border: '1px solid var(--oc-border)' }}
              />
              <button
                type="submit"
                data-testid="create-team-submit"
                className="h-8 px-2 rounded-lg text-[12px] font-semibold cursor-pointer"
              >
                Create
              </button>
            </form>
          )}
        </div>
      )}
      {settingsOpen && auth.user && (
        <TeamSettingsModal
          workspaceId={active.id}
          workspaceName={active.name}
          isOwner={auth.role === 'owner'}
          emailEnabled={emailEnabled}
          selfUserId={auth.user.id}
          onClose={() => setSettingsOpen(false)}
          onChanged={async () => {
            setSettingsOpen(false);
            await auth.refresh();
          }}
        />
      )}
    </div>
  );
}
