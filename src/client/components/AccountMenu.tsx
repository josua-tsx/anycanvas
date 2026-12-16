import { ExternalLink, KeyRound, LogOut, Plus, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AuthUser, AuthWorkspace, WorkspaceUsage } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';

export interface AccountMenuProps {
  user: AuthUser;
  workspace?: AuthWorkspace | null;
  usage: WorkspaceUsage | null;
  proUpgradeUrl?: string | null;
  chromiumVisionEnabled?: boolean;
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens: () => void;
  onOpenCreateTeam?: () => void;
  onLogout: () => Promise<void>;
  canManageTokens?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function AccountMenu({
  user,
  workspace,
  usage,
  proUpgradeUrl = null,
  chromiumVisionEnabled = false,
  onOpenPreferences,
  onOpenAgentTokens,
  onOpenCreateTeam,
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
  const [upgradeNotice, setUpgradeNotice] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plan = workspace?.plan === 'pro' ? 'pro' : 'free';
  // A team's plan follows its owner's, so a member buying Pro would only upgrade their own
  // personal workspace. Point them at the owner instead of a self-serve CTA.
  const needsOwnerUpgrade =
    plan === 'free' && workspace?.kind === 'team' && workspace.ownerUserId !== user.id;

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

          {(usage || (plan === 'pro' && chromiumVisionEnabled)) && (
            <div
              data-testid="account-usage-summary"
              className="rounded-xl p-2.5 space-y-1 text-[11.5px]"
              style={{
                background: 'var(--oc-surface-2)',
                border: '1px solid var(--oc-border)',
              }}
            >
              {usage && (
                <>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--oc-text-muted)' }}>Boards</span>
                    <span className="oc-font-mono font-medium">
                      {usage.boards} / {usage.maxBoards}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--oc-text-muted)' }}>Assets</span>
                    <span className="oc-font-mono font-medium">
                      {formatMb(usage.assetBytes)} / {formatMb(usage.maxAssetBytes)} MB
                    </span>
                  </div>
                </>
              )}
              {plan === 'pro' && chromiumVisionEnabled && (
                <div
                  data-testid="account-vision-status"
                  className={
                    usage
                      ? 'flex items-center justify-between pt-1 mt-1'
                      : 'flex items-center justify-between'
                  }
                  style={usage ? { borderTop: '1px solid var(--oc-border)' } : undefined}
                >
                  <span style={{ color: 'var(--oc-text-muted)' }}>Cloud AI Vision</span>
                  <span className="font-medium" style={{ color: 'var(--oc-accent)' }}>
                    Enabled
                  </span>
                </div>
              )}
            </div>
          )}

          {needsOwnerUpgrade && (
            <p
              data-testid="account-upgrade-owner-only"
              className="text-[11px] leading-snug px-1"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              This team is on Free. Its owner can upgrade to Pro to raise limits for everyone.
            </p>
          )}

          {plan === 'free' && !needsOwnerUpgrade && (
            <div className="space-y-1.5">
              {proUpgradeUrl ? (
                <a
                  href={proUpgradeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="account-upgrade-pro-btn"
                  className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Upgrade to Pro ($9/mo)</span>
                  <ExternalLink className="w-3 h-3 opacity-80" />
                </a>
              ) : (
                <button
                  type="button"
                  data-testid="account-upgrade-pro-btn"
                  onClick={() => setUpgradeNotice((prev) => !prev)}
                  className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Upgrade to Pro ($9/mo)</span>
                </button>
              )}
              {upgradeNotice && !proUpgradeUrl && (
                <p
                  data-testid="account-upgrade-notice"
                  className="text-[11px] leading-snug px-1"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  {chromiumVisionEnabled
                    ? 'Pro upgrades coming soon (100 boards, 5 GB assets, Cloud AI Vision).'
                    : 'Pro upgrades coming soon (100 boards, 5 GB assets).'}
                </p>
              )}
            </div>
          )}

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
