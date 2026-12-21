import {
  ChevronsUpDown,
  KeyRound,
  LifeBuoy,
  LogOut,
  Moon,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { OAuthProvider } from '../../../shared/types.js';
import type { AuthState } from '../../hooks/useAuth.js';
import type { ResolvedUiTheme } from '../../lib/ui-prefs.js';
import { workspaceInitials } from '../../lib/workspace-gallery.js';
import { OAuthProviderButtons } from '../OAuthProviderButtons.js';
import { WorkspacePlanUsageSection } from '../WorkspacePlanUsageSection.js';

export interface WorkspaceHomeAccountMenuProps {
  isCloudUser: boolean;
  isGuest?: boolean;
  oauthProviders?: OAuthProvider[];
  auth?: AuthState;
  userName: string;
  roleLabel: string;
  resolvedTheme: ResolvedUiTheme;
  onToggleTheme?: () => void;
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens?: () => void;
  onOpenHelpFeedback?: () => void;
  proUpgradeUrl?: string | null;
  chromiumVisionEnabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface PopoverCoords {
  left: number;
  bottom: number;
  width: number;
}

export function WorkspaceHomeAccountMenu({
  isCloudUser,
  isGuest = false,
  oauthProviders = [],
  auth,
  userName,
  roleLabel,
  resolvedTheme,
  onToggleTheme,
  onOpenPreferences,
  onOpenAgentTokens,
  onOpenHelpFeedback,
  proUpgradeUrl = null,
  chromiumVisionEnabled = false,
  open,
  onOpenChange,
}: WorkspaceHomeAccountMenuProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const user = auth?.user ?? null;
  const workspace = auth?.workspace ?? null;
  const usage = auth?.usage ?? null;
  const plan = workspace?.plan === 'pro' ? 'pro' : 'free';
  const canManageTokens = auth?.role !== 'viewer';
  const hasMenu = isCloudUser || isGuest;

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
    if (!open || !hasMenu) {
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
  }, [open, hasMenu, updateCoords]);

  useEffect(() => {
    if (!open || !hasMenu || !coords) {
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
  }, [open, hasMenu, coords, onOpenChange]);

  const handleTriggerClick = () => {
    if (!hasMenu) {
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
        aria-label={hasMenu ? `Account menu (${userName})` : 'Open preferences'}
        aria-haspopup={hasMenu ? 'menu' : undefined}
        aria-expanded={hasMenu ? open : undefined}
        onClick={handleTriggerClick}
        className="oc-tactile w-full px-3 py-2.5 rounded-2xl flex items-center gap-2.5 text-left backdrop-blur-md cursor-pointer border transition-colors"
        style={{
          background: open && hasMenu ? 'var(--oc-surface)' : 'var(--oc-glass)',
          borderColor: open && hasMenu ? 'var(--oc-border-strong)' : 'var(--oc-border)',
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
        {hasMenu && (
          <ChevronsUpDown
            aria-hidden="true"
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: 'var(--oc-text-subtle)' }}
          />
        )}
      </button>

      {isGuest &&
        open &&
        coords &&
        createPortal(
          <div
            ref={popoverRef}
            role="menu"
            aria-label="Guest session menu"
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
            <div className="pb-2" style={{ borderBottom: '1px solid var(--oc-border)' }}>
              <div className="text-[13px] font-semibold">Guest session</div>
              <p
                className="m-0 mt-1 text-[11.5px] leading-[1.45]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Sign in free to save across devices and share public links.
              </p>
            </div>

            {oauthProviders.length > 0 && (
              <OAuthProviderButtons
                providers={oauthProviders}
                returnTo="/boards"
                githubTestId="workspace-guest-signin-github-btn"
                googleTestId="workspace-guest-signin-google-btn"
              />
            )}

            <div className="h-px my-1 mx-0.5" style={{ background: 'var(--oc-border)' }} />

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

              {onOpenAgentTokens && (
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

              {onOpenHelpFeedback && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="workspace-account-help-feedback-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenHelpFeedback();
                  }}
                  className="h-[34px] px-2.5 rounded-[10px] text-left text-[12.5px] font-medium flex items-center gap-2.5 cursor-pointer hover:bg-[var(--oc-surface-2)] transition-colors"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <LifeBuoy
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--oc-text-muted)' }}
                  />
                  <span>Help &amp; Feedback</span>
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}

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

            <WorkspacePlanUsageSection
              plan={plan}
              workspace={workspace}
              userId={user.id}
              usage={usage}
              proUpgradeUrl={proUpgradeUrl}
              proExpiresAt={auth?.proExpiresAt ?? null}
              latestPaymentSubmission={auth?.latestPaymentSubmission ?? null}
              chromiumVisionEnabled={chromiumVisionEnabled}
              testIdPrefix="workspace-account"
            />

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

              {onOpenHelpFeedback && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="workspace-account-help-feedback-btn"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenHelpFeedback();
                  }}
                  className="h-[34px] px-2.5 rounded-[10px] text-left text-[12.5px] font-medium flex items-center gap-2.5 cursor-pointer hover:bg-[var(--oc-surface-2)] transition-colors"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <LifeBuoy
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--oc-text-muted)' }}
                  />
                  <span>Help &amp; Feedback</span>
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
