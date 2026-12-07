import { ArrowLeft, Flag, RotateCcw, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type { Artboard, Board, BoardFont, Flow, FlowTransition } from '../../shared/types.js';
import { resolvePrototypeStartArtboardId } from '../lib/flow-geometry.js';
import { buildIframeBridgeScript, type IframeBridgeEvent } from '../lib/iframe-bridge.js';

export interface PrototypePlayerProps {
  board: Board;
  artboards: Artboard[];
  flows: Flow[];
  selectedArtboardIds: string[];
  loadedBoardId: string | null;
  boardFonts: BoardFont[];
  vendorBaseUrl: string;
  onTogglePrototypeStart: (artboardId: string, nextStart: boolean) => void;
  onExit: () => void;
}

export function PrototypePlayer({
  board,
  artboards,
  flows,
  selectedArtboardIds,
  loadedBoardId,
  boardFonts,
  vendorBaseUrl,
  onTogglePrototypeStart,
  onExit,
}: PrototypePlayerProps) {
  const [currentArtboardId, setCurrentArtboardId] = useState<string | null>(() =>
    resolvePrototypeStartArtboardId({ board, artboards, selectedArtboardIds, flows }),
  );
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [showHotspots, setShowHotspots] = useState(false);
  const [zoomMode, setZoomMode] = useState<'fit' | '100'>('fit');
  const [stageSize, setStageSize] = useState({ width: 1200, height: 800 });
  const [activeTransition, setActiveTransition] = useState<FlowTransition>('instant');
  const [transitionKey, setTransitionKey] = useState(0);
  const [selectorStatusByFlowId, setSelectorStatusByFlowId] = useState<Record<string, boolean>>({});

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const lastBoardIdRef = useRef<string>(board.id);

  // Measure stage for Fit | 100% scaling (matching SingleViewModal)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) {
      return;
    }
    const update = () => {
      setStageSize({
        width: el.clientWidth || 1200,
        height: el.clientHeight || 800,
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Cleanup in-flight transition timer on unmount
  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  // Handle board switches & external WS deletions gated on loadedBoardId === board.id
  useEffect(() => {
    if (loadedBoardId !== board.id) {
      return;
    }
    if (artboards.length === 0) {
      onExit();
      return;
    }

    const validIds = new Set(artboards.map((a) => a.id));
    if (lastBoardIdRef.current !== board.id) {
      lastBoardIdRef.current = board.id;
      const startId = resolvePrototypeStartArtboardId({
        board,
        artboards,
        selectedArtboardIds,
        flows,
      });
      setCurrentArtboardId(startId);
      setHistoryStack([]);
      setActiveTransition('instant');
      setSelectorStatusByFlowId({});
      return;
    }

    if (!currentArtboardId || !validIds.has(currentArtboardId)) {
      const cleanedHistory = historyStack.filter((id) => validIds.has(id));
      if (cleanedHistory.length > 0) {
        const fallbackId = cleanedHistory[cleanedHistory.length - 1]!;
        setHistoryStack(cleanedHistory.slice(0, -1));
        setCurrentArtboardId(fallbackId);
      } else {
        setHistoryStack([]);
        setCurrentArtboardId(
          resolvePrototypeStartArtboardId({ board, artboards, selectedArtboardIds, flows }),
        );
      }
      setActiveTransition('instant');
    }
  }, [
    loadedBoardId,
    board,
    artboards,
    flows,
    selectedArtboardIds,
    currentArtboardId,
    historyStack,
    onExit,
  ]);

  const currentArtboard = useMemo(
    () => artboards.find((a) => a.id === currentArtboardId) ?? null,
    [artboards, currentArtboardId],
  );

  const outgoingFlows = useMemo(
    () => (currentArtboard ? flows.filter((f) => f.fromArtboardId === currentArtboard.id) : []),
    [flows, currentArtboard],
  );

  const artboardTitleById = useMemo(
    () => new Map(artboards.map((a) => [a.id, a.title])),
    [artboards],
  );

  // Screen-level flows and stale-selector flows surface as Next-step pills so flows never dead-end
  const nextStepFlows = useMemo(
    () =>
      outgoingFlows.filter(
        (f) => f.triggerSelector === null || selectorStatusByFlowId[f.id] === false,
      ),
    [outgoingFlows, selectorStatusByFlowId],
  );

  const navigateTo = useCallback(
    (targetId: string, transition: FlowTransition = 'fade', pushCurrent = true) => {
      if (!artboards.some((a) => a.id === targetId)) {
        return;
      }
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
      if (pushCurrent && currentArtboardId && currentArtboardId !== targetId) {
        setHistoryStack((prev) => [...prev, currentArtboardId]);
      }
      setActiveTransition(transition);
      setTransitionKey((k) => k + 1);
      setCurrentArtboardId(targetId);
      setSelectorStatusByFlowId({});
      if (transition !== 'instant') {
        transitionTimerRef.current = window.setTimeout(() => {
          transitionTimerRef.current = null;
          setActiveTransition('instant');
        }, 200);
      }
    },
    [artboards, currentArtboardId],
  );

  const handleBack = useCallback(() => {
    const validIds = new Set(artboards.map((a) => a.id));
    const nextStack = [...historyStack];
    while (nextStack.length > 0) {
      const prevId = nextStack.pop()!;
      if (validIds.has(prevId)) {
        setHistoryStack(nextStack);
        setActiveTransition('fade');
        setTransitionKey((k) => k + 1);
        setCurrentArtboardId(prevId);
        setSelectorStatusByFlowId({});
        return;
      }
    }
  }, [artboards, historyStack]);

  const handleRestart = useCallback(() => {
    const startId = resolvePrototypeStartArtboardId({
      board,
      artboards,
      selectedArtboardIds,
      flows,
    });
    if (!startId) {
      return;
    }
    setHistoryStack([]);
    setActiveTransition('fade');
    setTransitionKey((k) => k + 1);
    setCurrentArtboardId(startId);
    setSelectorStatusByFlowId({});
  }, [board, artboards, selectedArtboardIds, flows]);

  const syncPrototypeIframe = useCallback(
    (iframeEl: HTMLIFrameElement | null) => {
      const win = iframeEl?.contentWindow;
      if (!win || !currentArtboard) {
        return;
      }
      const wired = outgoingFlows
        .filter((f) => f.triggerSelector !== null)
        .map((f) => ({ id: f.id, triggerSelector: f.triggerSelector }));
      win.postMessage({ type: 'oc:set-mode', mode: 'prototype' }, '*');
      win.postMessage({ type: 'oc:set-flows', flows: wired }, '*');
      win.postMessage({ type: 'oc:set-show-hotspots', show: showHotspots }, '*');
      win.postMessage({ type: 'oc:check-flow-selectors', flows: wired }, '*');
    },
    [currentArtboard, outgoingFlows, showHotspots],
  );

  useEffect(() => {
    syncPrototypeIframe(iframeRef.current);
  }, [syncPrototypeIframe]);

  // Listen to isolated prototype iframe postMessage events
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow;
      if (!expectedWin || event.source !== expectedWin) {
        return;
      }
      const msg = event.data as Partial<IframeBridgeEvent> | null;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      if (msg.type === 'oc:ready') {
        syncPrototypeIframe(iframeRef.current);
        return;
      }
      if (msg.type === 'oc:flow-navigate' && typeof msg.flowId === 'string') {
        const flow = outgoingFlows.find((f) => f.id === msg.flowId);
        if (flow) {
          navigateTo(flow.toArtboardId, flow.transition, true);
        }
        return;
      }
      if (msg.type === 'oc:flow-dead-click') {
        expectedWin.postMessage({ type: 'oc:flash-hotspots', durationMs: 600 }, '*');
        return;
      }
      if (msg.type === 'oc:flow-selector-status' && msg.statusByFlowId) {
        setSelectorStatusByFlowId(msg.statusByFlowId);
        return;
      }
      if (msg.type === 'oc:prototype-shortcut') {
        switch (msg.shortcut) {
          case 'escape':
            onExit();
            break;
          case 'back':
            handleBack();
            break;
          case 'restart':
            handleRestart();
            break;
          case 'hotspots':
            setShowHotspots((v) => !v);
            break;
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [syncPrototypeIframe, outgoingFlows, navigateTo, onExit, handleBack, handleRestart]);

  // Host-level keyboard shortcuts when focus is outside iframe
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
      } else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        handleBack();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleRestart();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setShowHotspots((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onExit, handleBack, handleRestart]);

  const srcdoc = useMemo(() => {
    if (!currentArtboard) {
      return '';
    }
    return renderArtboardDocument({
      artboard: currentArtboard,
      boardTokensCss: board.tokensCss,
      boardFonts,
      vendorBaseUrl,
      bridgeScript: buildIframeBridgeScript(currentArtboard.id, { initialMode: 'prototype' }),
      pauseAnimations: false,
    });
  }, [currentArtboard, board.tokensCss, boardFonts, vendorBaseUrl]);

  if (!currentArtboard) {
    return null;
  }

  const fitScale = Math.min(
    1,
    Math.max(0.2, (stageSize.width - 64) / currentArtboard.width),
    Math.max(0.2, (stageSize.height - 96) / currentArtboard.height),
  );
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const isPinnedStart = board.prototypeStartArtboardId === currentArtboard.id;
  const transitionClass =
    activeTransition === 'fade'
      ? 'oc-proto-fade'
      : activeTransition === 'slide-left'
        ? 'oc-proto-slide-left'
        : '';

  return (
    <div
      data-testid="prototype-player"
      className="fixed top-11 inset-x-0 bottom-0 z-30 flex flex-col"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      {/* Centered stage */}
      <div
        ref={stageRef}
        className="flex-1 overflow-auto flex items-center justify-center p-6 pb-20"
      >
        <div
          key={`${currentArtboard.id}-${transitionKey}`}
          data-testid="prototype-stage-frame"
          data-transition={activeTransition}
          className={`rounded-xl overflow-hidden border shadow-2xl shrink-0 ${transitionClass}`}
          style={{
            width: currentArtboard.width * scale,
            height: currentArtboard.height * scale,
            borderColor: 'var(--oc-border-strong)',
            boxShadow: 'var(--oc-shadow-lg)',
          }}
        >
          <iframe
            ref={iframeRef}
            title={`Prototype: ${currentArtboard.title}`}
            data-testid="prototype-iframe"
            data-artboard-id={currentArtboard.id}
            sandbox="allow-scripts"
            srcDoc={srcdoc}
            style={{
              width: currentArtboard.width,
              height: currentArtboard.height,
              transform: `scale(${scale})`,
              transformOrigin: '0 0',
            }}
            className="block bg-white border-0"
          />
        </div>
      </div>

      {/* Floating bottom player bar */}
      <div
        data-testid="prototype-player-bar"
        className="oc-dock fixed bottom-5 left-1/2 -translate-x-1/2 z-40 h-11 px-2.5 flex items-center gap-1.5 max-w-[calc(100vw-32px)] overflow-x-auto"
      >
        <button
          type="button"
          data-testid="proto-back-btn"
          aria-label="Back"
          title="Back (Backspace / Alt+←)"
          disabled={historyStack.length === 0}
          onClick={handleBack}
          className="h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-35 cursor-pointer hover:bg-white/5 shrink-0"
          style={{ color: 'var(--oc-text)' }}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back
        </button>

        <button
          type="button"
          data-testid="proto-restart-btn"
          aria-label="Restart"
          title="Restart prototype (R)"
          onClick={handleRestart}
          className="h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-white/5 shrink-0"
          style={{ color: 'var(--oc-text)' }}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Restart
        </button>

        <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />

        <select
          aria-label="Jump to screen"
          data-testid="proto-screen-jumper"
          value={currentArtboard.id}
          onChange={(e) => navigateTo(e.target.value, 'fade', true)}
          className="h-7 px-2 rounded-md text-[11px] font-medium border focus:outline-none shrink-0"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          {artboards.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
        </select>

        <button
          type="button"
          data-testid="proto-pin-start-btn"
          aria-label={isPinnedStart ? 'Clear Start Screen' : 'Pin Start Screen'}
          title={isPinnedStart ? 'Clear pinned Start Screen' : 'Pin current screen as Start Screen'}
          onClick={() => onTogglePrototypeStart(currentArtboard.id, !isPinnedStart)}
          className="h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer border shrink-0"
          style={{
            background: isPinnedStart ? 'var(--oc-accent-soft)' : 'transparent',
            borderColor: isPinnedStart ? 'var(--oc-accent)' : 'transparent',
            color: isPinnedStart ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
          }}
        >
          <Flag className="w-3 h-3" />
          {isPinnedStart ? 'Start' : 'Pin Start'}
        </button>

        {nextStepFlows.length > 0 && (
          <>
            <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
            <div className="flex items-center gap-1 shrink-0" data-testid="proto-next-steps">
              {nextStepFlows.map((f) => {
                const targetTitle = artboardTitleById.get(f.toArtboardId) ?? 'Next';
                const label = f.label || `→ ${targetTitle}`;
                return (
                  <button
                    key={f.id}
                    type="button"
                    data-testid={`proto-next-step-${f.id}`}
                    onClick={() => navigateTo(f.toArtboardId, f.transition, true)}
                    className="h-7 px-2.5 rounded-full text-[11px] font-medium cursor-pointer border shrink-0"
                    style={{
                      background: 'var(--oc-accent-soft)',
                      borderColor: 'var(--oc-accent)',
                      color: 'var(--oc-accent)',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />

        <button
          type="button"
          data-testid="proto-hotspots-btn"
          aria-label="Toggle Hotspots"
          title="Toggle clickable hotspots (H)"
          onClick={() => setShowHotspots((v) => !v)}
          className="h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer border shrink-0"
          style={{
            background: showHotspots ? 'var(--oc-accent-soft)' : 'transparent',
            borderColor: showHotspots ? 'var(--oc-accent)' : 'transparent',
            color: showHotspots ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
          }}
        >
          <Sparkles className="w-3 h-3" />
          Hotspots
        </button>

        <div
          className="inline-flex items-center p-0.5 rounded-md border shrink-0"
          style={{ background: 'var(--oc-surface-2)', borderColor: 'var(--oc-border)' }}
        >
          <button
            type="button"
            onClick={() => setZoomMode('fit')}
            className="h-6 px-2 rounded text-[10.5px] font-medium cursor-pointer"
            style={{
              background: zoomMode === 'fit' ? 'var(--oc-surface)' : 'transparent',
              color: zoomMode === 'fit' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            }}
          >
            Fit
          </button>
          <button
            type="button"
            onClick={() => setZoomMode('100')}
            className="h-6 px-2 rounded text-[10.5px] font-medium cursor-pointer"
            style={{
              background: zoomMode === '100' ? 'var(--oc-surface)' : 'transparent',
              color: zoomMode === '100' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            }}
          >
            100%
          </button>
        </div>

        <button
          type="button"
          data-testid="proto-exit-btn"
          aria-label="Exit Prototype"
          title="Return to Design (Esc)"
          onClick={onExit}
          className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer hover:bg-white/5 shrink-0"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
