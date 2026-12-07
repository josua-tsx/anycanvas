import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Eye,
  GitBranch,
  MousePointerClick,
  RotateCcw,
  Star,
} from 'lucide-react';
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
  sidebarOpen: boolean;
  onTogglePrototypeStart: (artboardId: string, nextStart: boolean) => void;
  onWireFlows: () => void;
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
  sidebarOpen,
  onTogglePrototypeStart,
  onWireFlows,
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
  const [screenPickerOpen, setScreenPickerOpen] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const lastBoardIdRef = useRef<string>(board.id);

  // Measure stage for Fit | 100% scaling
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

  // Dismiss custom Screen Picker on outside pointerdown or window blur
  useEffect(() => {
    if (!screenPickerOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setScreenPickerOpen(false);
      }
    };
    const onBlur = () => setScreenPickerOpen(false);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [screenPickerOpen]);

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
      setScreenPickerOpen(false);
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

  const clickableAreaCount = useMemo(
    () =>
      outgoingFlows.filter(
        (f) => f.triggerSelector !== null && selectorStatusByFlowId[f.id] !== false,
      ).length,
    [outgoingFlows, selectorStatusByFlowId],
  );

  const artboardTitleById = useMemo(
    () => new Map(artboards.map((a) => [a.id, a.title])),
    [artboards],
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
      setScreenPickerOpen(false);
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
      win.postMessage(
        { type: 'oc:set-show-hotspots', show: showHotspots && clickableAreaCount > 0 },
        '*',
      );
      win.postMessage({ type: 'oc:check-flow-selectors', flows: wired }, '*');
    },
    [clickableAreaCount, currentArtboard, outgoingFlows, showHotspots],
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
        setScreenPickerOpen(false);
        const flow = outgoingFlows.find((f) => f.id === msg.flowId);
        if (flow) {
          navigateTo(flow.toArtboardId, flow.transition, true);
        }
        return;
      }
      if (msg.type === 'oc:flow-dead-click') {
        setScreenPickerOpen(false);
        if (clickableAreaCount > 0) {
          expectedWin.postMessage({ type: 'oc:flash-hotspots', durationMs: 600 }, '*');
        }
        return;
      }
      if (msg.type === 'oc:flow-selector-status' && msg.statusByFlowId) {
        setSelectorStatusByFlowId(msg.statusByFlowId);
        return;
      }
      if (msg.type === 'oc:prototype-shortcut') {
        switch (msg.shortcut) {
          case 'escape':
            if (screenPickerOpen) {
              setScreenPickerOpen(false);
            } else {
              onExit();
            }
            break;
          case 'back':
            handleBack();
            break;
          case 'restart':
            handleRestart();
            break;
          case 'hotspots':
            if (clickableAreaCount > 0) {
              setShowHotspots((v) => !v);
            }
            break;
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    clickableAreaCount,
    handleBack,
    handleRestart,
    navigateTo,
    onExit,
    outgoingFlows,
    screenPickerOpen,
    syncPrototypeIframe,
  ]);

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
        if (screenPickerOpen) {
          setScreenPickerOpen(false);
        } else {
          onExit();
        }
      } else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        handleBack();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleRestart();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h') {
        if (clickableAreaCount > 0) {
          e.preventDefault();
          setShowHotspots((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clickableAreaCount, handleBack, handleRestart, onExit, screenPickerOpen]);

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
    Math.max(0.2, (stageSize.width - 48) / currentArtboard.width),
    Math.max(0.2, (stageSize.height - 48) / currentArtboard.height),
  );
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const isPinnedStart = board.prototypeStartArtboardId === currentArtboard.id;
  const currentIndex = artboards.findIndex((a) => a.id === currentArtboard.id);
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
      {/* 40px 3-column docked top sub-bar */}
      <header
        data-testid="prototype-player-bar"
        className="h-10 px-3.5 grid grid-cols-[1fr_auto_1fr] items-center shrink-0 border-b select-none"
        style={{
          background: 'var(--oc-bg)',
          borderColor: 'var(--oc-border)',
        }}
      >
        {/* Left: Back + Restart */}
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            data-testid="proto-back-btn"
            aria-label="Back"
            title="Back (Backspace / Alt+←)"
            disabled={historyStack.length === 0}
            onClick={handleBack}
            className="h-7 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-35 cursor-pointer hover:bg-white/5 shrink-0"
            style={{ color: 'var(--oc-text)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

          <button
            type="button"
            data-testid="proto-restart-btn"
            aria-label="Restart"
            title="Restart prototype (R)"
            onClick={handleRestart}
            className="h-7 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-white/5 shrink-0"
            style={{ color: 'var(--oc-text)' }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restart</span>
          </button>
        </div>

        {/* Center: Custom Screen Picker */}
        <div ref={pickerRef} className="relative flex items-center justify-center">
          <button
            type="button"
            data-testid="proto-screen-picker-btn"
            aria-expanded={screenPickerOpen}
            aria-label="Select prototype screen"
            onClick={() => setScreenPickerOpen((v) => !v)}
            className="h-7 px-2.5 rounded-md inline-flex items-center gap-2 text-[12px] font-medium border cursor-pointer max-w-[260px]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: screenPickerOpen ? 'var(--oc-accent)' : 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <span className="truncate">{currentArtboard.title}</span>
            <span
              className="font-mono text-[10.5px] tabular-nums shrink-0"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              {currentIndex + 1}/{artboards.length}
            </span>
            <ChevronDown className="w-3 h-3 shrink-0" style={{ color: 'var(--oc-text-muted)' }} />
          </button>

          {screenPickerOpen && (
            <div
              data-testid="proto-screen-picker-menu"
              className="oc-glass-panel absolute top-9 left-1/2 -translate-x-1/2 w-64 max-h-72 overflow-y-auto rounded-xl p-1.5 z-50 flex flex-col gap-0.5"
            >
              {artboards.map((a) => {
                const isActive = a.id === currentArtboard.id;
                const isStart = board.prototypeStartArtboardId === a.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    data-testid={`proto-picker-option-${a.id}`}
                    onClick={() => navigateTo(a.id, 'fade', true)}
                    className="h-8 px-2.5 rounded-md text-left text-[12px] flex items-center justify-between gap-2 cursor-pointer"
                    style={{
                      background: isActive ? 'var(--oc-surface-2)' : 'transparent',
                      color: isActive ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                      fontWeight: isActive ? 500 : 400,
                    }}
                  >
                    <span className="truncate">{a.title}</span>
                    {isStart && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[9.5px] font-semibold uppercase shrink-0"
                        style={{
                          background: 'var(--oc-accent-soft)',
                          color: 'var(--oc-accent)',
                        }}
                      >
                        START
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Start Screen + Show Clickable Areas (N) + Fit | 100% */}
        <div className="flex items-center justify-end gap-1.5 min-w-0">
          <button
            type="button"
            data-testid="proto-pin-start-btn"
            aria-label={isPinnedStart ? 'Clear Start Screen' : 'Set as Start'}
            title={isPinnedStart ? 'Clear Start Screen' : 'Set current screen as Start Screen'}
            onClick={() => onTogglePrototypeStart(currentArtboard.id, !isPinnedStart)}
            className="h-7 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            style={{
              background: isPinnedStart ? 'var(--oc-accent-soft)' : 'transparent',
              color: isPinnedStart ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
            }}
          >
            <Star className="w-3.5 h-3.5" fill={isPinnedStart ? 'currentColor' : 'none'} />
            <span>{isPinnedStart ? 'Start Screen' : 'Set as Start'}</span>
          </button>

          <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

          <button
            type="button"
            data-testid="proto-hotspots-btn"
            aria-label={`Show Clickable Areas (${clickableAreaCount})`}
            disabled={clickableAreaCount === 0}
            title={
              clickableAreaCount === 0
                ? 'No clickable areas wired on this screen'
                : 'Show Clickable Areas (H)'
            }
            onClick={() => setShowHotspots((v) => !v)}
            className="h-7 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 whitespace-nowrap"
            style={{
              background:
                showHotspots && clickableAreaCount > 0 ? 'var(--oc-accent-soft)' : 'transparent',
              color:
                showHotspots && clickableAreaCount > 0
                  ? 'var(--oc-accent)'
                  : 'var(--oc-text-muted)',
            }}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Show Clickable Areas ({clickableAreaCount})</span>
          </button>

          <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

          <div
            className="inline-flex items-center p-0.5 rounded-md border shrink-0 font-mono text-[10.5px]"
            style={{ background: 'var(--oc-surface-2)', borderColor: 'var(--oc-border)' }}
          >
            <button
              type="button"
              onClick={() => setZoomMode('fit')}
              className="h-6 px-2 rounded cursor-pointer"
              style={{
                background: zoomMode === 'fit' ? 'var(--oc-surface)' : 'transparent',
                color: zoomMode === 'fit' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                fontWeight: zoomMode === 'fit' ? 600 : 400,
              }}
            >
              Fit
            </button>
            <button
              type="button"
              onClick={() => setZoomMode('100')}
              className="h-6 px-2 rounded cursor-pointer"
              style={{
                background: zoomMode === '100' ? 'var(--oc-surface)' : 'transparent',
                color: zoomMode === '100' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                fontWeight: zoomMode === '100' ? 600 : 400,
              }}
            >
              100%
            </button>
          </div>
        </div>
      </header>

      {/* 0-flow guidance strip (strictly gated on loadedBoardId === board.id && flows.length === 0) */}
      {loadedBoardId === board.id && flows.length === 0 && (
        <div
          data-testid="proto-zero-flow-strip"
          className="h-9 px-4 flex items-center justify-center gap-3 border-b text-[12px] shrink-0"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          <GitBranch className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
          <span>No interactive links wired yet</span>
          <button
            type="button"
            data-testid="proto-wire-flows-btn"
            onClick={onWireFlows}
            className="h-6 px-2.5 rounded-md text-[11px] font-medium text-white cursor-pointer"
            style={{ background: 'var(--oc-brand)' }}
          >
            Wire Flows
          </button>
        </div>
      )}

      {/* Main body: Docked left Screens & Flows drawer + Recessed Stage */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {sidebarOpen && (
          <aside
            data-testid="proto-screens-drawer"
            className="w-[256px] shrink-0 h-full flex flex-col border-r overflow-y-auto px-2.5 py-3 gap-4 select-none"
            style={{
              background: 'var(--oc-bg)',
              borderColor: 'var(--oc-border)',
            }}
          >
            <div className="flex flex-col gap-1">
              <div className="px-1.5 flex items-center justify-between">
                <span
                  className="text-[10px] font-semibold uppercase tracking-[0.07em]"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  Screens
                </span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                  {artboards.length}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                {artboards.map((a) => {
                  const isActive = a.id === currentArtboard.id;
                  const isStart = board.prototypeStartArtboardId === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      data-testid={`proto-drawer-screen-${a.id}`}
                      onClick={() => navigateTo(a.id, 'fade', true)}
                      className="h-8 px-2 rounded-md flex items-center justify-between gap-2 text-left text-[12px] cursor-pointer transition-colors"
                      style={{
                        background: isActive ? 'var(--oc-surface-2)' : 'transparent',
                        color: isActive ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                        fontWeight: isActive ? 500 : 400,
                      }}
                    >
                      <span className="truncate">{a.title}</span>
                      {isStart && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase shrink-0"
                          style={{
                            background: 'var(--oc-accent-soft)',
                            color: 'var(--oc-accent)',
                          }}
                        >
                          START
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="pt-3 flex flex-col gap-1.5"
              style={{ borderTop: '1px solid var(--oc-border)' }}
            >
              <div className="px-1.5 flex items-center justify-between">
                <span
                  className="text-[10px] font-semibold uppercase tracking-[0.07em]"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  Outgoing Links
                </span>
                <span className="font-mono text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                  {outgoingFlows.length}
                </span>
              </div>

              {outgoingFlows.length === 0 ? (
                <p
                  className="px-1.5 text-[11.5px] leading-relaxed"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  No outgoing links from this screen.
                </p>
              ) : (
                <div className="flex flex-col gap-1">
                  {outgoingFlows.map((f) => {
                    const targetTitle = artboardTitleById.get(f.toArtboardId) ?? 'Next';
                    const isStale =
                      f.triggerSelector !== null && selectorStatusByFlowId[f.id] === false;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        data-testid={`proto-outgoing-link-${f.id}`}
                        onClick={() => navigateTo(f.toArtboardId, f.transition, true)}
                        className="p-2 rounded-md border text-left flex flex-col gap-1 cursor-pointer hover:bg-white/5"
                        style={{
                          background: 'var(--oc-surface)',
                          borderColor: isStale ? 'var(--oc-warning)' : 'var(--oc-border)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5 text-[12px] font-medium">
                          <span className="flex items-center gap-1.5 min-w-0">
                            {f.triggerSelector ? (
                              <MousePointerClick
                                className="w-3 h-3 shrink-0"
                                style={{ color: 'var(--oc-accent)' }}
                              />
                            ) : (
                              <ArrowRight
                                className="w-3 h-3 shrink-0"
                                style={{ color: 'var(--oc-accent)' }}
                              />
                            )}
                            <span className="truncate">{f.label || targetTitle}</span>
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1 text-[10.5px]">
                          <span className="truncate" style={{ color: 'var(--oc-text-muted)' }}>
                            → {targetTitle}
                          </span>
                          {isStale && (
                            <span
                              className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-semibold uppercase shrink-0"
                              style={{
                                background: 'var(--oc-warning-bg)',
                                color: 'var(--oc-warning)',
                              }}
                            >
                              <AlertTriangle className="w-2.5 h-2.5" />
                              MISSING TRIGGER
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Overflow-safe recessed stage */}
        <div
          ref={stageRef}
          className="flex-1 overflow-auto flex p-6"
          style={{ background: 'var(--oc-stage-bg)' }}
        >
          <div
            key={`${currentArtboard.id}-${transitionKey}`}
            data-testid="prototype-stage-frame"
            data-transition={activeTransition}
            className={`m-auto rounded-xl overflow-hidden border shadow-2xl shrink-0 ${transitionClass}`}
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
      </div>
    </div>
  );
}
