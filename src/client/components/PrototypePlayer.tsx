import { ChevronLeft, ChevronRight, Eye, GitBranch, Layers } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type {
  Artboard,
  Board,
  BoardFont,
  BoardPage,
  Flow,
  FlowTransition,
} from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { BoardFlowStartsControl } from '../hooks/useBoardFlowStarts.js';
import {
  filterEntitiesByPage,
  resolveFallbackPageId,
  type SidebarPagesControl,
} from '../hooks/useBoardPages.js';
import {
  buildIframeBridgeScript,
  type IframeBridgeEvent,
  postToIframe,
} from '../lib/iframe-bridge.js';
import {
  clusterPrototypeFlows,
  type PrototypeNamedFlow,
  resolveInitialPrototypeScreen,
} from '../lib/prototype-flows.js';
import { computeSingleViewStageMetrics } from '../lib/single-view-layout.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { PrototypeSidebar } from './PrototypeSidebar.js';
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
  pages?: BoardPage[];
  activePageId?: string | null;
  onSelectPage?: (pageId: string) => void;
  pagesControl?: Pick<SidebarPagesControl, 'pages' | 'activePageId' | 'onSelectPage'>;
  flowStartsControl?: BoardFlowStartsControl;
  commentMode?: boolean;
  readOnly?: boolean;
  reduceMotion?: boolean;
}

