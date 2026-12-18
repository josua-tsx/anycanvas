import { MousePointer2, Pause, Play, RotateCcw } from 'lucide-react';
import { type MutableRefObject, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Artboard, Flow } from '../../shared/types.js';
import { postToIframe } from '../lib/iframe-bridge.js';
import {
  buildWatchItinerary,
  type WatchItineraryMode,
  type WatchItineraryStep,
} from '../lib/watch-itinerary.js';

export interface PrototypeWatchOverlayProps {
  flows: Flow[];
  artboards: Artboard[];
  currentArtboardId: string;
  scale: number;
  iframeRef: MutableRefObject<HTMLIFrameElement | null>;
  reduceMotion: boolean;
  sidebarOpen?: boolean;
  portalContainer?: HTMLElement | null;
  onNavigateStep: (step: WatchItineraryStep) => void;
  onRestartOrigin: (originId: string) => void;
  onExitWatch: () => void;
}

const SPEEDS = [0.5, 1, 1.5, 2] as const;

export function PrototypeWatchOverlay({
  flows,
  artboards,
  currentArtboardId,
  scale,
  iframeRef,
  reduceMotion,
  sidebarOpen = false,
  portalContainer = null,
  onNavigateStep,
  onRestartOrigin,
  onExitWatch,
}: PrototypeWatchOverlayProps) {
  const dockCenterClass = sidebarOpen
    ? 'left-1/2 -translate-x-1/2 sm:left-[calc(50%+124px)] sm:max-w-[calc(100vw-280px)]'
    : 'left-1/2 -translate-x-1/2';
  const [watchMode, setWatchMode] = useState<WatchItineraryMode>('all-paths');
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [stepIndex, setStepIndex] = useState(0);
  const [replayNonce, setReplayNonce] = useState(0);
  const [originId] = useState<string>(currentArtboardId);
  const [hotspotRect, setHotspotRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);
  const [completed, setCompleted] = useState(false);

  const onNavigateStepRef = useRef(onNavigateStep);
  onNavigateStepRef.current = onNavigateStep;

  const itinerary = useMemo(
    () =>
      buildWatchItinerary({
        flows,
        startArtboardId: originId,
        mode: watchMode,
        artboardIds: artboards.map((a) => a.id),
      }),
    [artboards, flows, originId, watchMode],
  );

  const currentStep = itinerary.steps[stepIndex] ?? null;
  const activeArtboard = artboards.find((a) => a.id === currentArtboardId) ?? artboards[0];

  // Measure target trigger element inside iframe with 150ms fallback to screen center
  useEffect(() => {
    if (!currentStep || !activeArtboard) {
      setHotspotRect(null);
      setPointerPos(null);
      return;
    }

    const fallbackX = activeArtboard.width / 2;
    const fallbackY = activeArtboard.height / 2;

    if (!currentStep.triggerSelector) {
      setHotspotRect(null);
      setPointerPos({ x: fallbackX, y: fallbackY });
      return;
    }

    const requestId = `watch-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let settled = false;

    const fallbackTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      setHotspotRect(null);
      setPointerPos({ x: fallbackX, y: fallbackY });
    }, 150);

    const onMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        requestId?: string;
        found?: boolean;
        rect?: { left: number; top: number; width: number; height: number } | null;
      } | null;
      if (msg?.type !== 'oc:flow-trigger-rect' || msg.requestId !== requestId) {
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(fallbackTimer);
      if (msg.found && msg.rect) {
        setHotspotRect(msg.rect);
        setPointerPos({
          x: msg.rect.left + msg.rect.width / 2,
          y: msg.rect.top + msg.rect.height / 2,
        });
      } else {
        setHotspotRect(null);
        setPointerPos({ x: fallbackX, y: fallbackY });
      }
    };

    window.addEventListener('message', onMessage);
    postToIframe(iframeRef.current?.contentWindow, {
      type: 'oc:flow-measure-trigger',
      requestId,
      flowId: currentStep.flowId,
      triggerSelector: currentStep.triggerSelector,
    });

    return () => {
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('message', onMessage);
    };
  }, [activeArtboard, currentStep, iframeRef]);

  // requestAnimationFrame playback timeline
  useEffect(() => {
    void replayNonce;
    if (itinerary.isEmpty || paused || completed || !currentStep) {
      return;
    }
    const stepDurationMs = 1400 / speed;
    let rafId = 0;
    const startTs = performance.now();

    const tick = (now: number) => {
      if (now - startTs >= stepDurationMs) {
        onNavigateStepRef.current(currentStep);
        if (stepIndex + 1 >= itinerary.steps.length) {
          setCompleted(true);
        } else {
          setStepIndex((prev) => prev + 1);
        }
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    completed,
    currentStep,
    itinerary.isEmpty,
    itinerary.steps.length,
    paused,
    replayNonce,
    speed,
    stepIndex,
  ]);

  const handleReplay = () => {
    if (itinerary.startArtboardId) {
      onRestartOrigin(itinerary.startArtboardId);
    }
    setStepIndex(0);
    setCompleted(false);
    setPaused(false);
    setReplayNonce((n) => n + 1);
  };

  const handleChangeMode = (nextMode: WatchItineraryMode) => {
    setWatchMode(nextMode);
    if (itinerary.startArtboardId) {
      onRestartOrigin(itinerary.startArtboardId);
    }
    setStepIndex(0);
    setCompleted(false);
    setPaused(false);
    setReplayNonce((n) => n + 1);
  };

  const renderFloatingHud = (node: React.ReactNode) =>
    portalContainer ? createPortal(node, portalContainer) : node;

  if (itinerary.isEmpty) {
    return renderFloatingHud(
      <div
        data-testid="proto-watch-empty"
        className={`fixed bottom-[74px] ${dockCenterClass} z-50 oc-glass-pill rounded-full pl-4 pr-1.5 py-1.5 flex items-center gap-3 max-w-[calc(100vw-2rem)]`}
        style={{ color: 'var(--oc-text)' }}
      >
        <span
          className="text-[12px] whitespace-nowrap truncate"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {itinerary.emptyReason ?? 'No outgoing prototype flows from this screen.'}
        </span>
        <button
          type="button"
          onClick={onExitWatch}
          className="h-7 px-3 rounded-full text-[11.5px] font-semibold text-white cursor-pointer shrink-0"
          style={{ background: 'var(--oc-brand)' }}
        >
          Back to Play
        </button>
      </div>,
    );
  }

  const total = itinerary.steps.length;
  const displayStep = Math.min(stepIndex + 1, total);

  const controlsBar = (
    <div
      data-testid="proto-watch-controls"
      className={`fixed bottom-[74px] ${dockCenterClass} z-50 oc-glass-pill px-2 py-1 rounded-full flex flex-wrap items-center justify-center gap-1.5 max-w-[calc(100vw-1.5rem)] select-none`}
      style={{ color: 'var(--oc-text)' }}
    >
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          data-testid="proto-watch-all-paths"
          onClick={() => handleChangeMode('all-paths')}
          className="h-7 px-2.5 rounded-full text-[11.5px] font-medium cursor-pointer whitespace-nowrap"
          style={
            watchMode === 'all-paths'
              ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
              : { color: 'var(--oc-text-muted)' }
          }
        >
          All paths
        </button>
        <button
          type="button"
          data-testid="proto-watch-this-path"
          onClick={() => handleChangeMode('this-path')}
          className="h-7 px-2.5 rounded-full text-[11.5px] font-medium cursor-pointer whitespace-nowrap"
          style={
            watchMode === 'this-path'
              ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
              : { color: 'var(--oc-text-muted)' }
          }
        >
          This path
        </button>
      </div>

      <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />

      <button
        type="button"
        data-testid="proto-watch-pause-btn"
        onClick={() => setPaused((p) => !p)}
        disabled={completed}
        className="h-7 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
        style={{ background: 'var(--oc-surface-2)', color: 'var(--oc-text)' }}
      >
        {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
        <span>{paused ? 'Resume' : 'Pause'}</span>
      </button>

      <span
        data-testid="proto-watch-progress"
        className="oc-font-mono text-[11px] tabular-nums px-1.5"
        style={{ color: 'var(--oc-text)' }}
      >
        {displayStep} / {total}
      </span>

      <div className="flex items-center gap-0.5 oc-font-mono text-[11px]">
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            data-testid={`proto-watch-speed-${s}`}
            onClick={() => setSpeed(s)}
            className="h-6 px-1.5 rounded-full cursor-pointer"
            style={
              speed === s
                ? {
                    background: 'var(--oc-active-row-bg)',
                    color: 'var(--oc-text)',
                    fontWeight: 600,
                  }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            {s}×
          </button>
        ))}
      </div>

      <button
        type="button"
        data-testid="proto-watch-replay-btn"
        onClick={handleReplay}
        className="h-7 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
        style={{ background: 'var(--oc-surface-2)', color: 'var(--oc-text)' }}
      >
        <RotateCcw className="w-3 h-3" />
        <span>Replay</span>
      </button>
    </div>
  );

  return (
    <>
      {/* Stage hotspot ring + animated pointer */}
      {pointerPos && (
        <div
          data-testid="proto-watch-stage-overlay"
          className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
        >
          {hotspotRect && (
            <div
              data-testid="proto-watch-hotspot"
              className="absolute rounded-lg border-2"
              style={{
                left: `${hotspotRect.left * scale}px`,
                top: `${hotspotRect.top * scale}px`,
                width: `${hotspotRect.width * scale}px`,
                height: `${hotspotRect.height * scale}px`,
                borderColor: 'var(--oc-accent)',
                background: 'var(--oc-accent-soft)',
              }}
            />
          )}
          {!reduceMotion && (
            <div
              data-testid="proto-watch-pointer"
              className="absolute -translate-x-1 -translate-y-1 transition-all duration-300"
              style={{
                left: `${pointerPos.x * scale}px`,
                top: `${pointerPos.y * scale}px`,
              }}
            >
              <MousePointer2
                className="w-5 h-5 drop-shadow-md"
                style={{ color: 'var(--oc-brand)', fill: 'var(--oc-brand)' }}
              />
            </div>
          )}
        </div>
      )}

      {renderFloatingHud(controlsBar)}
    </>
  );
}
