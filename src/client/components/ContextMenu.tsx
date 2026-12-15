import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PresenceState } from '../hooks/useAnimatedPresence.js';

export type ContextMenuEntry =
  | {
      type?: 'item';
      id: string;
      label: string;
      shortcut?: string;
      icon?: ReactNode;
      disabled?: boolean;
      danger?: boolean;
      onSelect: () => void;
    }
  | {
      type: 'separator';
      id: string;
    };

export interface ContextMenuProps {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  presenceState?: PresenceState;
  onClose: () => void;
}

export function ContextMenu({ x, y, entries, presenceState = 'open', onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-clamp menu position when entry count changes
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    setPos({
      left: Math.min(x, maxLeft),
      top: Math.min(y, maxTop),
    });
  }, [x, y, entries.length]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      data-testid="context-menu"
      data-state={presenceState}
      data-origin="top-left"
      role="menu"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        border: '1px solid var(--oc-border-strong)',
        color: 'var(--oc-text)',
      }}
      className="oc-popover-surface oc-menu-frosted oc-menu-cascade fixed z-[65] min-w-[210px] rounded-xl py-1.5 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry) => {
        if (entry.type === 'separator') {
          return (
            <div
              key={entry.id}
              className="my-1 h-px mx-2"
              style={{ background: 'var(--oc-hair)' }}
            />
          );
        }
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => {
              if (entry.disabled) {
                return;
              }
              onClose();
              entry.onSelect();
            }}
            className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-4 transition-colors ${
              entry.disabled
                ? 'opacity-40 cursor-not-allowed'
                : entry.danger
                  ? 'text-rose-400 hover:bg-rose-500/15 cursor-pointer'
                  : 'hover:bg-white/10 cursor-pointer'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              {entry.icon && <span className="w-3.5 h-3.5 shrink-0 opacity-80">{entry.icon}</span>}
              <span>{entry.label}</span>
            </span>
            {entry.shortcut && (
              <span className="text-[11px] font-mono shrink-0" style={{ color: 'var(--oc-mute)' }}>
                {entry.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
