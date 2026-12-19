import { useCallback, useEffect, useRef, useState } from 'react';
import type { Artboard } from '../../shared/types.js';
import type { ToastState } from '../components/CanvasToast.js';

export type ShowToastOptions = {
  actionLabel?: string;
  artboardId?: string;
  artboard?: Artboard;
  undoHistoryEntryId?: number;
  durationMs?: number;
  variant?: 'success' | 'info' | 'error';
};

/**
 * Owns global top-center Radial Ring Pill toast lifecycle and auto-dismiss timer cleanup.
 */
export function useCanvasToast() {
  const [toastMessage, setToastMessage] = useState<(ToastState & { artboard?: Artboard }) | null>(
    null,
  );
  const toastCounterRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMessage(null);
  }, []);

  const showToast = useCallback((text: string, opts?: ShowToastOptions) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastCounterRef.current += 1;
    const id = toastCounterRef.current;
    const durationMs = opts?.durationMs ?? 4500;
    setToastMessage({
      id,
      text,
      durationMs,
      actionLabel:
        opts?.actionLabel ?? (opts?.undoHistoryEntryId !== undefined ? 'Undo' : undefined),
      artboardId: opts?.artboardId,
      artboard: opts?.artboard,
      undoHistoryEntryId: opts?.undoHistoryEntryId,
      variant: opts?.variant,
    });
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  return {
    toastMessage,
    setToastMessage,
    showToast,
    dismissToast,
  };
}
