import {
  ChevronsUpDown,
  ExternalLink,
  KeyRound,
  LogOut,
  Moon,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AuthState } from '../../hooks/useAuth.js';
import type { ResolvedUiTheme } from '../../lib/ui-prefs.js';
import { workspaceInitials } from '../../lib/workspace-gallery.js';

export interface WorkspaceHomeAccountMenuProps {
  isCloudUser: boolean;
  auth?: AuthState;
  userName: string;
  roleLabel: string;
  resolvedTheme: ResolvedUiTheme;
  onToggleTheme?: () => void;
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens?: () => void;
  proUpgradeUrl?: string | null;
  chromiumVisionEnabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

interface PopoverCoords {
  left: number;
  bottom: number;
  width: number;
}

export function WorkspaceHomeAccountMenu({
  isCloudUser,
  auth,
  userName,
  roleLabel,
  resolvedTheme,
  onToggleTheme,
  onOpenPreferences,
  onOpenAgentTokens,
  proUpgradeUrl = null,
  chromiumVisionEnabled = false,
  open,
  onOpenChange,
}: WorkspaceHomeAccountMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [upgradeNotice, setUpgradeNotice] = useState(false);

  const user = auth?.user ?? null;
  const workspace = auth?.workspace ?? null;
  const usage = auth?.usage ?? null;
  const plan = workspace?.plan === 'pro' ? 'pro' : 'free';
  const canManageTokens = auth?.role !== 'viewer';
  const needsOwnerUpgrade =
    Boolean(user) &&
    plan === 'free' &&
    workspace?.kind === 'team' &&
    workspace.ownerUserId !== user?.id;

  const updateCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el || el.getClientRects().length === 0) {
      setCoords(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const menuWidth = Math.min(252, Math.max(220, window.innerWidth - 24));
    const maxLeft = Math.max(12, window.innerWidth - menuWidth - 12);
    const left = Math.max(12, Math.min(rect.left, maxLeft));
    const bottom = Math.max(12, window.innerHeight - rect.top + 8);
    setCoords({ left, bottom, width: menuWidth });
  }, []);

  useLayoutEffect(() => {
    if (!open || !isCloudUser) {
      setCoords(null);
      return;
    }
    updateCoords();
    window.addEventListener('resize', updateCoords);
    window.addEventListener('scroll', updateCoords, true);
    return () => {
      window.removeEventListener('resize', updateCoords);
      window.removeEventListener('scroll', updateCoords, true);
    };
  }, [open, isCloudUser, updateCoords]);

