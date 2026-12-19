import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { OAuthProvider } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';
import { OAuthProviderButtons } from './OAuthProviderButtons.js';

export interface GuestSignInPopoverProps {
  providers: OAuthProvider[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
}

/**
 * Option C anchored top-right glass Sign-In popover (no full-screen backdrop dimming).
 * Matches approved reference artboard G03 on board 61553bd2-9118-417b-b010-cd6f3c2b9bb7.
 */
export function GuestSignInPopover({
  providers,
  open: controlledOpen,
  onOpenChange,
  floatingMenuId = 'topbar-signin',
}: GuestSignInPopoverProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const isControlled = controlledOpen !== undefined;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(open) : next;
    if (onOpenChange) {
      onOpenChange(resolved);
    } else {
      setInternalOpen(resolved);
    }
  };

  const menuPresence = useAnimatedPresence(open, 140);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    setPos({
      top: Math.round(rect.bottom + 8),
      right: Math.max(12, Math.round(window.innerWidth - rect.right)),
    });
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    updatePosition();
    window.addEventListener('resize', updatePosition);
    const onPointerDown = (event: PointerEvent) => {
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
    const onKeyDown = (event: KeyboardEvent) => {
      if (isControlled) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setInternalOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, isControlled, updatePosition]);

  return (
    <div ref={containerRef} data-floating-menu={floatingMenuId} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="guest-top-signin-btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className="oc-sky-cta h-8 px-[15px] rounded-full text-[12.5px] font-semibold inline-flex items-center justify-center whitespace-nowrap cursor-pointer"
      >
        Sign in
      </button>

      {menuPresence.mounted &&
        pos &&
        createPortal(
          <div
            ref={popoverRef}
            data-testid="guest-signin-popover"
            data-floating-menu={floatingMenuId}
            data-state={menuPresence.state}
            data-origin="top-right"
            role="dialog"
            aria-label="Sign in to Open Canvas"
            onPointerDown={(e) => e.stopPropagation()}
            className="oc-glass-panel oc-popover-surface oc-menu-frosted fixed z-[60] w-[min(300px,calc(100vw-24px))] rounded-[20px] p-[18px]"
            style={{
              top: `${pos.top}px`,
              right: `${pos.right}px`,
              color: 'var(--oc-text)',
            }}
          >
            <div className="mb-3.5">
              <div className="text-[14px] font-bold tracking-[-0.015em] mb-1">
                Sign in to Open Canvas
              </div>
              <p
                className="m-0 text-[12px] leading-[1.45]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Your guest board and MCP token carry over automatically.
              </p>
            </div>

            <OAuthProviderButtons
              providers={providers}
              githubTestId="guest-signin-github-btn"
              googleTestId="guest-signin-google-btn"
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
