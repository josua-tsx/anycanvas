import { Keyboard, X } from 'lucide-react';
import { useEffect } from 'react';
import type { PresenceState } from '../hooks/useAnimatedPresence.js';

export interface ShortcutsModalProps {
  presenceState?: PresenceState;
  onClose: () => void;
}

const GROUPS = [
  {
    title: 'Tools',
    items: [
      ['Select', '1 / V'],
      ['Hand', '2 / H'],
      ['Comment', '3 / C'],
      ['Note', '4 / N'],
      ['Interact', '5 / I'],
      ['Flow', '6 / F'],
      ['Add Screen', '7'],
      ['Draw artboard', 'A'],
    ],
  },
  {
    title: 'Navigation',
    items: [
      ['Hold to pan anywhere', 'Space + Drag'],
      ['Zoom in / out', '⌘ / Ctrl + Scroll'],
      ['Fit to screen', '⇧1'],
      ['Zoom to selection', '⇧2'],
      ['Reset zoom to 100%', '⌘0'],
      ['Command Palette', '⌘K'],
    ],
  },
  {
    title: 'Artboards & Editing',
    items: [
      ['View Code', '⇧ C'],
      ['Undo / Redo', '⌘Z / ⇧⌘Z'],
      ['Cut / Copy / Paste', '⌘X / ⌘C / ⌘V'],
      ['Duplicate selected', '⌘D'],
      ['Lock / Unlock screen', '⌘L'],
      ['Copy link to board', '⌥⌘L'],
      ['Delete selected', '⌫ / Delete'],
    ],
  },
] as const;

export function ShortcutsModal({ presenceState = 'open', onClose }: ShortcutsModalProps) {
  useEffect(() => {
    if (presenceState === 'closing') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, presenceState]);

  return (
    <div
      data-testid="shortcuts-modal"
      data-state={presenceState}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      className="oc-backdrop fixed inset-0 z-[75] flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && presenceState === 'open') {
          onClose();
        }
      }}
    >
      <div
        data-state={presenceState}
        className="oc-modal-surface w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden"
        style={{
          background: 'var(--oc-glass-strong)',
          border: '1px solid var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
      >
        <div
          className="px-4 py-3 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--oc-hair)' }}
        >
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4" style={{ color: 'var(--oc-brand)' }} />
            <h2 className="oc-font-serif text-[22px] leading-none">Keyboard Shortcuts</h2>
          </div>
          <button
            type="button"
            aria-label="Close shortcuts"
            onClick={onClose}
            className="p-1 rounded hover:text-white cursor-pointer"
            style={{ color: 'var(--oc-mute)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
          {GROUPS.map((group) => (
            <div key={group.title} className="space-y-2.5">
              <div
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--oc-mute)' }}
              >
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map(([label, keys]) => (
                  <div key={label} className="flex items-center justify-between gap-2 py-0.5">
                    <span style={{ color: 'var(--oc-text)' }}>{label}</span>
                    <kbd
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0"
                      style={{
                        background: 'var(--oc-surface-2)',
                        border: '1px solid var(--oc-border)',
                        color: 'var(--oc-text-muted)',
                      }}
                    >
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
