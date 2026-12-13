import {
  ChevronDown,
  Clock,
  Code2,
  KeyRound,
  LogIn,
  LogOut,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AuthWorkspace, OAuthProvider, WorkspaceUsage } from '../../shared/types.js';

export interface GuestStatusMenuProps {
  workspace: AuthWorkspace;
  usage: WorkspaceUsage | null;
  providers: OAuthProvider[];
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens: () => void;
  onLogout: () => Promise<void>;
}

function formatRemainingTime(expiresAt: string | null): string {
  if (!expiresAt) return '24h left';
  const diffMs = Date.parse(expiresAt) - Date.now();
  if (Number.isNaN(diffMs) || diffMs <= 0) return 'Expired';
  const hours = Math.ceil(diffMs / (60 * 60 * 1000));
  if (hours <= 1) {
    const mins = Math.max(1, Math.ceil(diffMs / (60 * 1000)));
    return `${mins}m left`;
  }
  return `${hours}h left`;
}

export function GuestStatusMenu({
  workspace,
  usage,
  providers,
  onOpenPreferences,
  onOpenAgentTokens,
  onLogout,
}: GuestStatusMenuProps) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const remainingLabel = formatRemainingTime(workspace.expiresAt);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="guest-status-btn"
        onClick={() => setOpen((prev) => !prev)}
        className="h-8 px-2.5 rounded-xl text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        style={{
          background: 'var(--oc-surface-2)',
          color: 'var(--oc-text)',
          border: '1px solid var(--oc-border)',
        }}
      >
        <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
        <span>Guest</span>
        <span className="oc-font-mono text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
          {remainingLabel}
        </span>
        <ChevronDown className="w-3 h-3 opacity-70" />
      </button>

      {open && (
        <div
          data-testid="guest-status-popover"
          className="oc-glass-panel oc-pop-in absolute right-0 top-10 w-72 rounded-2xl p-3.5 z-50 space-y-3"
          style={{
            background: 'var(--oc-surface)',
            border: '1px solid var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <div className="space-y-1 pb-2.5" style={{ borderBottom: '1px solid var(--oc-border)' }}>
            <div className="text-[13px] font-semibold">Guest Playground</div>
            <p className="text-[11.5px] leading-snug" style={{ color: 'var(--oc-text-muted)' }}>
              {remainingLabel === 'Expired' ? 'Session expired.' : `${remainingLabel}.`} Sign in
              free to keep your boards, upload assets, and mint unlimited MCP tokens.
            </p>
          </div>

          {usage && (
            <div
              data-testid="guest-usage-summary"
              className="rounded-xl p-2.5 space-y-1 text-[11.5px]"
              style={{
                background: 'var(--oc-surface-2)',
                border: '1px solid var(--oc-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--oc-text-muted)' }}>Boards</span>
                <span className="oc-font-mono font-medium">
                  {usage.boards} / {usage.maxBoards}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--oc-text-muted)' }}>Uploads</span>
                <span className="oc-font-mono font-medium">Sign in required</span>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            {providers.includes('github') && (
              <a
                href="/auth/github"
                data-testid="guest-signin-github-btn"
                className="w-full h-8 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-90"
                style={{
                  background: 'var(--oc-brand)',
                  color: '#ffffff',
                }}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Sign in with GitHub</span>
              </a>
            )}
            {providers.includes('google') && (
              <a
                href="/auth/google"
                data-testid="guest-signin-google-btn"
                className="w-full h-8 px-3 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                style={{
                  background: 'var(--oc-surface-2)',
                  color: 'var(--oc-text)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign in with Google</span>
              </a>
            )}
          </div>

          <div
            className="flex flex-col gap-1 pt-1"
            style={{ borderTop: '1px solid var(--oc-border)' }}
          >
            {onOpenPreferences && (
              <button
                type="button"
                data-testid="guest-menu-preferences-btn"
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

            <button
              type="button"
              data-testid="guest-menu-tokens-btn"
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

            <button
              type="button"
              data-testid="guest-menu-logout-btn"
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
