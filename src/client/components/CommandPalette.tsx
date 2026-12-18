import { Search, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { PresenceState } from '../hooks/useAnimatedPresence.js';

export interface CommandPaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  shortcut?: string;
  icon?: ReactNode;
  onRun: () => void;
}

export interface CommandPaletteProps {
  actions: CommandPaletteAction[];
  presenceState?: PresenceState;
  onClose: () => void;
}

export function CommandPalette({ actions, presenceState = 'open', onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return actions;
    }
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        a.hint?.toLowerCase().includes(q),
    );
  }, [actions, query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset selection highlight whenever search query changes
  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (presenceState === 'closing') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((idx) => (filtered.length > 0 ? (idx + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((idx) =>
          filtered.length > 0 ? (idx - 1 + filtered.length) % filtered.length : 0,
        );
      } else if (e.key === 'Enter') {
        const picked = filtered[activeIndex];
        if (picked) {
          e.preventDefault();
          onClose();
          picked.onRun();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeIndex, filtered, onClose, presenceState]);

  return (
    <div
      data-testid="command-palette"
      data-state={presenceState}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      className="oc-backdrop fixed inset-0 z-[75] flex items-start justify-center pt-[14vh] bg-black/60 backdrop-blur-xs p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && presenceState === 'open') {
          onClose();
        }
      }}
    >
      <div
        data-state={presenceState}
        className="oc-modal-surface w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden"
        style={{
          background: 'var(--oc-glass-strong)',
          border: '1px solid var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
      >
        <div
          className="flex items-center gap-2.5 px-3.5 h-11"
          style={{ borderBottom: '1px solid var(--oc-hair)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-mute)' }} />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to screen, board, tool, or action..."
            aria-label="Command search"
            className="flex-1 bg-transparent text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
            style={{ color: 'var(--oc-text)' }}
          />
          <button
            type="button"
            aria-label="Close command palette"
            onClick={onClose}
            className="p-1 rounded hover:text-white cursor-pointer"
            style={{ color: 'var(--oc-mute)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--oc-mute)' }}>
              No matching commands
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onClose();
                  item.onRun();
                }}
                className="w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs cursor-pointer"
                style={
                  idx === activeIndex
                    ? {
                        background: 'color-mix(in srgb, var(--oc-brand) 16%, transparent)',
                        color: 'var(--oc-text)',
                      }
                    : undefined
                }
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {item.icon && (
                    <span className="w-4 h-4 shrink-0 flex items-center justify-center opacity-80">
                      {item.icon}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-medium">{item.label}</div>
                    <div className="text-[10px] truncate" style={{ color: 'var(--oc-mute)' }}>
                      {item.group}
                      {item.hint ? ` (${item.hint})` : ''}
                    </div>
                  </div>
                </div>
                {item.shortcut && (
                  <span
                    className="text-[11px] font-mono shrink-0"
                    style={{ color: 'var(--oc-mute)' }}
                  >
                    {item.shortcut}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
