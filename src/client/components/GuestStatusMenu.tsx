import { ChevronDown, Clock, KeyRound, LifeBuoy, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AuthWorkspace, GuestMode, WorkspaceUsage } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';

export interface GuestStatusMenuProps {
  workspace: AuthWorkspace;
  usage: WorkspaceUsage | null;
  guestMode?: GuestMode;
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens?: () => void;
  onOpenHelpFeedback?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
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

function formatMiB(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return mib >= 10 || mib === 0 || Number.isInteger(mib)
    ? `${Math.round(mib)} MiB`
    : `${mib.toFixed(1)} MiB`;
}

export function GuestStatusMenu({
  workspace,
  usage,
  guestMode = 'standard',
  onOpenPreferences,
  onOpenAgentTokens,
  onOpenHelpFeedback,
  open: controlledOpen,
  onOpenChange,
  floatingMenuId = 'sidebar-guest',
}: GuestStatusMenuProps) {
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; width: number } | null>(null);

  const updateMenuPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const width = Math.min(280, window.innerWidth - 24);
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
    const handlePointerDown = (event: PointerEvent) => {
      if (isControlled) {
        return;
      }
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setInternalOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isControlled) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setInternalOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isControlled, updateMenuPosition]);

  const showExpiryBadge = workspace.expiresAt !== null;
  const remainingLabel = workspace.expiresAt ? formatRemainingTime(workspace.expiresAt) : null;
  const isOpenGuest = guestMode === 'open' || !showExpiryBadge;
  const hasAssetStorage = Boolean(usage && usage.maxAssetBytes > 0);
  const title = isOpenGuest ? 'Guest Workspace' : 'Guest Playground';

  return (
    <div ref={containerRef} data-floating-menu={floatingMenuId} className="relative w-full">
      <button
        ref={triggerRef}
        type="button"
        data-testid="guest-status-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full h-[30px] px-[9px] rounded-[10px] text-[11.5px] font-medium flex items-center justify-between gap-1.5 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
        style={{
          background: 'var(--oc-bg)',
          border: '1px solid var(--oc-border)',
          color: 'var(--oc-text-muted)',
        }}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <Clock className="w-[12.5px] h-[12.5px] shrink-0" style={{ color: 'var(--oc-accent)' }} />
          <span className="font-semibold truncate" style={{ color: 'var(--oc-text)' }}>
            Guest
          </span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          {showExpiryBadge && remainingLabel && (
            <span
              data-testid="guest-status-expiry"
              className="oc-font-mono tabular-nums text-[11px]"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              {remainingLabel}
            </span>
          )}
          <ChevronDown
            className={`w-3 h-3 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
            style={{ color: 'var(--oc-text-subtle)' }}
          />
        </span>
      </button>

      {menuPresence.mounted &&
        menuPos &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="guest-status-popover"
            data-floating-menu={floatingMenuId}
            data-state={menuPresence.state}
            data-origin="top-left"
            role="dialog"
            aria-label={title}
            onPointerDown={(e) => e.stopPropagation()}
            className="oc-glass-panel oc-popover-surface oc-menu-frosted fixed rounded-[18px] p-[15px] z-[60] flex flex-col gap-3"
            style={{
              left: `${menuPos.left}px`,
              top: `${menuPos.top}px`,
              width: `${menuPos.width}px`,
              border: '1px solid var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <div
              className="space-y-1 pb-2.5"
              style={{ borderBottom: '1px solid var(--oc-border)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">{title}</span>
                {showExpiryBadge && remainingLabel && (
                  <span
                    className="oc-font-mono tabular-nums text-[11px] px-2 py-0.5 rounded-full shrink-0"
                    style={{ background: 'var(--oc-soft)', color: 'var(--oc-accent)' }}
                  >
                    {remainingLabel}
                  </span>
                )}
              </div>
              <p
                className="m-0 text-[11.5px] leading-[1.45]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                {guestMode === 'open'
                  ? 'Sign in free to save across devices, triple storage to 150 MiB, and share public links.'
                  : 'Sign in free to keep your boards, upload assets, and mint unlimited MCP tokens.'}
              </p>
            </div>

            {usage && (
              <div
                data-testid="guest-usage-summary"
                className="rounded-xl p-2.5 space-y-1.5 text-[11.5px]"
                style={{
                  background: 'var(--oc-bg)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--oc-text-muted)' }}>Boards</span>
                  <span className="oc-font-mono tabular-nums font-semibold">
                    {usage.boards} / {usage.maxBoards}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--oc-text-muted)' }}>
                    {hasAssetStorage ? 'Storage' : 'Uploads'}
                  </span>
                  {hasAssetStorage ? (
                    <span className="oc-font-mono tabular-nums font-semibold">
                      {formatMiB(usage.assetBytes)} / {formatMiB(usage.maxAssetBytes)}
                    </span>
                  ) : (
                    <span
                      className="oc-font-mono text-[11px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      Sign in required
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-col gap-0.5">
              {onOpenPreferences && (
                <button
                  type="button"
                  data-testid="guest-menu-preferences-btn"
                  onClick={() => {
                    setOpen(false);
                    onOpenPreferences('appearance');
                  }}
                  className="h-8 px-2.5 rounded-[10px] text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <SlidersHorizontal
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--oc-text-muted)' }}
                  />
                  <span>Preferences</span>
                </button>
              )}

              {onOpenAgentTokens && (
                <button
                  type="button"
                  data-testid="guest-menu-tokens-btn"
                  onClick={() => {
                    setOpen(false);
                    onOpenAgentTokens();
                  }}
                  className="h-8 px-2.5 rounded-[10px] text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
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
                  data-testid="guest-menu-help-feedback-btn"
                  onClick={() => {
                    setOpen(false);
                    onOpenHelpFeedback();
                  }}
                  className="h-8 px-2.5 rounded-[10px] text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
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
    </div>
  );
}
