import { AlertTriangle, X } from 'lucide-react';
import { useEffect } from 'react';
import type { PresenceState } from '../hooks/useAnimatedPresence.js';

export interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  presenceState?: PresenceState;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  destructive = true,
  presenceState = 'open',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (presenceState === 'closing') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void onConfirm();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel, onConfirm, presenceState]);

  return (
    <div
      data-testid="confirm-dialog"
      data-state={presenceState}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="oc-backdrop fixed inset-0 z-[98] flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && presenceState === 'open') {
          onCancel();
        }
      }}
    >
      <div
        data-state={presenceState}
        className="oc-modal-surface w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-4"
        style={{
          background: 'var(--oc-panel)',
          border: '1px solid var(--oc-dock-line)',
          color: 'var(--oc-ink)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {destructive && (
              <span className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0 text-rose-400">
                <AlertTriangle className="w-4 h-4" />
              </span>
            )}
            <h3 id="confirm-dialog-title" className="text-sm font-semibold">
              {title}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close confirmation"
            onClick={onCancel}
            className="p-1 rounded hover:text-white cursor-pointer"
            style={{ color: 'var(--oc-mute)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed" style={{ color: 'var(--oc-dock-mute)' }}>
          {description}
        </p>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            data-testid="confirm-dialog-cancel"
            onClick={onCancel}
            className="h-8 px-3 rounded-md text-xs border cursor-pointer hover:bg-white/5"
            style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid="confirm-dialog-confirm"
            onClick={() => void onConfirm()}
            className={`h-8 px-3.5 rounded-md text-xs font-medium text-white cursor-pointer ${
              destructive ? 'bg-rose-600 hover:bg-rose-500' : ''
            }`}
            style={!destructive ? { background: 'var(--oc-brand)' } : undefined}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
