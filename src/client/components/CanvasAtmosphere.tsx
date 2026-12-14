import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getMistPaletteForTheme, mountCloudMist } from '../lib/cloud-mist.js';

export interface CanvasAtmosphereProps {
  rightOffset?: number;
  showMotionToggle?: boolean;
  fullBleedBottomCloud?: boolean;
  cloudMotion?: boolean;
  reduceMotion?: boolean;
  onToggleCloudMotion?: () => void;
}

function readDocumentAtmosphereState() {
  if (typeof document === 'undefined') {
    return { theme: 'dark' as const, active: true, cloudPref: true, reduced: false };
  }
  const root = document.documentElement;
  const theme: 'light' | 'dark' = root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const cloudPref = root.getAttribute('data-cloud-motion') !== 'false';
  const reduceAttr = root.getAttribute('data-reduce-motion') === 'true';
  const osReduce =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reduced = reduceAttr || osReduce;
  return {
    theme,
    cloudPref,
    reduced,
    active: cloudPref && !reduced,
  };
}

/**
 * Open Canvas v5 Procedural Dual-Bank Cloud Mist Atmosphere (C14 Daylight / C15 Twilight):
 * 1. Subtle 24px dot grid layer
 * 2. Top-right and bottom-left procedural 3-layer FBM cloud banks with wind drift & cursor parting
 * 3. Optional bottom-right cloud motion pause/play toggle
 */
export function CanvasAtmosphere({
  rightOffset = 0,
  showMotionToggle = false,
  fullBleedBottomCloud = false,
  cloudMotion,
  reduceMotion,
  onToggleCloudMotion,
}: CanvasAtmosphereProps) {
  const topRef = useRef<HTMLCanvasElement | null>(null);
  const bottomRef = useRef<HTMLCanvasElement | null>(null);
  const [docMotion, setDocMotion] = useState(() => {
    const s = readDocumentAtmosphereState();
    return { cloudPref: s.cloudPref, reduced: s.reduced };
  });

  useEffect(() => {
    const topEl = topRef.current;
    const bottomEl = bottomRef.current;
    if (!topEl || !bottomEl) {
      return;
    }

    let state = readDocumentAtmosphereState();
    const getActive = () => state.active;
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

    const sync = () => {
      state = readDocumentAtmosphereState();
      setDocMotion({ cloudPref: state.cloudPref, reduced: state.reduced });
      topCtrl.refresh();
      bottomCtrl.refresh();
    };

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-cloud-motion', 'data-reduce-motion'],
    });

    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    mq?.addEventListener('change', sync);

    return () => {
      observer.disconnect();
      mq?.removeEventListener('change', sync);
      topCtrl.destroy();
      bottomCtrl.destroy();
    };
  }, []);

  const effectiveCloudMotion = cloudMotion ?? docMotion.cloudPref;
  const effectiveReduced = reduceMotion ?? docMotion.reduced;
  const handleToggle = () => {
    if (onToggleCloudMotion) {
      onToggleCloudMotion();
    } else {
      window.dispatchEvent(new CustomEvent('oc:toggle-cloud-motion'));
    }
  };

  return (
    <>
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

      {showMotionToggle && !effectiveReduced && (
        <button
          type="button"
          data-testid="canvas-cloud-motion-toggle"
          aria-label={effectiveCloudMotion ? 'Pause cloud motion' : 'Play cloud motion'}
          aria-pressed={!effectiveCloudMotion}
          title="Cloud motion"
          onClick={handleToggle}
          className="oc-motion-toggle"
        >
          {effectiveCloudMotion ? (
            <Pause className="w-3.5 h-3.5" />
          ) : (
            <Play className="w-3.5 h-3.5" />
          )}
        </button>
      )}
    </>
  );
}
