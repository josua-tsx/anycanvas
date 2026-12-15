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
      className="oc-backdrop fixed inset-0 z-[98] flex items-center justify-center backdrop-blur-[5px] p-4"
      style={{ background: 'var(--oc-veil)' }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && presenceState === 'open') {
          onCancel();
        }
      }}
    >
      <div
        data-state={presenceState}
        className="oc-modal-surface w-full max-w-[400px] rounded-[24px] p-6 space-y-4"
        style={{
          background: 'var(--oc-surface)',
          border: '1px solid var(--oc-border-strong)',
          boxShadow: 'var(--oc-shadow-lg)',
          color: 'var(--oc-text)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {destructive && (
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{
                  background: 'var(--oc-danger-bg)',
                  color: 'var(--oc-danger)',
                }}
              >
                <AlertTriangle className="w-4 h-4" />
              </span>
            )}
            <h3
              id="confirm-dialog-title"
              className="text-[16px] font-bold tracking-[-0.3px] truncate"
            >
              {title}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close confirmation"
            onClick={onCancel}
            className="oc-tactile w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] shrink-0 transition-colors"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[13px] leading-[1.55]" style={{ color: 'var(--oc-text-muted)' }}>
          {description}
        </p>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            data-testid="confirm-dialog-cancel"
            onClick={onCancel}
            className="oc-tactile h-9 px-4 rounded-full text-[12.5px] font-medium cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
            style={{
              background: 'var(--oc-surface-2)',
              color: 'var(--oc-text)',
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid="confirm-dialog-confirm"
            onClick={() => void onConfirm()}
            className="oc-tactile h-9 px-4 rounded-full text-[12.5px] font-semibold text-white cursor-pointer transition-opacity hover:opacity-90"
            style={{ background: destructive ? 'var(--oc-danger)' : 'var(--oc-brand)' }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
