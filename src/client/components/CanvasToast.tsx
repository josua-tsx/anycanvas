import { AlertCircle, Check, Info, X } from 'lucide-react';
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';

export type ToastVariant = 'success' | 'info' | 'error';

export interface ToastState {
  id: number;
  text: string;
  durationMs: number;
  actionLabel?: string;
  artboardId?: string;
  undoHistoryEntryId?: number;
  variant?: ToastVariant;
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
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);
  const variant: ToastVariant = toast.variant ?? 'success';
  const isError = variant === 'error';
  const isInfo = variant === 'info';

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure truncation whenever toast id or text changes
  useLayoutEffect(() => {
    const el = labelRef.current;
    if (!el) {
      setIsTruncated(false);
      return;
    }
    setIsTruncated(el.scrollWidth > el.clientWidth + 1);
  }, [toast.id, toast.text]);

  return (
    <div
      className="fixed top-3.5 z-[60]"
      style={{
        left: `${centerX}px`,
        transform: 'translateX(-50%)',
      }}
    >
      <div
        role="status"
        aria-live="polite"
        data-testid="canvas-toast"
        data-variant={variant}
        data-truncated={isTruncated ? 'true' : 'false'}
        className="oc-glass-panel oc-pop-in oc-top-toast-morph flex flex-col text-[12px] font-medium select-none"
        style={
          {
            color: 'var(--oc-text)',
            borderColor: isError
              ? 'color-mix(in srgb, var(--oc-danger) 40%, transparent)'
              : undefined,
            '--oc-toast-dur': `${toast.durationMs}ms`,
            '--oc-ring-circ': `${ringCircumference.toFixed(2)}`,
          } as CSSProperties
        }
      >
        <div className="oc-top-toast-header w-full min-h-10 shrink-0 pl-2 pr-2 flex items-center justify-center gap-2">
          {/* Animated Radial Countdown Ring wrapping status icon */}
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
                stroke={isError ? 'var(--oc-danger)' : 'var(--oc-sky-blue)'}
                strokeWidth="2"
                strokeLinecap="round"
                className="oc-toast-ring-progress"
                data-testid="toast-countdown-ring"
              />
            </svg>
            {isError ? (
              <AlertCircle
                className="w-3.5 h-3.5 relative z-10"
                style={{ color: 'var(--oc-danger)' }}
                aria-hidden="true"
              />
            ) : isInfo ? (
              <Info
                className="w-3 h-3 relative z-10"
                style={{ color: 'var(--oc-accent)' }}
                aria-hidden="true"
              />
            ) : (
              <Check
                className="w-3 h-3 relative z-10"
                style={{ color: 'var(--oc-accent)' }}
                aria-hidden="true"
              />
            )}
          </span>

          <span
            ref={labelRef}
            className="oc-top-toast-label truncate flex-1 min-w-0 text-center"
            data-testid="toast-text"
          >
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
      </div>
    </div>
  );
}
