import { Check, X } from 'lucide-react';
import type { CSSProperties } from 'react';

export interface ToastState {
  id: number;
  text: string;
  durationMs: number;
  actionLabel?: string;
  artboardId?: string;
  undoHistoryEntryId?: number;
}

export interface CanvasToastProps {
  toast: ToastState;
  centerX: number;
  onAction: () => void;
  onDismiss: () => void;
}

export function CanvasToast({ toast, centerX, onAction, onDismiss }: CanvasToastProps) {
  const ringRadius = 9;
  const ringCircumference = 2 * Math.PI * ringRadius;

  return (
    <div
      key={toast.id}
      role="status"
      aria-live="polite"
      title={toast.text}
      data-testid="canvas-toast"
      className="oc-glass-panel oc-pop-in fixed top-3.5 z-[60] max-w-[min(380px,calc(100vw-32px))] h-10 pl-2 pr-2 rounded-full flex items-center gap-2 text-[12px] font-medium select-none"
      style={
        {
          left: `${centerX}px`,
          transform: 'translateX(-50%)',
          color: 'var(--oc-text)',
          '--oc-toast-dur': `${toast.durationMs}ms`,
          '--oc-ring-circ': `${ringCircumference.toFixed(2)}`,
        } as CSSProperties
      }
    >
      {/* Animated Radial Countdown Ring wrapping ✓ */}
      <span className="relative w-6 h-6 inline-flex items-center justify-center shrink-0">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          className="-rotate-90 absolute inset-0"
          aria-hidden="true"
        >
          <circle
            cx="12"
            cy="12"
            r={ringRadius}
            fill="none"
            stroke="var(--oc-border-strong)"
            strokeWidth="2"
          />
          <circle
            cx="12"
            cy="12"
            r={ringRadius}
            fill="none"
            stroke="var(--oc-sky-blue)"
            strokeWidth="2"
            strokeLinecap="round"
            className="oc-toast-ring-progress"
            data-testid="toast-countdown-ring"
          />
        </svg>
        <Check className="w-3 h-3 relative z-10" style={{ color: 'var(--oc-accent)' }} />
      </span>

      <span className="truncate flex-1 min-w-0" data-testid="toast-text">
        {toast.text}
      </span>

      {toast.actionLabel && (
        <button
          type="button"
          data-testid="toast-action-btn"
          onClick={onAction}
          className="px-2 py-0.5 rounded-full text-[11.5px] font-semibold shrink-0 cursor-pointer transition-colors"
          style={{ color: 'var(--oc-accent)' }}
        >
          {toast.actionLabel}
        </button>
      )}

      <button
        type="button"
        data-testid="toast-dismiss-btn"
        aria-label="Dismiss notification"
        onClick={onDismiss}
        className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
        style={{ color: 'var(--oc-text-subtle)' }}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
