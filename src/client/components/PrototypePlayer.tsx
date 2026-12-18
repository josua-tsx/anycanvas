import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  GitBranch,
  MousePointerClick,
  PanelLeftClose,
  RotateCcw,
  Star,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type { Artboard, Board, BoardFont, Flow, FlowTransition } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import { resolvePrototypeStartArtboardId } from '../lib/flow-geometry.js';
import {
  buildIframeBridgeScript,
  type IframeBridgeEvent,
  postToIframe,
} from '../lib/iframe-bridge.js';
import {
  classifyPrototypeScreens,
  type PrototypeScreenTab,
  resolveDefaultPrototypeTab,
} from '../lib/prototype-filter.js';
import { computeSingleViewStageMetrics } from '../lib/single-view-layout.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { CloudEmblem } from './CloudEmblem.js';
import { PrototypeWatchOverlay } from './PrototypeWatchOverlay.js';

export interface PrototypePlayerProps {
  board: Board;
  artboards: Artboard[];
  flows: Flow[];
  selectedArtboardIds: string[];
  loadedBoardId: string | null;
  boardFonts: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onTogglePrototypeStart: (artboardId: string, nextStart: boolean) => void;
  onWireFlows: (artboardId: string) => void;
  onExit: () => void;
  commentMode?: boolean;
  readOnly?: boolean;
  reduceMotion?: boolean;
}

