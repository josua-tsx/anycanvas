import { useEffect, useRef, useState } from 'react';

export type PresenceState = 'open' | 'closing';

export interface AnimatedPresenceResult {
  mounted: boolean;
  state: PresenceState;
}

export function isReducedMotionActive(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (document.documentElement.dataset.reduceMotion === 'true') {
    return true;
  }
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Keeps a conditionally rendered surface mounted briefly while its CSS exit
 * transition plays (`data-state="closing"`), then unmounts cleanly.
 * Bypasses exit delay immediately when reduced motion is enabled.
 */
export function useAnimatedPresence(open: boolean, exitMs = 170): AnimatedPresenceResult {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<PresenceState>('open');

  useEffect(() => {
    if (open) {
      setMounted(true);
      setState('open');
      return;
    }
    if (!mounted) {
      return;
    }
    if (exitMs <= 0 || isReducedMotionActive()) {
      setMounted(false);
      setState('open');
      return;
    }
    setState('closing');
    const timer = window.setTimeout(() => {
      setMounted(false);
      setState('open');
    }, exitMs);
    return () => window.clearTimeout(timer);
  }, [open, mounted, exitMs]);

  return {
    mounted: open || mounted,
    state: open ? 'open' : state,
  };
}

/**
 * Retains the last non-null payload while a presence-animated modal is closing,
 * preventing empty flash frames during exit transitions.
 */
export function useRetainedValue<T>(value: T | null | undefined): T | null {
  const ref = useRef<T | null>(value ?? null);
  if (value !== null && value !== undefined) {
    ref.current = value;
  }
  return value ?? ref.current;
}
