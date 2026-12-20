import { KeyRound, LifeBuoy, LogOut, Plus, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  AuthUser,
  AuthWorkspace,
  LatestPaymentSubmission,
  WorkspaceUsage,
} from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';
import { WorkspacePlanUsageSection } from './WorkspacePlanUsageSection.js';

export interface AccountMenuProps {
  user: AuthUser;
  workspace?: AuthWorkspace | null;
  usage: WorkspaceUsage | null;
  proUpgradeUrl?: string | null;
  proExpiresAt?: string | null;
  latestPaymentSubmission?: LatestPaymentSubmission | null;
  chromiumVisionEnabled?: boolean;
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens: () => void;
  onOpenCreateTeam?: () => void;
  onOpenHelpFeedback?: () => void;
  onLogout: () => Promise<void>;
  canManageTokens?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
}

export function AccountMenu({
  user,
  workspace,
  usage,
  proUpgradeUrl = null,
  proExpiresAt = null,
  latestPaymentSubmission = null,
  chromiumVisionEnabled = false,
  onOpenPreferences,
  onOpenAgentTokens,
  onOpenCreateTeam,
  onOpenHelpFeedback,
  onLogout,
  canManageTokens = true,
  open: controlledOpen,
  onOpenChange,
  floatingMenuId = 'topbar-account',
}: AccountMenuProps) {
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
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plan = workspace?.plan === 'pro' ? 'pro' : 'free';

  useEffect(() => {
    if (!open || isControlled) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setInternalOpen(false);
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    return () => window.removeEventListener('pointerdown', handlePointerDown);
  }, [open, isControlled]);

  const initial = (user.name.trim()[0] ?? user.email?.[0] ?? 'U').toUpperCase();

  return (
    <div ref={containerRef} data-floating-menu={floatingMenuId} className="relative">
      <button
        type="button"
        data-testid="account-menu-btn"
        aria-label={`Account (${user.name})`}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="w-[30px] h-[30px] mx-0.5 rounded-full text-[12px] font-bold inline-flex items-center justify-center cursor-pointer transition-opacity hover:opacity-90"
        style={{
          background: 'var(--oc-soft)',
          color: 'var(--oc-accent)',
        }}
      >
        <span>{initial}</span>
        <span className="sr-only">{user.name}</span>
      </button>

      {menuPresence.mounted && (
        <div
          data-testid="account-menu-popover"
          data-state={menuPresence.state}
          data-origin="top-right"
          className="oc-glass-panel oc-popover-surface oc-menu-frosted absolute right-0 top-10 w-64 rounded-2xl p-3 z-50 space-y-3"
          style={{
            border: '1px solid var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <div
            className="space-y-0.5 pb-2.5"
            style={{ borderBottom: '1px solid var(--oc-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[13px] font-semibold truncate">{user.name}</div>
              <span
                data-testid="account-plan-badge"
                className="px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
                style={{
                  background: plan === 'pro' ? 'var(--oc-accent-soft)' : 'var(--oc-surface-2)',
                  color: plan === 'pro' ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                {plan === 'pro' ? 'Pro' : 'Free'}
              </span>
            </div>
            {user.email && (
              <div className="text-[11.5px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
                {user.email}
              </div>
            )}
          </div>

          <WorkspacePlanUsageSection
            plan={plan}
            workspace={workspace}
            userId={user.id}
            usage={usage}
            proUpgradeUrl={proUpgradeUrl}
            proExpiresAt={proExpiresAt}
            latestPaymentSubmission={latestPaymentSubmission}
            chromiumVisionEnabled={chromiumVisionEnabled}
            testIdPrefix="account"
            upgradeButtonTestId="account-upgrade-pro-btn"
          />

          <div className="oc-menu-cascade flex flex-col gap-1">
            {onOpenPreferences && (
              <button
                type="button"
                data-testid="account-menu-preferences-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenPreferences('appearance');
                }}
                className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors"
                style={{ color: 'var(--oc-text)' }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Preferences</span>
              </button>
            )}

            {onOpenCreateTeam && (
              <button
                type="button"
                data-testid="account-menu-create-team-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenCreateTeam();
                }}
                className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors"
                style={{ color: 'var(--oc-text)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Team</span>
              </button>
            )}

            {canManageTokens && (
              <button
                type="button"
                data-testid="account-menu-tokens-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenAgentTokens();
                }}
                className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors"
                style={{ color: 'var(--oc-text)' }}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Access tokens</span>
              </button>
            )}

            {onOpenHelpFeedback && (
              <button
                type="button"
                data-testid="account-menu-help-feedback-btn"
                onClick={() => {
                  setOpen(false);
                  onOpenHelpFeedback();
                }}
                className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors"
                style={{ color: 'var(--oc-text)' }}
              >
                <LifeBuoy className="w-3.5 h-3.5" />
                <span>Help &amp; Feedback</span>
              </button>
            )}

            <button
              type="button"
              data-testid="account-menu-logout-btn"
              disabled={signingOut}
              onClick={async () => {
                setSigningOut(true);
                try {
                  setOpen(false);
                  await onLogout();
                } finally {
                  setSigningOut(false);
                }
              }}
              className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
              style={{ color: 'var(--oc-danger)' }}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
