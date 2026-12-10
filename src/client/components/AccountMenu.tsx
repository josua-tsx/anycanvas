import { ChevronDown, KeyRound, LogOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AuthUser, WorkspaceUsage } from '../../shared/types.js';

export interface AccountMenuProps {
  user: AuthUser;
  usage: WorkspaceUsage | null;
  onOpenAgentTokens: () => void;
  onLogout: () => Promise<void>;
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function AccountMenu({ user, usage, onOpenAgentTokens, onLogout }: AccountMenuProps) {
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

  const initial = (user.name.trim()[0] ?? user.email?.[0] ?? 'U').toUpperCase();

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        data-testid="account-menu-btn"
        onClick={() => setOpen((prev) => !prev)}
        className="h-8 pl-1.5 pr-2.5 rounded-xl text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer transition-colors"
        style={{
          background: 'var(--oc-surface-2)',
          color: 'var(--oc-text)',
          border: '1px solid var(--oc-border)',
        }}
      >
        <span
          className="w-5 h-5 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0"
          style={{
            background: 'var(--oc-accent-soft)',
            color: 'var(--oc-accent)',
          }}
        >
          {initial}
        </span>
        <span className="max-w-[110px] truncate">{user.name}</span>
        <ChevronDown className="w-3 h-3 opacity-70" />
      </button>

      {open && (
        <div
          data-testid="account-menu-popover"
          className="oc-glass-panel oc-pop-in absolute right-0 top-10 w-64 rounded-2xl p-3 z-50 space-y-3"
          style={{
            background: 'var(--oc-surface)',
            border: '1px solid var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <div
            className="space-y-0.5 pb-2.5"
            style={{ borderBottom: '1px solid var(--oc-border)' }}
          >
            <div className="text-[13px] font-semibold truncate">{user.name}</div>
            {user.email && (
              <div className="text-[11.5px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
                {user.email}
              </div>
            )}
          </div>

          {usage && (
            <div
              data-testid="account-usage-summary"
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
                <span style={{ color: 'var(--oc-text-muted)' }}>Assets</span>
                <span className="oc-font-mono font-medium">
                  {formatMb(usage.assetBytes)} / {formatMb(usage.maxAssetBytes)} MB
                </span>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1">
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
              <span>MCP Tokens</span>
            </button>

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
