import { useEffect, useRef } from 'react';
import { getMistPaletteForTheme, mountCloudMist } from '../lib/cloud-mist.js';

export interface CanvasAtmosphereProps {
  rightOffset?: number;
  fullBleedBottomCloud?: boolean;
  paused?: boolean;
}

function readDocumentAtmosphereState() {
  if (typeof document === 'undefined') {
    return {
      theme: 'dark' as const,
      active: true,
      cloudPref: true,
      reduced: false,
      cameraMoving: false,
    };
  }
  const root = document.documentElement;
  const theme: 'light' | 'dark' = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const cloudPref = root.getAttribute('data-cloud-motion') !== 'false';
  const reduceAttr = root.getAttribute('data-reduce-motion') === 'true';
  const cameraMoving = root.getAttribute('data-camera-moving') === 'true';
  const osReduce =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reduced = reduceAttr || osReduce;
  return {
    theme,
    cloudPref,
    reduced,
    cameraMoving,
    active: cloudPref && !reduced && !cameraMoving,
  };
}

/**
 * Open Canvas v5 Procedural Dual-Bank Cloud Mist Atmosphere (C14 Daylight / C15 Twilight):
 * 1. Subtle 24px dot grid layer
 * 2. Top-right and bottom-left procedural 3-layer FBM cloud banks with wind drift & cursor parting
 */
export function CanvasAtmosphere({
  rightOffset = 0,
  fullBleedBottomCloud = false,
  paused = false,
}: CanvasAtmosphereProps) {
  const topRef = useRef<HTMLCanvasElement | null>(null);
  const bottomRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const ctrlsRef = useRef<{
    top: ReturnType<typeof mountCloudMist>;
    bottom: ReturnType<typeof mountCloudMist>;
  } | null>(null);

  useEffect(() => {
    const topEl = topRef.current;
    const bottomEl = bottomRef.current;
    if (!topEl || !bottomEl) {
      return;
    }

    let state = readDocumentAtmosphereState();
    const getActive = () => state.active && !pausedRef.current;
    const getPalette = () => getMistPaletteForTheme(state.theme);

    const topCtrl = mountCloudMist(topEl, 0, {
      getActive,
      getPalette,
      enableCursorParting: true,
    });
    const bottomCtrl = mountCloudMist(bottomEl, 1, {
      getActive,
      getPalette,
      enableCursorParting: true,
    });
    ctrlsRef.current = { top: topCtrl, bottom: bottomCtrl };

    const sync = () => {
      const prevTheme = state.theme;
      const prevActive = state.active && !pausedRef.current;
      state = readDocumentAtmosphereState();
      const nextActive = state.active && !pausedRef.current;
      if (!nextActive && prevTheme === state.theme) {
        topCtrl.pause();
        bottomCtrl.pause();
      } else if (!prevActive || nextActive || prevTheme !== state.theme) {
        topCtrl.refresh();
        bottomCtrl.refresh();
      }
    };

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        'data-theme',
        'data-cloud-motion',
        'data-reduce-motion',
        'data-camera-moving',
      ],
    });

    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    mq?.addEventListener('change', sync);

    return () => {
      observer.disconnect();
      mq?.removeEventListener('change', sync);
      ctrlsRef.current = null;
      topCtrl.destroy();
      bottomCtrl.destroy();
    };
  }, []);

  useEffect(() => {
    const ctrls = ctrlsRef.current;
    if (!ctrls) {
      return;
    }
    if (paused) {
      ctrls.top.pause();
      ctrls.bottom.pause();
    } else if (readDocumentAtmosphereState().active) {
      ctrls.top.refresh();
      ctrls.bottom.refresh();
    }
  }, [paused]);

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      {/* 24px dot grid behind procedural cloud banks */}
      <div className="oc-dots-layer" />

      {/* Top-right procedural cloud mist */}
      <canvas
        ref={topRef}
        width={800}
        height={172}
        data-testid="canvas-cloud-top"
        className="oc-mist"
        style={{ right: `${rightOffset}px` }}
      />

      {/* Bottom-left procedural cloud mist (rotated 180deg, or full-bleed in Single View) */}
      <canvas
        ref={bottomRef}
        width={800}
        height={172}
        data-testid="canvas-cloud-bottom"
        className={`oc-mist oc-mist-lower${fullBleedBottomCloud ? ' oc-mist-fullbleed' : ''}`}
      />
    </div>
  );
}