export function PrototypePlayer({
  board,
  artboards,
  flows,
  selectedArtboardIds,
  loadedBoardId,
  boardFonts,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  sidebarOpen,
  onToggleSidebar,
  onTogglePrototypeStart,
  onWireFlows,
  onExit,
  commentMode = false,
  readOnly = false,
  reduceMotion = false,
}: PrototypePlayerProps) {
  const [playerMode, setPlayerMode] = useState<'play' | 'watch'>('play');
  const [currentArtboardId, setCurrentArtboardId] = useState<string | null>(() =>
    resolvePrototypeStartArtboardId({ board, artboards, selectedArtboardIds, flows }),
  );
  const [activeTab, setActiveTab] = useState<PrototypeScreenTab>(() =>
    resolveDefaultPrototypeTab(flows),
  );
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [showHotspots, setShowHotspots] = useState(false);
  const [hotspotsPopoverOpen, setHotspotsPopoverOpen] = useState(false);
  const [zoomMode, setZoomMode] = useState<'fit' | '100'>('fit');
  const [stageSize, setStageSize] = useState({ width: 1200, height: 800 });
  const [activeTransition, setActiveTransition] = useState<FlowTransition>('instant');
  const [transitionKey, setTransitionKey] = useState(0);
  const [selectorStatusByFlowId, setSelectorStatusByFlowId] = useState<Record<string, boolean>>({});
  const [playerContainer, setPlayerContainer] = useState<HTMLDivElement | null>(null);
  const initialSidebarOpenRef = useRef(sidebarOpen);
  const sidebarToggledRef = useRef(false);
  if (sidebarOpen !== initialSidebarOpenRef.current) {
    sidebarToggledRef.current = true;
  }
  const sidebarToggled = sidebarToggledRef.current;
  const sidebarPresence = useAnimatedPresence(sidebarOpen, 270);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const hotspotsPopoverRef = useRef<HTMLDivElement | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const lastBoardIdRef = useRef<string>(board.id);

  // Measure stage for Fit | 100% scaling
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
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

  // Dismiss empty-hotspots popover on outside pointerdown or window blur
  useEffect(() => {
    if (!hotspotsPopoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (hotspotsPopoverRef.current && !hotspotsPopoverRef.current.contains(e.target as Node)) {
        setHotspotsPopoverOpen(false);
      }
    };
    const onBlur = () => setHotspotsPopoverOpen(false);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [hotspotsPopoverOpen]);

  // Handle board switches & external WS deletions gated on loadedBoardId === board.id
  useEffect(() => {
    if (loadedBoardId !== board.id) return;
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
      setActiveTab(resolveDefaultPrototypeTab(flows));
      setHistoryStack([]);
      setActiveTransition('instant');
      setSelectorStatusByFlowId({});
      setHotspotsPopoverOpen(false);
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

  const classified = useMemo(
    () => classifyPrototypeScreens(artboards, flows, board.prototypeStartArtboardId ?? null),
    [artboards, flows, board.prototypeStartArtboardId],
  );

  const visibleScreens = useMemo(() => {
    if (activeTab === 'connected') return classified.connected;
    if (activeTab === 'explorations') return classified.explorations;
    return classified.all;
  }, [activeTab, classified]);

  const stepperList = visibleScreens.length > 0 ? visibleScreens : classified.all;
  const stepperIndex = currentArtboard
    ? stepperList.findIndex((a) => a.id === currentArtboard.id)
    : -1;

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
      if (!artboards.some((a) => a.id === targetId)) return;
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
      if (pushCurrent && currentArtboardId && currentArtboardId !== targetId) {
        setHistoryStack((prev) => [...prev, currentArtboardId]);
      }
      setHotspotsPopoverOpen(false);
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
        setHotspotsPopoverOpen(false);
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
    if (!startId) return;
    setHistoryStack([]);
    setHotspotsPopoverOpen(false);
    setActiveTransition('fade');
    setTransitionKey((k) => k + 1);
    setCurrentArtboardId(startId);
    setSelectorStatusByFlowId({});
  }, [board, artboards, selectedArtboardIds, flows]);

  const handleStep = useCallback(
    (delta: -1 | 1) => {
      if (stepperList.length === 0) return;
      const baseIndex = Math.max(stepperIndex, 0);
      const nextIndex = (baseIndex + delta + stepperList.length) % stepperList.length;
      const nextArtboard = stepperList[nextIndex];
      if (nextArtboard && nextArtboard.id !== currentArtboardId) {
        navigateTo(nextArtboard.id, 'fade', true);
      }
    },
    [currentArtboardId, navigateTo, stepperIndex, stepperList],
  );

  const syncPrototypeIframe = useCallback(
    (iframeEl: HTMLIFrameElement | null) => {
      const win = iframeEl?.contentWindow;
      if (!win || !currentArtboard) return;
      const wired = outgoingFlows
        .filter((f) => f.triggerSelector !== null)
        .map((f) => ({ id: f.id, triggerSelector: f.triggerSelector }));
      postToIframe(win, { type: 'oc:set-mode', mode: commentMode ? 'comment' : 'prototype' });
      postToIframe(win, { type: 'oc:set-flows', flows: wired });
      postToIframe(win, {
        type: 'oc:set-show-hotspots',
        show: showHotspots && clickableAreaCount > 0,
      });
      postToIframe(win, { type: 'oc:check-flow-selectors', flows: wired });
    },
    [clickableAreaCount, commentMode, currentArtboard, outgoingFlows, showHotspots],
  );

  useEffect(() => {
    syncPrototypeIframe(iframeRef.current);
  }, [syncPrototypeIframe]);

  // Listen to isolated prototype iframe postMessage events
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow;
      if (!expectedWin || event.source !== expectedWin) return;
      const msg = event.data as Partial<IframeBridgeEvent> | null;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'oc:ready') {
        syncPrototypeIframe(iframeRef.current);
        return;
      }
      if (msg.type === 'oc:flow-navigate' && typeof msg.flowId === 'string') {
        setHotspotsPopoverOpen(false);
        const flow = outgoingFlows.find((f) => f.id === msg.flowId);
        if (flow) {
          navigateTo(flow.toArtboardId, flow.transition, true);
        }
        return;
      }
      if (msg.type === 'oc:flow-dead-click') {
        setHotspotsPopoverOpen(false);
        if (clickableAreaCount > 0) {
          postToIframe(expectedWin, { type: 'oc:flash-hotspots', durationMs: 600 });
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
            if (hotspotsPopoverOpen) {
              setHotspotsPopoverOpen(false);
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
            } else {
              setHotspotsPopoverOpen((v) => !v);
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
    hotspotsPopoverOpen,
    navigateTo,
    onExit,
    outgoingFlows,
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
        if (hotspotsPopoverOpen) {
          setHotspotsPopoverOpen(false);
        } else if (playerMode === 'watch') {
          setPlayerMode('play');
        } else {
          onExit();
        }
      } else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
        e.preventDefault();
        handleBack();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStep(-1);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        handleStep(1);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleRestart();
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        if (clickableAreaCount > 0) {
          setShowHotspots((v) => !v);
        } else {
          setHotspotsPopoverOpen((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    clickableAreaCount,
    handleBack,
    handleRestart,
    handleStep,
    hotspotsPopoverOpen,
    onExit,
    playerMode,
  ]);

  const srcdoc = useMemo(() => {
    if (!currentArtboard) return '';
    return renderArtboardDocument({
      artboard: currentArtboard,
      boardTokensCss: board.tokensCss,
      boardFonts,
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
      bridgeScript: buildIframeBridgeScript(currentArtboard.id, { initialMode: 'prototype' }),
      pauseAnimations: false,
      previewNavigationGuard: true,
      scrollbarMode: 'thin',
    });
  }, [currentArtboard, board.tokensCss, boardFonts, vendorBaseUrl, assetBaseUrl, cloudCsp]);

  const connectedIdSet = useMemo(
    () => new Set(classified.connected.map((a) => a.id)),
    [classified.connected],
  );

  if (!currentArtboard) return null;

  const stagePaddingX = sidebarOpen ? 296 : 48;
  const stagePaddingY = 146;
  const fitScale = Math.min(
    1,
    Math.max(0.2, (stageSize.width - stagePaddingX) / currentArtboard.width),
    Math.max(0.2, (stageSize.height - 168) / currentArtboard.height),
  );
  const fullMetrics = computeSingleViewStageMetrics({
    artboardWidth: currentArtboard.width,
    artboardHeight: currentArtboard.height,
    stageWidth: stageSize.width,
    stageHeight: stageSize.height,
    zoomMode: '100',
    paddingX: stagePaddingX,
    paddingY: stagePaddingY,
  });
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const frameWidth = zoomMode === 'fit' ? currentArtboard.width * scale : fullMetrics.wrapperWidth;
  const frameHeight =
    zoomMode === 'fit' ? currentArtboard.height * scale : fullMetrics.wrapperHeight;
  const iframeWidth = currentArtboard.width;
  const iframeHeight = zoomMode === 'fit' ? currentArtboard.height : fullMetrics.iframeHeight;
  const isPinnedStart = board.prototypeStartArtboardId === currentArtboard.id;
  const displayIndex = stepperIndex >= 0 ? stepperIndex + 1 : 1;
  const displayTotal = stepperList.length;
  const transitionClass =
    activeTransition === 'fade'
      ? 'oc-proto-fade'
      : activeTransition === 'slide-left'
        ? 'oc-proto-slide-left'
        : '';

  const tabs: { id: PrototypeScreenTab; label: string; count: number }[] = [
    { id: 'connected', label: 'Connected', count: classified.connected.length },
    { id: 'explorations', label: 'Explore', count: classified.explorations.length },
    { id: 'all', label: 'All', count: classified.all.length },
  ];

  return (
    <div
      ref={setPlayerContainer}
      data-testid="prototype-player"
      className="canvas-grid-bg fixed inset-0 z-30 flex overflow-hidden"
      style={{ color: 'var(--oc-text)' }}
    >
      {/* First-v4 Canvas Atmosphere */}
      <CanvasAtmosphere />

      {/* Top mode switcher: Edit flow | Play | Watch (P07/P08/T08) */}
      <div
        data-testid="prototype-mode-bar"
        className="fixed top-4 left-1/2 -translate-x-1/2 z-40 oc-glass-pill px-1 py-1 rounded-full flex items-center gap-0.5 select-none max-w-[calc(100vw-2rem)]"
        style={{ color: 'var(--oc-text)' }}
      >
        {!readOnly && (
          <button
            type="button"
            data-testid="prototype-mode-edit-flow"
            onClick={() => onWireFlows(currentArtboard.id)}
            className="h-7 px-2.5 rounded-full text-[11.5px] font-medium cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <GitBranch className="w-3 h-3" />
            <span>Edit flow</span>
          </button>
        )}
        <button
          type="button"
          data-testid="prototype-mode-play"
          onClick={() => setPlayerMode('play')}
          className="h-7 px-3 rounded-full text-[11.5px] font-medium cursor-pointer whitespace-nowrap"
          style={
            playerMode === 'play'
              ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
              : { color: 'var(--oc-text-muted)' }
          }
        >
          Play
        </button>
        <button
          type="button"
          data-testid="prototype-mode-watch"
          onClick={() => setPlayerMode('watch')}
          className="h-7 px-3 rounded-full text-[11.5px] font-medium cursor-pointer whitespace-nowrap"
          style={
            playerMode === 'watch'
              ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
              : { color: 'var(--oc-text-muted)' }
          }
        >
          Watch
        </button>
      </div>

      {/* Island 2: Floating 248px Left Cloud Crest Sidebar (desktop/tablet) */}
      {sidebarPresence.mounted && (
        <aside
          data-testid="proto-screens-drawer"
          data-state={sidebarPresence.state}
          data-morph={sidebarToggled ? 'true' : 'false'}
          className="oc-glass-panel oc-sidebar-morph hidden sm:block fixed top-4 left-4 z-35 rounded-[22px] overflow-hidden select-none"
        >
          <div className="oc-sidebar-morph-inner flex flex-col">
            {/* Photographic Cloud Crest + Integrated Underline Tabs */}
            <div className="oc-cloud-crest px-3.5 pt-3.5 pb-0 shrink-0">
              <div className="relative z-10 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CloudEmblem variant="tile" size={34} />
                    <div className="min-w-0 flex flex-col">
                      <span
                        className="text-[13px] font-bold leading-tight tracking-[-0.015em] truncate"
                        style={{ color: 'var(--oc-text)' }}
                      >
                        Prototype
                      </span>
                      <span
                        className="text-[10.5px] font-medium leading-tight truncate"
                        style={{ color: 'var(--oc-text-subtle)' }}
                      >
                        {board.name}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Collapse sidebar"
                    title="Collapse sidebar"
                    onClick={onToggleSidebar}
                    className="oc-icon-orb"
                  >
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-3.5">
                  {tabs.map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        data-testid={`proto-tab-${tab.id}`}
                        onClick={() => setActiveTab(tab.id)}
                        className="pb-2.5 text-[11.5px] inline-flex items-center gap-1 border-b-2 transition-colors cursor-pointer"
                        style={{
                          borderColor: active ? 'var(--oc-brand)' : 'transparent',
                          color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                          fontWeight: active ? 700 : 500,
                        }}
                      >
                        <span>{tab.label}</span>
                        <span
                          className="oc-font-mono text-[10px] tabular-nums"
                          style={{ color: active ? 'var(--oc-accent)' : 'var(--oc-text-subtle)' }}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Scrollable screens + clickable areas */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3.5 flex flex-col gap-4">
              <div className="flex flex-col gap-0.5">
                {visibleScreens.length === 0 ? (
                  <div
                    className="px-2 py-3 text-[11.5px] leading-relaxed rounded-lg"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    {activeTab === 'connected'
                      ? 'No screens wired in a flow yet.'
                      : 'No unlinked exploration screens.'}
                  </div>
                ) : (
                  visibleScreens.map((a) => {
                    const isActive = a.id === currentArtboard.id;
                    const isStart = board.prototypeStartArtboardId === a.id;
                    const isDraft = !connectedIdSet.has(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        data-testid={`proto-drawer-screen-${a.id}`}
                        data-active={isActive ? 'true' : 'false'}
                        onClick={() => navigateTo(a.id, 'fade', true)}
                        className="oc-tree-row !px-2.5 text-left text-[12.5px] cursor-pointer"
                        style={{
                          color: isActive ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                          fontWeight: isActive ? 600 : 400,
                        }}
                      >
                        <span className="truncate">{a.title}</span>
                        {isStart ? (
                          <span
                            className="oc-font-mono px-1.5 py-0.5 rounded-full text-[9px] font-semibold uppercase shrink-0"
                            style={{
                              background: 'var(--oc-accent-soft)',
                              color: 'var(--oc-accent)',
                            }}
                          >
                            START
                          </span>
                        ) : isDraft ? (
                          <span
                            className="oc-font-mono text-[9px] font-medium uppercase shrink-0"
                            style={{ color: 'var(--oc-text-subtle)' }}
                          >
                            DRAFT
                          </span>
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>

              <div
                className="pt-3 flex flex-col gap-1.5"
                style={{ borderTop: '1px solid var(--oc-border)' }}
              >
                <div className="px-1.5 flex items-center justify-between">
                  <span
                    className="text-[10.5px] font-bold uppercase tracking-[0.06em]"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    Clickable Areas
                  </span>
                  <span
                    className="oc-font-mono text-[10.5px] tabular-nums"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    {outgoingFlows.length}
                  </span>
                </div>

                {outgoingFlows.length === 0 ? (
                  <div className="px-1.5 flex flex-col gap-1.5">
                    <p
                      className="text-[11.5px] leading-relaxed"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      No clickable areas on this screen.
                    </p>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => onWireFlows(currentArtboard.id)}
                        className="self-start text-[11.5px] font-semibold cursor-pointer inline-flex items-center gap-1"
                        style={{ color: 'var(--oc-accent)' }}
                      >
                        <span>Wire elements in Flow (F)</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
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
                          className="p-2 rounded-lg border text-left flex flex-col gap-1 cursor-pointer transition-colors"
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
            </div>

            {/* Footer: Back / Restart (R) / Set Start */}
            <div
              className="px-3 py-2.5 border-t flex items-center justify-between gap-1.5 shrink-0"
              style={{ borderColor: 'var(--oc-border)' }}
            >
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="proto-back-btn"
                  aria-label="Back"
                  title="Back (Backspace / Alt+←)"
                  disabled={historyStack.length === 0}
                  onClick={handleBack}
                  className="w-7 h-7 rounded-full inline-flex items-center justify-center disabled:opacity-35 cursor-pointer transition-colors"
                  style={{ background: 'var(--oc-orb)', color: 'var(--oc-text-muted)' }}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="proto-restart-btn"
                  aria-label="Restart"
                  title="Restart prototype (R)"
                  onClick={handleRestart}
                  className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                  style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Restart (R)</span>
                </button>
              </div>
              {!readOnly && (
                <button
                  type="button"
                  data-testid="proto-pin-start-btn"
                  aria-label={isPinnedStart ? 'Clear Start Screen' : 'Set Start'}
                  title={
                    isPinnedStart ? 'Clear Start Screen' : 'Set current screen as Start Screen'
                  }
                  onClick={() => onTogglePrototypeStart(currentArtboard.id, !isPinnedStart)}
                  className="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                  style={{
                    background: isPinnedStart ? 'var(--oc-accent-soft)' : 'var(--oc-orb)',
                    color: isPinnedStart ? 'var(--oc-accent)' : 'var(--oc-text)',
                  }}
                >
                  <Star className="w-3 h-3" fill={isPinnedStart ? 'currentColor' : 'none'} />
                  <span>{isPinnedStart ? 'Start' : 'Set Start'}</span>
                </button>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Overflow-safe recessed stage */}
      <div
        ref={stageRef}
        data-testid="prototype-stage"
        className={`relative z-10 flex-1 ${
          zoomMode === '100' ? 'overflow-y-hidden overflow-x-auto' : 'overflow-auto'
        } flex pt-[68px] pb-[78px] px-4 ${sidebarOpen ? 'sm:pl-[276px] sm:pr-6' : 'sm:px-6'}`}
      >
        <div
          key={`${currentArtboard.id}-${transitionKey}`}
          data-testid="prototype-stage-frame"
          data-transition={activeTransition}
          className={`relative m-auto rounded-xl overflow-hidden border shadow-2xl shrink-0 ${transitionClass}`}
          style={{
            width: frameWidth,
            height: frameHeight,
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
              width: iframeWidth,
              height: iframeHeight,
              transform: scale !== 1 ? `scale(${scale})` : undefined,
              transformOrigin: '0 0',
              backgroundColor: 'transparent',
              colorScheme: 'light',
            }}
            className="block border-0"
          />
          {playerMode === 'watch' && (
            <PrototypeWatchOverlay
              flows={flows}
              artboards={artboards}
              currentArtboardId={currentArtboard.id}
              scale={scale}
              iframeRef={iframeRef}
              reduceMotion={reduceMotion}
              sidebarOpen={sidebarOpen}
              portalContainer={playerContainer}
              onNavigateStep={(step) => {
                setHistoryStack((prev) => [...prev, currentArtboard.id]);
                setActiveTransition(step.transition);
                setTransitionKey((k) => k + 1);
                setCurrentArtboardId(step.toArtboardId);
              }}
              onRestartOrigin={(originId) => {
                setHistoryStack([]);
                setActiveTransition('instant');
                setCurrentArtboardId(originId);
              }}
              onExitWatch={() => setPlayerMode('play')}
            />
          )}
        </div>
      </div>

      {/* Island 3: Monochrome Bottom Stepper Dock */}
      <div
        ref={hotspotsPopoverRef}
        className={`fixed bottom-[18px] z-40 flex flex-col items-center gap-2 -translate-x-1/2 left-1/2 ${
          sidebarOpen ? 'sm:left-[calc(50%+124px)]' : ''
        }`}
      >
        {hotspotsPopoverOpen && clickableAreaCount === 0 && (
          <div
            data-testid="proto-hotspots-empty-popover"
            className="oc-glass-panel rounded-2xl p-3 w-64 flex flex-col gap-2.5"
          >
            <div className="flex items-start gap-2">
              <GitBranch
                className="w-4 h-4 shrink-0 mt-0.5"
                style={{ color: 'var(--oc-accent)' }}
              />
              <div className="flex flex-col gap-0.5">
                <span className="text-[12px] font-semibold" style={{ color: 'var(--oc-text)' }}>
                  No hotspots on this screen
                </span>
                <span
                  className="text-[11px] leading-snug"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  {readOnly
                    ? 'This screen has no interactive hotspots.'
                    : 'Wire a button, card, or screen in Flow mode to make it clickable.'}
                </span>
              </div>
            </div>
            {!readOnly && (
              <button
                type="button"
                data-testid="proto-wire-flows-btn"
                onClick={() => {
                  setHotspotsPopoverOpen(false);
                  onWireFlows(currentArtboard.id);
                }}
                className="h-8 px-3 rounded-xl text-[12px] font-semibold text-white cursor-pointer flex items-center justify-center gap-1.5"
                style={{ background: 'var(--oc-brand)' }}
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>Wire elements in Flow (F)</span>
              </button>
            )}
          </div>
        )}

        <div
          data-testid="prototype-dock"
          className="oc-dock h-11 px-2 rounded-full flex items-center gap-1 select-none"
        >
          <button
            type="button"
            data-testid="proto-step-prev-btn"
            aria-label="Previous screen"
            title="Previous screen (←)"
            onClick={() => handleStep(-1)}
            disabled={displayTotal <= 1}
            className="w-7 h-7 rounded-full inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span
            data-testid="proto-step-counter"
            className="px-1.5 font-mono text-[11px] tabular-nums"
            style={{ color: 'var(--oc-text)' }}
          >
            {displayIndex} / {displayTotal}
          </span>

          <button
            type="button"
            data-testid="proto-step-next-btn"
            aria-label="Next screen"
            title="Next screen (→)"
            onClick={() => handleStep(1)}
            disabled={displayTotal <= 1}
            className="w-7 h-7 rounded-full inline-flex items-center justify-center disabled:opacity-35 cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <span className="w-px h-4 mx-0.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

          <button
            type="button"
            data-testid="proto-hotspots-btn"
            aria-label={`Hotspots (${clickableAreaCount})`}
            title={
              clickableAreaCount === 0
                ? readOnly
                  ? 'No hotspots on this screen'
                  : 'No hotspots wired. Click to wire in Flow'
                : 'Toggle Hotspots (H)'
            }
            onClick={() => {
              if (clickableAreaCount > 0) {
                setShowHotspots((v) => !v);
              } else {
                setHotspotsPopoverOpen((v) => !v);
              }
            }}
            className="h-7 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            style={{
              background:
                showHotspots && clickableAreaCount > 0
                  ? 'var(--oc-accent-soft)'
                  : hotspotsPopoverOpen
                    ? 'var(--oc-surface-2)'
                    : 'transparent',
              color:
                showHotspots && clickableAreaCount > 0
                  ? 'var(--oc-accent)'
                  : 'var(--oc-text-muted)',
            }}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Hotspots ({clickableAreaCount})</span>
          </button>

          <span className="w-px h-4 mx-0.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

          <button
            type="button"
            data-testid="proto-zoom-toggle-btn"
            onClick={() => setZoomMode((z) => (z === 'fit' ? '100' : 'fit'))}
            className="h-7 px-2.5 rounded-full font-mono text-[11px] font-medium cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--oc-text)' }}
          >
            {zoomMode === 'fit' ? 'Fit' : '100%'}
          </button>
        </div>
      </div>
    </div>
  );
}
