import type { Artboard, PromotedSystemPreview } from '../../shared/types.js';
import type { PresenceState } from '../hooks/useAnimatedPresence.js';

export interface DecidedPromoteModalProps {
  artboard: Artboard;
  preview: PromotedSystemPreview | null;
  presenceState?: PresenceState;
  onCancel: () => void;
  onConfirm: (mode: 'decided-only' | 'merge' | 'replace') => void;
}

export function DecidedPromoteModal({
  artboard,
  preview,
  presenceState = 'open',
  onCancel,
  onConfirm,
}: DecidedPromoteModalProps) {
  return (
    <div
      data-state={presenceState}
      className="oc-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        data-testid="decided-promote-preview"
        data-state={presenceState}
        className="oc-glass-panel oc-modal-surface max-w-md w-full rounded-2xl p-5 space-y-3 text-xs"
        style={{ color: 'var(--oc-text)' }}
      >
        <h3 className="text-sm font-semibold">Set &ldquo;{artboard.title}&rdquo; as Decided</h3>
        <p style={{ color: 'var(--oc-text-muted)' }}>
          This board already has a design system. Merge extracted tokens ({preview?.tokenCount ?? 0}{' '}
          found) and anchor summary into the board, or replace the existing system?
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button
            type="button"
            data-testid="decided-promote-cancel"
            onClick={onCancel}
            className="rounded-md border px-3 py-1.5 cursor-pointer"
            style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="decided-promote-only"
            onClick={() => onConfirm('decided-only')}
            className="rounded-md border px-3 py-1.5 font-medium cursor-pointer"
            style={{
              borderColor: 'var(--oc-border)',
              background: 'var(--oc-orb)',
              color: 'var(--oc-text)',
            }}
          >
            Set Decided only (keep Design System)
          </button>
          <button
            type="button"
            data-testid="decided-promote-merge"
            onClick={() => onConfirm('merge')}
            className="rounded-md bg-emerald-700 hover:bg-emerald-600 px-3 py-1.5 font-medium text-white cursor-pointer"
          >
            Merge &amp; Set Decided
          </button>
          <button
            type="button"
            data-testid="decided-promote-replace"
            onClick={() => onConfirm('replace')}
            className="rounded-md bg-amber-700 hover:bg-amber-600 px-3 py-1.5 font-medium text-white cursor-pointer"
          >
            Replace &amp; Set Decided
          </button>
        </div>
      </div>
    </div>
  );
}