const EMPTY_PAGES: BoardPage[] = [];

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
  pages: pagesProp,
  activePageId: activePageIdProp,
  onSelectPage: onSelectPageProp,
  pagesControl,
  flowStartsControl,
  commentMode = false,
  readOnly = false,
  reduceMotion = false,
}: PrototypePlayerProps) {
  const pages = pagesProp ?? pagesControl?.pages ?? EMPTY_PAGES;
  const activePageId =
    activePageIdProp !== undefined ? activePageIdProp : pagesControl?.activePageId;
  const onSelectPage = onSelectPageProp ?? pagesControl?.onSelectPage;
  const [internalPageId, setInternalPageId] = useState<string | null>(activePageId ?? null);
  const effectivePageId = useMemo(
    () =>
      pages.length > 0
        ? resolveFallbackPageId(pages, activePageId !== undefined ? activePageId : internalPageId)
        : null,
    [pages, activePageId, internalPageId],
  );
  const activePage = useMemo(
    () => (effectivePageId ? (pages.find((p) => p.id === effectivePageId) ?? null) : null),
    [pages, effectivePageId],
  );
  const pageArtboards = useMemo(
    () => (pages.length > 0 ? filterEntitiesByPage(artboards, pages, effectivePageId) : artboards),
    [artboards, pages, effectivePageId],
  );

  const flowStarts = flowStartsControl?.flowStarts ?? [];
  const clustered = useMemo(
    () =>
      clusterPrototypeFlows({
        pageArtboards,
        flows,
        flowStarts,
        legacyStartArtboardId: board.prototypeStartArtboardId ?? null,
      }),
    [pageArtboards, flows, flowStarts, board.prototypeStartArtboardId],
  );

  const [playerMode, setPlayerMode] = useState<'play' | 'watch'>('play');
  const [currentArtboardId, setCurrentArtboardId] = useState<string | null>(() =>
    resolveInitialPrototypeScreen({ clustered, selectedArtboardIds }),
  );
  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(
    () => clustered.namedFlows[0]?.id ?? null,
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
  const lastPageIdRef = useRef<string | null>(effectivePageId);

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

  // Handle board switches, page switches & external WS deletions gated on loadedBoardId === board.id
  useEffect(() => {
    if (loadedBoardId !== board.id) return;
    if (artboards.length === 0) {
      onExit();
      return;
    }

    if (lastBoardIdRef.current !== board.id) {
      lastBoardIdRef.current = board.id;
      lastPageIdRef.current = effectivePageId;
      const startId = resolveInitialPrototypeScreen({ clustered, selectedArtboardIds });
      setCurrentArtboardId(startId);
      setSelectedFlowId(clustered.namedFlows[0]?.id ?? null);
      setHistoryStack([]);
      setActiveTransition('instant');
      setSelectorStatusByFlowId({});
      setHotspotsPopoverOpen(false);
      return;
    }

    if (lastPageIdRef.current !== effectivePageId) {
      lastPageIdRef.current = effectivePageId;
      const currentOnNewPage =
        currentArtboardId !== null && pageArtboards.some((a) => a.id === currentArtboardId);
      if (!currentOnNewPage) {
        const startId = resolveInitialPrototypeScreen({ clustered, selectedArtboardIds });
        setCurrentArtboardId(startId);
        setSelectedFlowId(clustered.namedFlows[0]?.id ?? null);
        setHistoryStack([]);
        setActiveTransition('instant');
        setSelectorStatusByFlowId({});
        setHotspotsPopoverOpen(false);
      }
      return;
    }

    if (pageArtboards.length === 0) {
      if (currentArtboardId !== null) {
        setCurrentArtboardId(null);
      }
      return;
    }

    const validBoardIds = new Set(artboards.map((a) => a.id));
    if (!currentArtboardId || !validBoardIds.has(currentArtboardId)) {
      const cleanedHistory = historyStack.filter((id) => validBoardIds.has(id));
      if (cleanedHistory.length > 0) {
        const fallbackId = cleanedHistory[cleanedHistory.length - 1]!;
        setHistoryStack(cleanedHistory.slice(0, -1));
        setCurrentArtboardId(fallbackId);
      } else {
        setHistoryStack([]);
        setCurrentArtboardId(resolveInitialPrototypeScreen({ clustered, selectedArtboardIds }));
      }
      setActiveTransition('instant');
    }
  }, [
    loadedBoardId,
    board.id,
    artboards,
    pageArtboards,
    effectivePageId,
    clustered,
    selectedArtboardIds,
    currentArtboardId,
    historyStack,
    onExit,
  ]);

  const currentArtboard = useMemo(
    () => artboards.find((a) => a.id === currentArtboardId) ?? null,
    [artboards, currentArtboardId],
  );

  // Resolve the active Named Flow for the sidebar highlight and Restart/Stepper
  const activeFlow = useMemo(() => {
    if (clustered.namedFlows.length === 0) return null;
    if (selectedFlowId) {
      const explicit = clustered.namedFlows.find((f) => f.id === selectedFlowId);
      if (
        explicit &&
        (!currentArtboardId || explicit.screens.some((s) => s.id === currentArtboardId))
      ) {
        return explicit;
      }
    }
    if (currentArtboardId) {
      const exactStart = clustered.namedFlows.find((f) => f.startArtboardId === currentArtboardId);
      if (exactStart) return exactStart;
      const containing = clustered.namedFlows.find((f) =>
        f.screens.some((s) => s.id === currentArtboardId),
      );
      if (containing) return containing;
    }
    return clustered.namedFlows[0] ?? null;
  }, [clustered.namedFlows, selectedFlowId, currentArtboardId]);

  const stepperList = useMemo(() => {
    if (
      activeFlow &&
      activeFlow.screens.length > 1 &&
      currentArtboard &&
      activeFlow.screens.some((s) => s.id === currentArtboard.id)
    ) {
      return activeFlow.screens;
    }
    return clustered.allPageScreens;
  }, [activeFlow, currentArtboard, clustered.allPageScreens]);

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

  const handleSelectPage = useCallback(
    (nextPageId: string) => {
      if (onSelectPage) {
        onSelectPage(nextPageId);
      } else {
        setInternalPageId(nextPageId);
      }
    },
    [onSelectPage],
  );

  const navigateTo = useCallback(
    (targetId: string, transition: FlowTransition = 'fade', pushCurrent = true) => {
      const targetArt = artboards.find((a) => a.id === targetId);
      if (!targetArt) return;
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
      if (pages.length > 1 && targetArt.pageId && targetArt.pageId !== effectivePageId) {
        handleSelectPage(targetArt.pageId);
      }
      if (transition !== 'instant') {
        transitionTimerRef.current = window.setTimeout(() => {
          transitionTimerRef.current = null;
          setActiveTransition('instant');
        }, 200);
      }
    },
    [artboards, currentArtboardId, effectivePageId, handleSelectPage, pages.length],
  );

  const handleSelectFlow = useCallback(
    (flow: PrototypeNamedFlow) => {
      setSelectedFlowId(flow.id);
      if (flow.startArtboardId !== currentArtboardId) {
        navigateTo(flow.startArtboardId, 'fade', true);
      }
    },
    [currentArtboardId, navigateTo],
  );

  const handleBack = useCallback(() => {
    const validIds = new Set(artboards.map((a) => a.id));
    const nextStack = [...historyStack];
    while (nextStack.length > 0) {
      const prevId = nextStack.pop()!;
      if (validIds.has(prevId)) {
        const prevArt = artboards.find((a) => a.id === prevId);
        setHistoryStack(nextStack);
        setHotspotsPopoverOpen(false);
        setActiveTransition('fade');
        setTransitionKey((k) => k + 1);
        setCurrentArtboardId(prevId);
        setSelectorStatusByFlowId({});
        if (pages.length > 1 && prevArt?.pageId && prevArt.pageId !== effectivePageId) {
          handleSelectPage(prevArt.pageId);
        }
        return;
      }
    }
  }, [artboards, effectivePageId, handleSelectPage, historyStack, pages.length]);

  const handleRestart = useCallback(() => {
    const startId =
      activeFlow?.startArtboardId ??
      resolveInitialPrototypeScreen({ clustered, selectedArtboardIds });
    if (!startId) return;
    setHistoryStack([]);
    setHotspotsPopoverOpen(false);
    setActiveTransition('fade');
    setTransitionKey((k) => k + 1);
    setCurrentArtboardId(startId);
    setSelectorStatusByFlowId({});
  }, [activeFlow, clustered, selectedArtboardIds]);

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
        .map((f) => ({
          id: f.id,
          triggerSelector: f.triggerSelector,
          targetTitle: artboardTitleById.get(f.toArtboardId) ?? 'Next',
        }));
      postToIframe(win, { type: 'oc:set-mode', mode: commentMode ? 'comment' : 'prototype' });
      postToIframe(win, { type: 'oc:set-flows', flows: wired });
      postToIframe(win, {
        type: 'oc:set-show-hotspots',
        show: showHotspots && clickableAreaCount > 0,
      });
      postToIframe(win, { type: 'oc:check-flow-selectors', flows: wired });
    },
    [
      artboardTitleById,
      clickableAreaCount,
      commentMode,
      currentArtboard,
      outgoingFlows,
      showHotspots,
    ],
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

  const firstPopulatedOtherPage = useMemo(() => {
    if (pages.length <= 1) return null;
    for (const p of pages) {
      if (p.id === effectivePageId) continue;
      if (filterEntitiesByPage(artboards, pages, p.id).length > 0) {
        return p;
      }
    }
    return null;
  }, [artboards, effectivePageId, pages]);

  const isEmptyPage = pageArtboards.length === 0;
  if (!currentArtboard && !isEmptyPage) {
    return null;
  }

  const stagePaddingX = sidebarOpen ? 296 : 48;
  const stagePaddingY = 146;
  const fitScale = currentArtboard
    ? Math.min(
        1,
        Math.max(0.2, (stageSize.width - stagePaddingX) / currentArtboard.width),
        Math.max(0.2, (stageSize.height - 168) / currentArtboard.height),
      )
    : 1;
  const fullMetrics = currentArtboard
    ? computeSingleViewStageMetrics({
        artboardWidth: currentArtboard.width,
        artboardHeight: currentArtboard.height,
        stageWidth: stageSize.width,
        stageHeight: stageSize.height,
        zoomMode: '100',
        paddingX: stagePaddingX,
        paddingY: stagePaddingY,
      })
    : null;
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const frameWidth = currentArtboard
    ? zoomMode === 'fit'
      ? currentArtboard.width * scale
      : fullMetrics!.wrapperWidth
    : 0;
  const frameHeight = currentArtboard
    ? zoomMode === 'fit'
      ? currentArtboard.height * scale
      : fullMetrics!.wrapperHeight
    : 0;
  const iframeWidth = currentArtboard?.width ?? 0;
  const iframeHeight = currentArtboard
    ? zoomMode === 'fit'
      ? currentArtboard.height
      : fullMetrics!.iframeHeight
    : 0;
  const isPinnedStart = currentArtboard
    ? board.prototypeStartArtboardId === currentArtboard.id
    : false;
  const displayIndex = stepperIndex >= 0 ? stepperIndex + 1 : 1;
  const displayTotal = stepperList.length;
  const transitionClass =
    activeTransition === 'fade'
      ? 'oc-proto-fade'
      : activeTransition === 'slide-left'
        ? 'oc-proto-slide-left'
        : '';

  return (
    <div
      ref={setPlayerContainer}
      data-testid="prototype-player"
      className="canvas-grid-bg fixed inset-0 z-30 flex overflow-hidden"
      style={{ color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere />

      {/* Top mode switcher: Edit flow | Play | Watch */}
      <div
        data-testid="prototype-mode-bar"
        className={`fixed top-4 left-1/2 -translate-x-1/2 z-40 oc-glass-pill px-1 py-1 rounded-full flex items-center gap-0.5 select-none max-w-[calc(100vw-2rem)] ${
          sidebarOpen ? 'sm:left-[calc(50%+124px)]' : ''
        }`}
        style={{ color: 'var(--oc-text)' }}
      >
        {!readOnly && currentArtboard && (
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
          disabled={!currentArtboard}
          onClick={() => setPlayerMode('watch')}
          className="h-7 px-3 rounded-full text-[11.5px] font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap"
          style={
            playerMode === 'watch'
              ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
              : { color: 'var(--oc-text-muted)' }
          }
        >
          Watch
        </button>
      </div>

      {/* Left Prototype Sidebar */}
      {sidebarPresence.mounted && (
        <PrototypeSidebar
          board={board}
          pages={pages}
          activePageId={effectivePageId}
          pageArtboards={pageArtboards}
          currentArtboard={currentArtboard}
          clustered={clustered}
          activeFlowId={activeFlow?.id ?? null}
          outgoingFlows={outgoingFlows}
          artboardTitleById={artboardTitleById}
          selectorStatusByFlowId={selectorStatusByFlowId}
          historyLength={historyStack.length}
          isPinnedStart={isPinnedStart}
          readOnly={readOnly}
          presenceState={sidebarPresence.state}
          sidebarToggled={sidebarToggled}
          flowStartsControl={flowStartsControl}
          onSelectPage={pages.length > 1 ? handleSelectPage : undefined}
          onSelectFlow={handleSelectFlow}
          onNavigateTo={navigateTo}
          onBack={handleBack}
          onRestart={handleRestart}
          onToggleSidebar={onToggleSidebar}
          onTogglePrototypeStart={(artId, nextStart) => {
            setSelectedFlowId(null);
            onTogglePrototypeStart(artId, nextStart);
          }}
          onWireFlows={onWireFlows}
        />
      )}

      {/* Overflow-safe recessed stage */}
      <div
        ref={stageRef}
        data-testid="prototype-stage"
        className={`relative z-10 flex-1 ${
          zoomMode === '100' ? 'overflow-y-hidden overflow-x-auto' : 'overflow-auto'
        } flex pt-[68px] pb-[78px] px-4 ${sidebarOpen ? 'sm:pl-[276px] sm:pr-6' : 'sm:px-6'}`}
      >
        {isEmptyPage || !currentArtboard ? (
          <div
            data-testid="proto-empty-page-state"
            className="m-auto max-w-sm rounded-2xl border px-6 py-7 text-center flex flex-col items-center gap-3"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              boxShadow: 'var(--oc-shadow-soft)',
            }}
          >
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center border"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              <Layers className="w-5 h-5" />
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="text-[15px] font-semibold" style={{ color: 'var(--oc-text)' }}>
                No screens on {activePage?.name ?? 'this page'}
              </h2>
              <p
                className="text-[12.5px] leading-relaxed"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Switch to another page in the sidebar or return to Design mode to add screens here.
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              {firstPopulatedOtherPage && (
                <button
                  type="button"
                  data-testid="proto-empty-switch-page-btn"
                  onClick={() => handleSelectPage(firstPopulatedOtherPage.id)}
                  className="h-8 px-3 rounded-lg text-[12px] font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--oc-brand)' }}
                >
                  Open {firstPopulatedOtherPage.name}
                </button>
              )}
              <button
                type="button"
                data-testid="proto-empty-back-design-btn"
                onClick={onExit}
                className="h-8 px-3 rounded-lg text-[12px] font-medium border cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Back to Design
              </button>
            </div>
          </div>
        ) : (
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
                colorScheme: 'dark',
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
        )}
      </div>

      {/* Bottom Stepper Dock */}
      {currentArtboard && (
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
              aria-label={`Show Hotspots (${clickableAreaCount})`}
              aria-pressed={showHotspots && clickableAreaCount > 0}
              title={
                clickableAreaCount === 0
                  ? readOnly
                    ? 'No hotspots on this screen'
                    : 'No hotspots wired. Click to wire in Flow'
                  : 'Toggle Show Hotspots (H)'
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
              <span>Show Hotspots ({clickableAreaCount})</span>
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
      )}
    </div>
  );
}
