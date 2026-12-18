import { Check, ChevronDown, Plus, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { AuthState } from '../hooks/useAuth.js';
import * as api from '../lib/api.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';
import { workspaceInitials } from '../lib/workspace-gallery.js';
import { shouldShowTeamChrome } from './workspace/TeamSettingsModal.js';

export interface WorkspaceSwitcherProps {
  auth: AuthState;
  variant?: 'sidebar' | 'pill' | 'v5-link';
  maxTeamsPerOwner?: number;
  onOpenCreateTeam?: (trigger?: HTMLElement | null) => void;
  onOpenMembers?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
}

export function WorkspaceSwitcher({
  auth,
  variant = 'sidebar',
  maxTeamsPerOwner = 5,
  onOpenCreateTeam,
  onOpenMembers,
  open: controlledOpen,
  onOpenChange,
  floatingMenuId = 'sidebar-workspace',
}: WorkspaceSwitcherProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(open) : next;
    if (onOpenChange) {
      onOpenChange(resolved);
    } else {
      setInternalOpen(resolved);
    }
  };
  const isControlled = controlledOpen !== undefined;
  const menuPresence = useAnimatedPresence(open, 140);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; width: number } | null>(null);

  const updateMenuPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width));
    const maxLeft = Math.max(12, window.innerWidth - width - 12);
    setMenuPos({
      left: Math.min(Math.max(12, Math.round(rect.left)), maxLeft),
      top: Math.round(rect.bottom + 6),
      width,
    });
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    updateMenuPosition();
    window.addEventListener('resize', updateMenuPosition);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isControlled) {
        event.preventDefault();
        setInternalOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const items = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
        );
        if (items.length === 0) {
          return;
        }
        event.preventDefault();
        const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const nextIndex = (currentIndex + delta + items.length) % items.length;
        items[nextIndex]?.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !isControlled &&
        rootRef.current &&
        !rootRef.current.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setInternalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    if (!isControlled) {
      window.addEventListener('pointerdown', onPointerDown);
    }
    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('keydown', onKeyDown);
      if (!isControlled) {
        window.removeEventListener('pointerdown', onPointerDown);
      }
    };
  }, [open, isControlled, updateMenuPosition]);

  const teamCount = (auth.workspaces ?? []).filter((w) => w.kind === 'team').length;
  const showTeamChrome = shouldShowTeamChrome({
    isCloud: auth.required && Boolean(auth.user) && auth.workspace?.kind !== 'guest',
    workspaceKind: auth.workspace?.kind,
    teamCount,
  });
  if (
    !showTeamChrome ||
    !auth.required ||
    !auth.user ||
    !auth.workspace ||
    auth.workspace.kind === 'guest'
  ) {
    return null;
  }

  const personal = auth.workspaces.find((workspace) => workspace.kind === 'personal');
  const isProPersonal = personal?.plan === 'pro';
  const ownedTeamCount = auth.workspaces.filter(
    (workspace) => workspace.kind === 'team' && workspace.role === 'owner',
  ).length;
  const teamCapReached = isProPersonal && ownedTeamCount >= maxTeamsPerOwner;
  const active = auth.workspace;
  const isPill = variant === 'pill';
  const isV5Link = variant === 'v5-link';

  const switchTo = async (workspaceId: string) => {
    if (workspaceId === active.id) {
      setOpen(false);
      return;
    }
    setError(null);
    try {
      await api.switchWorkspace(workspaceId);
      await auth.refresh();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch workspace.');
    }
  };

  return (
    <div ref={rootRef} data-floating-menu={floatingMenuId} className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="workspace-switcher"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((value) => !value)}
        className={
          isV5Link
            ? 'inline-flex items-center gap-1.5 text-left text-[12px] font-medium cursor-pointer rounded-lg px-1.5 py-1 hover:bg-[var(--oc-active)] transition-colors min-w-0'
            : isPill
              ? 'h-8 max-w-[168px] px-2.5 rounded-full inline-flex items-center gap-1.5 text-left text-[12px] font-medium cursor-pointer hover:bg-[var(--oc-active)] transition-colors'
              : 'w-full h-8 px-2.5 rounded-xl flex items-center justify-between gap-2 text-left text-[12px] font-medium cursor-pointer'
        }
        style={
          isV5Link
            ? { color: 'var(--oc-text-muted)' }
            : isPill
              ? {
                  color: 'var(--oc-text-muted)',
                  background: open ? 'var(--oc-active)' : undefined,
                }
              : {
                  background: 'var(--oc-surface-2)',
                  color: 'var(--oc-text)',
                  border: '1px solid var(--oc-border)',
                }
        }
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {!isPill && !isV5Link && (
            <span
              className="w-4 h-4 rounded text-[9px] font-bold inline-flex items-center justify-center shrink-0"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              {workspaceInitials(active.name)}
            </span>
          )}
          <span className="truncate">{active.name}</span>
        </span>
        <ChevronDown
          className={`w-3 h-3 shrink-0 opacity-70 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {menuPresence.mounted &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-testid="workspace-switcher-menu"
            data-state={menuPresence.state}
            data-origin="top-left"
            data-floating-menu={floatingMenuId}
            onPointerDown={(e) => e.stopPropagation()}
            className="oc-glass-panel oc-popover-surface oc-menu-frosted oc-menu-cascade fixed z-[90] rounded-2xl p-1.5 space-y-1 border select-none"
            style={{
              left: `${menuPos.left}px`,
              top: `${menuPos.top}px`,
              width: `${menuPos.width}px`,
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <div
              className="px-2 py-1 text-[11px] font-semibold"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              Switch workspace
            </div>

            {auth.workspaces.map((workspace) => {
              const isCurrent = workspace.id === active.id;
              const meta =
                workspace.kind === 'team'
                  ? `${workspace.role} · ${workspace.memberCount} ${workspace.memberCount === 1 ? 'member' : 'members'}`
                  : 'Personal';
              return (
                <button
                  key={workspace.id}
                  type="button"
                  role="menuitem"
                  aria-current={isCurrent ? 'true' : undefined}
                  data-testid={`workspace-option-${workspace.id}`}
                  onClick={() => void switchTo(workspace.id)}
                  className="w-full px-2 py-1.5 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                  style={{
                    background: isCurrent ? 'var(--oc-accent-soft)' : 'transparent',
                    color: 'var(--oc-text)',
                  }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-medium truncate">
                      {workspace.name}
                    </span>
                    <span
                      className="block text-[10.5px] capitalize truncate"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      {meta}
                    </span>
                  </span>
                  {isCurrent && (
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
                  )}
                </button>
              );
            })}

            {active.kind === 'team' && onOpenMembers && (
              <div className="pt-1 border-t" style={{ borderColor: 'var(--oc-border)' }}>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="open-team-members"
                  onClick={() => {
                    setOpen(false);
                    onOpenMembers();
                  }}
                  className="w-full h-8 px-2 rounded-xl text-left text-[12px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <Users className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
                  <span>Manage members</span>
                </button>
              </div>
            )}

            <div className="pt-1 border-t" style={{ borderColor: 'var(--oc-border)' }}>
              {isProPersonal ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={teamCapReached ? 'create-team-cap-reached' : 'create-team-btn'}
                  disabled={teamCapReached}
                  onClick={() => {
                    setOpen(false);
                    onOpenCreateTeam?.(triggerRef.current);
                  }}
                  className="w-full h-8 px-2 rounded-xl text-left text-[12px] font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[var(--oc-active)]"
                  style={{ color: teamCapReached ? 'var(--oc-text-muted)' : 'var(--oc-accent)' }}
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {teamCapReached
                      ? `${ownedTeamCount} of ${maxTeamsPerOwner} teams owned`
                      : 'Create team workspace'}
                  </span>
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
            </div>

            {error && (
              <p
                role="alert"
                className="px-2 py-1 text-[11px]"
                style={{ color: 'var(--oc-danger)' }}
              >
                {error}
              </p>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