  useEffect(() => {
    if (!open || !isCloudUser) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      onOpenChange(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
        if (triggerRef.current?.isConnected && triggerRef.current.getClientRects().length > 0) {
          triggerRef.current.focus();
        }
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, isCloudUser, onOpenChange]);

  const handleTriggerClick = () => {
    if (!isCloudUser) {
      onOpenPreferences?.('appearance');
      return;
    }
    onOpenChange(!open);
  };

  return (
    <div className="relative z-10 px-3 pb-3.5 pt-1">
      <button
        ref={triggerRef}
        type="button"
        data-testid="workspace-home-account-btn"
        aria-label={isCloudUser ? `Account menu (${userName})` : 'Open preferences'}
        aria-haspopup={isCloudUser ? 'menu' : undefined}
        aria-expanded={isCloudUser ? open : undefined}
        onClick={handleTriggerClick}
        className="oc-tactile w-full px-3 py-2.5 rounded-2xl flex items-center gap-2.5 text-left backdrop-blur-md cursor-pointer border transition-colors"
        style={{
          background: open && isCloudUser ? 'var(--oc-surface)' : 'var(--oc-glass)',
          borderColor: open && isCloudUser ? 'var(--oc-border-strong)' : 'var(--oc-border)',
          boxShadow: 'var(--oc-depth)',
          color: 'var(--oc-text)',
        }}
      >
        <span
          className="w-8 h-8 rounded-full text-[11.5px] font-bold inline-flex items-center justify-center shrink-0"
          style={{ background: 'var(--oc-soft)', color: 'var(--oc-accent)' }}
        >
          {workspaceInitials(userName)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold leading-tight truncate">{userName}</div>
          <div
            className="text-[11px] leading-tight truncate"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {roleLabel}
          </div>
        </div>
        {isCloudUser && (
          <ChevronsUpDown
            aria-hidden="true"
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: 'var(--oc-text-subtle)' }}
          />
        )}
      </button>

      {isCloudUser &&
        open &&
        coords &&
        user &&
        createPortal(
          <div
            ref={popoverRef}
            role="menu"
            aria-label="Account menu"
            data-testid="workspace-home-account-menu"
            className="oc-glass-panel oc-popover-surface oc-menu-frosted fixed z-[82] rounded-[18px] p-3 space-y-2.5"
            style={{
              left: `${coords.left}px`,
              bottom: `${coords.bottom}px`,
              width: `${coords.width}px`,
              background: 'var(--oc-surface)',
              border: '1px solid var(--oc-border-strong)',
              boxShadow: 'var(--oc-shadow-lg)',
              color: 'var(--oc-text)',
            }}
          >
            <div className="pb-2.5" style={{ borderBottom: '1px solid var(--oc-border)' }}>
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="text-[13px] font-semibold truncate">{user.name}</span>
                <span
                  data-testid="workspace-account-plan-badge"
                  className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0"
                  style={{
                    background: plan === 'pro' ? 'var(--oc-soft)' : 'var(--oc-surface-2)',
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
                data-testid="workspace-account-usage-summary"
                className="rounded-xl px-2.5 py-2 space-y-1 text-[11.5px]"
                style={{
                  background: 'var(--oc-surface-2)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                {usage && (
                  <>
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--oc-text-muted)' }}>Boards</span>
                      <span className="oc-font-mono font-semibold tabular-nums">
                        {usage.boards} / {usage.maxBoards}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--oc-text-muted)' }}>Assets</span>
                      <span className="oc-font-mono font-semibold tabular-nums">
                        {formatMb(usage.assetBytes)} / {formatMb(usage.maxAssetBytes)} MB
                      </span>
                    </div>
                  </>
                )}
                {plan === 'pro' && chromiumVisionEnabled && (
                  <div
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
                data-testid="workspace-account-upgrade-owner-only"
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
                    data-testid="workspace-account-upgrade-btn"
                    className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Upgrade to Pro ($9/mo)</span>
                    <ExternalLink className="w-3 h-3 opacity-80" />
                  </a>
                ) : (
                  <button
                    type="button"
                    data-testid="workspace-account-upgrade-btn"
                    onClick={() => setUpgradeNotice((prev) => !prev)}
                    className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Upgrade to Pro ($9/mo)</span>
                  </button>
                )}
                {upgradeNotice && !proUpgradeUrl && (
                  <p
                    data-testid="workspace-account-upgrade-notice"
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

            <div className="oc-menu-cascade flex flex-col gap-0.5">
              {onOpenPreferences && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="workspace-account-preferences-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenPreferences('appearance');
                  }}
                  className="h-[34px] px-2.5 rounded-[10px] text-left text-[12.5px] font-medium flex items-center gap-2.5 cursor-pointer hover:bg-[var(--oc-surface-2)] transition-colors"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <SlidersHorizontal
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--oc-text-muted)' }}
                  />
                  <span>Preferences</span>
                </button>
              )}

              {onToggleTheme && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="workspace-account-theme-btn"
                  onClick={onToggleTheme}
                  className="h-[34px] px-2.5 rounded-[10px] text-left text-[12.5px] font-medium flex items-center gap-2.5 cursor-pointer hover:bg-[var(--oc-surface-2)] transition-colors"
                  style={{ color: 'var(--oc-text)' }}
                >
                  {resolvedTheme === 'dark' ? (
                    <Sun
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: 'var(--oc-text-muted)' }}
                    />
                  ) : (
                    <Moon
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: 'var(--oc-text-muted)' }}
                    />
                  )}
                  <span>{resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
                </button>
              )}

              {canManageTokens && onOpenAgentTokens && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="workspace-account-tokens-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenAgentTokens();
                  }}
                  className="h-[34px] px-2.5 rounded-[10px] text-left text-[12.5px] font-medium flex items-center gap-2.5 cursor-pointer hover:bg-[var(--oc-surface-2)] transition-colors"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <KeyRound
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--oc-text-muted)' }}
                  />
                  <span>Access tokens</span>
                </button>
              )}

              <div className="h-px my-1 mx-0.5" style={{ background: 'var(--oc-border)' }} />

              <button
                type="button"
                role="menuitem"
                data-testid="workspace-account-logout-btn"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  try {
                    onOpenChange(false);
                    await auth?.logout();
                  } finally {
                    setSigningOut(false);
                  }
                }}
                className="h-[34px] px-2.5 rounded-[10px] text-left text-[12.5px] font-medium flex items-center gap-2.5 cursor-pointer hover:bg-[var(--oc-surface-2)] transition-colors disabled:opacity-50"
                style={{ color: 'var(--oc-danger)' }}
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
