import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auditArtboardStatic } from '../shared/artboard-audit.js';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardVersion,
  Board,
  BoardBrief,
  BoardFont,
  BoardNote,
  BoardReference,
  Comment,
  Flow,
  PromotedSystemPreview,
} from '../shared/types.js';
import { ArtboardFrame } from './components/ArtboardFrame.js';
import { BoardNotesLayer } from './components/BoardNotesLayer.js';
import { CanvasAtmosphere } from './components/CanvasAtmosphere.js';
import { type ActiveFloatingMenu, CanvasDock } from './components/CanvasDock.js';
import { CanvasDragOverlays } from './components/CanvasDragOverlays.js';
import { CanvasModals } from './components/CanvasModals.js';
import { CanvasRightDrawers } from './components/CanvasRightDrawers.js';
import { CanvasSectionsLayer } from './components/CanvasSectionsLayer.js';
import { CanvasToast, type ToastState } from './components/CanvasToast.js';
import { CanvasTopBar } from './components/CanvasTopBar.js';
import { CanvasViewportOverlays } from './components/CanvasViewportOverlays.js';
import { CodeViewerModal, type LiveCodeDraftSnapshot } from './components/CodeViewerModal.js';
import type { CommandPaletteAction } from './components/CommandPalette.js';
import type { PendingCommentPick } from './components/CommentsPanel.js';
import type { ContextMenuEntry } from './components/ContextMenu.js';
import { FirstVisitModeTip, type FirstVisitTipMode } from './components/FirstVisitModeTip.js';
import { FlowArrowPopover } from './components/FlowArrowPopover.js';
import { FlowArrowsLayer } from './components/FlowArrowsLayer.js';
import { PrototypePlayer } from './components/PrototypePlayer.js';
import { QuickTourModal } from './components/QuickTourModal.js';
import { Sidebar } from './components/Sidebar.js';
import { useBoardActions } from './hooks/useBoardActions.js';
import { useBoardNotes } from './hooks/useBoardNotes.js';
import { useBoardSync } from './hooks/useBoardSync.js';
import { useBoardWorkflow } from './hooks/useBoardWorkflow.js';
import { type CameraSafeInsets, clampZoom, useCamera } from './hooks/useCamera.js';
import {
  computeSelectionGroupBox,
  projectDisplayedArtboards,
  projectDisplayedSections,
  useCanvasDrag,
} from './hooks/useCanvasDrag.js';
import { useCanvasShortcuts } from './hooks/useCanvasShortcuts.js';
import { useContextMenus } from './hooks/useContextMenus.js';
import { useFlowWiring } from './hooks/useFlowWiring.js';
import { useIframeBridge } from './hooks/useIframeBridge.js';
import { useInspectDrawerState } from './hooks/useInspectDrawerState.js';
import * as api from './lib/api.js';
import { type BoardMeta, loadBoardMeta, saveBoardMeta } from './lib/board-meta.js';
import { buildCommandPaletteActions } from './lib/canvas-menus.js';
import { computeFlowArrowGeometry } from './lib/flow-geometry.js';
import {
  type ArtboardSnapshot,
  allocateHistoryEntryId,
  EMPTY_HISTORY,
  type HistoryCommand,
  type HistoryStack,
  pushHistory,
} from './lib/history.js';
import type { ResolvedPinPosition, ToolMode } from './lib/iframe-bridge.js';
import { findSharedSectionForSelection } from './lib/section-geometry.js';
import {
  applyThemeToDocument,
  loadUiPrefs,
  resolveUiTheme,
  saveUiPrefs,
  type UiPrefs,
  type UiThemePreference,
} from './lib/ui-prefs.js';

const VIRTUALIZATION_THRESHOLD = 12;
const VIRTUALIZATION_OVERSCAN_PX = 200;
const EMPTY_COMMENTS: Comment[] = [];
const EMPTY_PIN_POSITIONS: ResolvedPinPosition[] = [];
const INITIAL_AGENT_ACTIVITY: AgentActivitySnapshot = {
  status: 'idle',
  activeCount: 0,
  sessionCount: 0,
  sessionStartedAt: null,
  agentName: null,
  toolName: null,
  boardId: null,
  artboardId: null,
  lastActiveAt: null,
  lastError: null,
  recentEvents: [],
};

export function App() {
  const [boards, setBoards] = useState<Board[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [artboards, setArtboards] = useState<Artboard[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [notes, setNotes] = useState<BoardNote[]>([]);
  const [loadedBoardId, setLoadedBoardId] = useState<string | null>(null);
  const [briefs, setBriefs] = useState<BoardBrief[]>([]);
  const [agentActivity, setAgentActivity] = useState<AgentActivitySnapshot>(INITIAL_AGENT_ACTIVITY);
  const [uiPrefs, setUiPrefs] = useState<UiPrefs>(() => loadUiPrefs());
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 800 });
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;

  const safeInsetsRef = useRef<CameraSafeInsets>({
    left: 264,
    top: 68,
    right: 48,
    bottom: 92,
  });

  const {
    camera,
    setCamera,
    cameraRef,
    zoomRef,
    canvasViewportRef,
    canvasSurfaceRef,
    zoomPercentRef,
    cancelCameraAnimationRef,
    applyCameraToDom,
    commitCamera,
    animateCameraTo,
    focusWorldPoint,
    fitArtboards,
    applyZoomAtClientPoint,
    scheduleWheelFlush,
  } = useCamera(viewportSizeRef, safeInsetsRef);

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [workspaceMode, setWorkspaceMode] = useState<'design' | 'prototype'>('design');
  const [pendingCommentPick, setPendingCommentPick] = useState<PendingCommentPick | null>(null);
  const [pinPositionsByArtboard, setPinPositionsByArtboard] = useState<
    Record<string, ResolvedPinPosition[]>
  >({});
  const [activePinCommentId, setActivePinCommentId] = useState<string | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const [inlineEditWarning, setInlineEditWarning] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<(ToastState & { artboard?: Artboard }) | null>(
    null,
  );
  const toastCounterRef = useRef(0);
  const [activeFloatingMenu, setActiveFloatingMenu] = useState<ActiveFloatingMenu>('none');
  const activeFloatingMenuRef = useRef<ActiveFloatingMenu>(activeFloatingMenu);
  activeFloatingMenuRef.current = activeFloatingMenu;
  const [rightDrawerWidth, setRightDrawerWidth] = useState(0);
  const rightDrawerWrapperRef = useRef<HTMLDivElement | null>(null);
  const [renamingTarget, setRenamingTarget] = useState<{
    artboardId: string;
    surface: 'sidebar' | 'canvas';
  } | null>(null);
  const [codeModalArtboardId, setCodeModalArtboardId] = useState<string | null>(null);
  const [liveCodeDraft, setLiveCodeDraft] = useState<LiveCodeDraftSnapshot | null>(null);
  const uploadImageInputRef = useRef<HTMLInputElement | null>(null);
  const [osPrefersDark, setOsPrefersDark] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );
  const [mcpHighlightedArtboardId, setMcpHighlightedArtboardId] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const [globalPlayAnimations, setGlobalPlayAnimations] = useState(false);
  const [playingAnimationIds, setPlayingAnimationIds] = useState<string[]>([]);

  const [historyArtboardId, setHistoryArtboardId] = useState<string | null>(null);
  const [historyVersions, setHistoryVersions] = useState<ArtboardVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [selectedArtboardIds, setSelectedArtboardIds] = useState<string[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [singleViewArtboardId, setSingleViewArtboardId] = useState<string | null>(null);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showQuickTour, setShowQuickTour] = useState(() => !uiPrefs.hasSeenQuickTour);
  const [runtimeErrors, setRuntimeErrors] = useState<Record<string, string>>({});
  const [boardReferences, setBoardReferences] = useState<BoardReference[]>([]);
  const [boardFonts, setBoardFonts] = useState<BoardFont[]>([]);
  const [decidedPromotePreview, setDecidedPromotePreview] = useState<{
    boardId: string;
    artboard: Artboard;
    preview: PromotedSystemPreview | null;
  } | null>(null);

  const [boardMeta, setBoardMeta] = useState<BoardMeta>({
    lockedIds: [],
    sections: [],
    textNotes: [],
  });
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [sectionDraftTitle, setSectionDraftTitle] = useState('');
  const [historyStack, setHistoryStack] = useState<HistoryStack>(EMPTY_HISTORY);
  const [clipboardSnapshots, setClipboardSnapshots] = useState<ArtboardSnapshot[]>([]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entries: ContextMenuEntry[];
  } | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<
    { type: 'board'; board: Board } | { type: 'artboards'; artboards: Artboard[] } | null
  >(null);

  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const activeBoardIdRef = useRef<string | null>(null);
  const {
    rightDrawer,
    setRightDrawer: guardedSetRightDrawer,
    designSystemTab,
    setDesignSystemTab,
    inspectTab,
    setInspectTab: guardedSetInspectTab,
    tweakArtboardId,
    setTweakArtboardId: guardedSetTweakArtboardId,
    setCodeDirty,
    confirmDiscardDirtyCode,
    previewHtmlByArtboardId,
    codeDiscardNonce,
    guardedSelectBoard,
    openHistoryDrawer,
    handlePreviewHtmlChange,
    handleDiscardPreview,
    resetInspectDrawerOnBoardChange,
  } = useInspectDrawerState({
    activeBoardIdRef,
    setActiveBoardId,
    setRuntimeErrors,
  });
  const historyArtboardIdRef = useRef<string | null>(null);
  const autoFittedBoardsRef = useRef<Set<string>>(new Set());
  const recentLocalMutationRef = useRef<Map<string, number>>(new Map());
  const pendingLocalCreateCountRef = useRef(0);
  const pendingPngRequestsRef = useRef<
    Map<string, (res: { dataUrl?: string; error?: string }) => void>
  >(new Map());
  const toastTimerRef = useRef<number | null>(null);

  const toolModeRef = useRef<ToolMode>(toolMode);
  const artboardsRef = useRef<Artboard[]>(artboards);
  const commentsRef = useRef<Comment[]>(comments);
  const flowsRef = useRef<Flow[]>(flows);
  const selectedArtboardIdsRef = useRef<string[]>(selectedArtboardIds);
  const boardMetaRef = useRef<BoardMeta>(boardMeta);
  const historyRef = useRef<HistoryStack>(historyStack);
  const clipboardRef = useRef<ArtboardSnapshot[]>(clipboardSnapshots);
  const isSpacePressedRef = useRef(isSpacePressed);
  const pinPositionsRef = useRef(pinPositionsByArtboard);
  const globalPlayAnimationsRef = useRef(globalPlayAnimations);
  const playingAnimationIdsRef = useRef(playingAnimationIds);
  const activeBoardRef = useRef<Board | null>(null);

  activeBoardIdRef.current = activeBoardId;
  historyArtboardIdRef.current = historyArtboardId;
  toolModeRef.current = toolMode;
  artboardsRef.current = artboards;
  commentsRef.current = comments;
  flowsRef.current = flows;
  selectedArtboardIdsRef.current = selectedArtboardIds;
  boardMetaRef.current = boardMeta;
  historyRef.current = historyStack;
  clipboardRef.current = clipboardSnapshots;
  isSpacePressedRef.current = isSpacePressed;
  pinPositionsRef.current = pinPositionsByArtboard;
  globalPlayAnimationsRef.current = globalPlayAnimations;
  playingAnimationIdsRef.current = playingAnimationIds;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setOsPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme = useMemo(
    () => resolveUiTheme(uiPrefs.theme, osPrefersDark),
    [uiPrefs.theme, osPrefersDark],
  );

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
    saveUiPrefs(uiPrefs);
  }, [uiPrefs, resolvedTheme]);

  const setThemePreference = useCallback((theme: UiThemePreference) => {
    setUiPrefs((prev) => ({ ...prev, theme }));
  }, []);

  const toggleSidebar = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }));
  }, []);

  const togglePrototypeSidebar = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, prototypeSidebarOpen: !prev.prototypeSidebarOpen }));
  }, []);

  const toggleFlowArrows = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, showFlowArrows: !prev.showFlowArrows }));
  }, []);

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? null,
    [boards, activeBoardId],
  );
  activeBoardRef.current = activeBoard;

  const lockedSet = useMemo(() => new Set(boardMeta.lockedIds), [boardMeta.lockedIds]);

  const showToast = useCallback(
    (
      text: string,
      opts?: {
        actionLabel?: string;
        artboardId?: string;
        artboard?: Artboard;
        undoHistoryEntryId?: number;
        durationMs?: number;
      },
    ) => {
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
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToastMessage(null);
        toastTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const markLocalMutation = useCallback((artboardId: string) => {
    recentLocalMutationRef.current.set(artboardId, Date.now());
  }, []);

  const updateBoardMeta = useCallback((updater: (prev: BoardMeta) => BoardMeta) => {
    setBoardMeta((prev) => {
      const next = updater(prev);
      if (activeBoardIdRef.current) {
        saveBoardMeta(activeBoardIdRef.current, next);
      }
      return next;
    });
  }, []);

  const recordHistory = useCallback((cmd: HistoryCommand): number => {
    const entryId = typeof cmd.entryId === 'number' ? cmd.entryId : allocateHistoryEntryId();
    const tagged = { ...cmd, entryId };
    setHistoryStack((prev) => pushHistory(prev, tagged));
    return entryId;
  }, []);

  const cancelDragRef = useRef<() => void>(() => {});
  const {
    flowWiringState,
    setFlowWiringState,
    flowWiringStateRef,
    selectedFlowId,
    setSelectedFlowId,
    flowSelectorStatusById,
    rubberBandPathRef,
    rubberBandEndRef,
    resetFlowUiState,
    handleTogglePrototypeStart,
    handleFlowTriggerPicked,
    handleFlowScreenPicked,
    handleFlowHeaderClick,
    handleFlowPortPointerDown,
    handleFlowTargetPick,
    handleCreateFlowFromDrawer,
    handleFlowNonInteractiveClick,
    handleFlowEscape,
    handleFlowSelectorStatus,
    handleUpdateFlow,
    handleDeleteFlow,
  } = useFlowWiring({
    toolMode,
    activeBoardIdRef,
    artboardsRef,
    flowsRef,
    cameraRef,
    canvasViewportRef,
    setBoards,
    setFlows,
    setToolMode,
    recordHistory,
    showToast,
  });

  const {
    selectedNoteId,
    setSelectedNoteId,
    editingNoteId,
    setEditingNoteId,
    resizingNoteId,
    createNoteAt,
    commitNotePatch,
    duplicateNote,
    deleteNote,
    startMoveNote,
    startResizeNote,
  } = useBoardNotes({
    activeBoardId,
    loadedBoardId,
    notes,
    setNotes,
    boardMeta,
    updateBoardMeta,
    recordHistory,
    showToast,
    zoomRef,
  });

  const addTextNoteAt = useCallback(
    (worldX: number, worldY: number) => {
      void createNoteAt(worldX, worldY);
    },
    [createNoteAt],
  );

  const setSelectedTextNoteId = setSelectedNoteId;
  const setEditingTextNoteId = setEditingNoteId;

  const { loadBoards, loadArtboards, loadFlows, loadNotes, loadComments, loadVersions } =
    useBoardSync({
      activeBoardId,
      artboards,
      activeBoardIdRef,
      artboardsRef,
      historyArtboardIdRef,
      recentLocalMutationRef,
      pendingLocalCreateCountRef,
      canvasViewportRef,
      viewportSizeRef,
      autoFittedBoardsRef,
      fitArtboards,
      markLocalMutation,
      showToast,
      setBoards,
      setActiveBoardId,
      setArtboards,
      setComments,
      setFlows,
      setNotes,
      setLoadedBoardId,
      setBriefs,
      setAgentActivity,
      setBoardReferences,
      setBoardFonts,
      setHistoryLoading,
      setHistoryVersions,
      setHistoryArtboardId,
      setRightDrawer: guardedSetRightDrawer,
      setCompareIds,
      setSelectedArtboardIds,
      setSingleViewArtboardId,
      setTweakArtboardId: guardedSetTweakArtboardId,
      setRuntimeErrors,
      setMcpHighlightedArtboardId,
      onBoardChanged: (boardId) => {
        setBoardMeta(
          boardId ? loadBoardMeta(boardId) : { lockedIds: [], sections: [], textNotes: [] },
        );
        setHistoryArtboardId(null);
        resetInspectDrawerOnBoardChange();
        setPendingCommentPick(null);
        setActivePinCommentId(null);
        setHighlightedCommentId(null);
        setPinPositionsByArtboard({});
        setSelectedTextNoteId(null);
        setEditingTextNoteId(null);
        setPlayingAnimationIds([]);
        setInlineEditWarning(null);
        setShowCompareModal(false);
        setCompareIds([]);
        setSelectedArtboardIds([]);
        setSingleViewArtboardId(null);
        setHistoryStack(EMPTY_HISTORY);
        cancelDragRef.current();
        setContextMenu(null);
        setRuntimeErrors({});
        resetFlowUiState();
      },
    });

  const { isArtboardAnimating, registerIframe } = useIframeBridge({
    iframeRefs,
    pendingPngRequestsRef,
    cameraRef,
    canvasViewportRef,
    zoomRef,
    toolModeRef,
    commentsRef,
    artboardsRef,
    flowsRef,
    activeBoardIdRef,
    globalPlayAnimationsRef,
    playingAnimationIdsRef,
    toolMode,
    comments,
    artboards,
    flows,
    globalPlayAnimations,
    playingAnimationIds,
    scheduleWheelFlush,
    markLocalMutation,
    recordHistory,
    loadArtboards,
    setIsSpacePressed,
    setRuntimeErrors,
    setPendingCommentPick,
    setInlineEditWarning,
    setArtboards,
    setPinPositionsByArtboard,
    onFlowTriggerPicked: (pick) => void handleFlowTriggerPicked(pick),
    onFlowScreenPicked: handleFlowScreenPicked,
    onFlowNonInteractiveClick: handleFlowNonInteractiveClick,
    onFlowEscape: handleFlowEscape,
    onFlowSelectorStatus: handleFlowSelectorStatus,
    onCommentPickFocus: (_art, worldX, worldY) => focusWorldPoint(worldX, worldY, 1.0),
    onCommentEscape: () => {
      cancelCameraAnimationRef.current?.();
      setPendingCommentPick(null);
    },
  });

  // Measure canvas container for off-screen virtualization (NFR-Perf-Virt).
  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable ref and activeBoardId re-attaches observer when board mounts
  useEffect(() => {
    const el = canvasViewportRef.current;
    if (!el) {
      return;
    }
    const updateSize = () => {
      setViewportSize({
        width: el.clientWidth || 1280,
        height: el.clientHeight || 800,
      });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeBoardId]);

  const {
    exportArtboardPng,
    toggleLockArtboards,
    duplicateSnapshots,
    executeDeleteArtboards,
    requestDeleteArtboards,
    createPresetArtboard,
    createScreenshotArtboard,
    performUndo,
    performUndoIfTop,
    performRedo,
    handleCopyBoardLink,
    handleCopyFeedbackPrompt,
    handleCopySingleCommentPrompt,
    handleTidyRow,
    handleGroupIntoSection,
    handleRenameArtboardTitle,
    handleCreateBoard,
    handleRenameBoard,
    handleRequestDeleteBoard,
    handleChangeViewport,
    handlePreviewTweaks,
    handleRevertVersion,
    handleRevertPrevious,
  } = useBoardActions({
    boards,
    iframeRefs,
    pendingPngRequestsRef,
    activeBoardIdRef,
    artboardsRef,
    commentsRef,
    flowsRef,
    boardMetaRef,
    historyRef,
    pendingLocalCreateCountRef,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    loadBoards,
    loadArtboards,
    loadFlows,
    loadNotes,
    loadVersions,
    historyArtboardId,
    fitArtboards,
    showToast,
    setBoards,
    setArtboards,
    setFlows,
    setNotes,
    setSelectedArtboardIds,
    setSelectedTextNoteId,
    setEditingTextNoteId,
    setHistoryStack,
    setCopiedPrompt,
    setCompareIds,
    setHistoryArtboardId,
    onOpenHistoryDrawer: openHistoryDrawer,
    setRuntimeErrors,
    setConfirmDelete,
  });

  const handleChangeWorkspaceMode = useCallback(
    (nextMode: 'design' | 'prototype') => {
      if (nextMode === workspaceMode) {
        return;
      }
      if (nextMode === 'prototype') {
        if (artboardsRef.current.length === 0) {
          return;
        }
        if (!confirmDiscardDirtyCode()) {
          return;
        }
        setSelectedFlowId(null);
        setContextMenu(null);
        setFlowWiringState({ kind: 'idle' });
      }
      setWorkspaceMode(nextMode);
    },
    [confirmDiscardDirtyCode, setFlowWiringState, setSelectedFlowId, workspaceMode],
  );

  useCanvasShortcuts({
    canvasViewportRef,
    artboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    clipboardRef,
    toolModeRef,
    isModalOpen: Boolean(
      showCommandPalette ||
        showShortcutsModal ||
        showQuickTour ||
        confirmDelete ||
        showCompareModal ||
        singleViewArtboardId ||
        decidedPromotePreview ||
        codeModalArtboardId,
    ),
    workspaceMode,
    hasActiveFloatingMenu: () => activeFloatingMenuRef.current !== 'none',
    onCloseActiveFloatingMenu: () => setActiveFloatingMenu('none'),
    onOpenCodeViewerModal: () => {
      if (selectedArtboardIdsRef.current.length === 1) {
        setCodeModalArtboardId(selectedArtboardIdsRef.current[0]!);
      }
    },
    hasActiveFlowDraft: () => flowWiringStateRef.current.kind !== 'idle',
    cancelFlowDraft: handleFlowEscape,
    animateCameraTo,
    applyZoomAtClientPoint,
    fitArtboards,
    performUndo,
    performRedo,
    handleCopyBoardLink,
    toggleLockArtboards,
    duplicateSnapshots,
    executeDeleteArtboards,
    requestDeleteArtboards,
    createScreenshotArtboard,
    showToast,
    setShowCommandPalette,
    setShowShortcutsModal,
    setIsSpacePressed,
    setClipboardSnapshots,
    setToolMode,
    setInlineEditWarning,
    onClearContextMenu: () => {
      cancelCameraAnimationRef.current?.();
      setPendingCommentPick(null);
      setContextMenu(null);
      setSelectedFlowId(null);
    },
    setActivePinCommentId,
    setHighlightedCommentId,
    setSelectedArtboardIds,
  });

  const {
    dragState,
    snapGuides,
    cancelDrag,
    handleCanvasPointerDown,
    handleStartArtboardDrag,
    handleStartResize,
    handleStartSectionDrag,
    handleStartSectionResize,
  } = useCanvasDrag({
    cameraRef,
    zoomRef,
    canvasViewportRef,
    cancelCameraAnimationRef,
    artboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    activeBoardIdRef,
    isSpacePressedRef,
    toolModeRef,
    applyCameraToDom,
    setCamera,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    createPresetArtboard,
    addTextNoteAt,
    setArtboards,
    setSelectedArtboardIds,
    setSelectedTextNoteId,
    setEditingTextNoteId,
    setToolMode,
    onClearOverlays: () => {
      setContextMenu(null);
      setActivePinCommentId(null);
      setSelectedFlowId(null);
      setSelectedSectionId(null);
      if (flowWiringStateRef.current.kind !== 'idle') {
        setFlowWiringState({ kind: 'idle' });
      }
    },
  });
  cancelDragRef.current = cancelDrag;

  const { openArtboardContextMenu, handleCanvasContextMenu } = useContextMenus({
    activeBoardIdRef,
    artboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    clipboardRef,
    globalPlayAnimationsRef,
    playingAnimationIdsRef,
    cameraRef,
    isArtboardAnimating,
    prototypeStartArtboardId: activeBoard?.prototypeStartArtboardId ?? null,
    onTogglePrototypeStart: (id, nextStart) => void handleTogglePrototypeStart(id, nextStart),
    duplicateSnapshots,
    executeDeleteArtboards,
    exportArtboardPng,
    handleCopyFeedbackPrompt,
    handleCopyBoardLink,
    loadVersions,
    requestDeleteArtboards,
    showToast,
    toggleLockArtboards,
    createPresetArtboard,
    addTextNoteAt,
    fitArtboards,
    animateCameraTo,
    setSelectedArtboardIds,
    setContextMenu,
    setSingleViewArtboardId,
    setGlobalPlayAnimations,
    setPlayingAnimationIds,
    setClipboardSnapshots,
    setHistoryArtboardId,
    onOpenHistoryDrawer: openHistoryDrawer,
    setShowShortcutsModal,
  });

  const displayedArtboards = useMemo(
    () => projectDisplayedArtboards(artboards, dragState),
    [artboards, dragState],
  );
  const displayedSections = useMemo(
    () => projectDisplayedSections(boardMeta.sections, dragState),
    [boardMeta.sections, dragState],
  );
  const selectedDisplayedArtboards = useMemo(
    () => displayedArtboards.filter((a) => selectedArtboardIds.includes(a.id)),
    [displayedArtboards, selectedArtboardIds],
  );
  const selectionGroupBox = useMemo(
    () => computeSelectionGroupBox(selectedDisplayedArtboards),
    [selectedDisplayedArtboards],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable ref and viewportSize triggers recomputation on resize
  const selectionActionScreenPos = useMemo(() => {
    if (!selectionGroupBox || dragState !== null) {
      return null;
    }
    const rect = canvasViewportRef.current?.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    const centerX =
      rect.left + camera.panX + (selectionGroupBox.x + selectionGroupBox.width / 2) * camera.zoom;
    const topY = rect.top + camera.panY + selectionGroupBox.y * camera.zoom;
    return {
      centerX: Math.min(Math.max(200, centerX), window.innerWidth - 200),
      topY,
    };
  }, [camera, dragState, selectionGroupBox, viewportSize]);

  const {
    showWizard,
    dismissOnboarding,
    applyOnboardingPreset,
    navigateToComment,
    handleSelectPin,
    pendingPinPopoverData,
    activePinPopoverData,
    openCommentsByArtboard,
    artboardTitles,
    openCommentCount,
    pendingBriefCount,
    designTokenCount,
    auditByArtboardId,
    handleInspectArtboard,
    handleCreateBrief,
    handleUpdateBriefStatus,
    handleDeleteBrief,
    handleSubmitInlineComment,
    handleCommitSectionEdit,
    handleDeleteSection,
  } = useBoardWorkflow({
    activeBoard,
    activeBoardIdRef,
    artboards,
    displayedArtboards,
    artboardsRef,
    comments,
    briefs,
    boardMetaRef,
    camera,
    cameraRef,
    canvasViewportRef,
    viewportSizeRef,
    pinPositionsByArtboard,
    pinPositionsRef,
    pendingCommentPick,
    activePinCommentId,
    animateCameraTo,
    loadVersions,
    recordHistory,
    showToast,
    updateBoardMeta,
    setBoards,
    setComments,
    setBriefs,
    setPendingCommentPick,
    setActivePinCommentId,
    setHighlightedCommentId,
    setSelectedArtboardIds,
    setTweakArtboardId: guardedSetTweakArtboardId,
    setHistoryArtboardId,
    setInspectTab: guardedSetInspectTab,
    setRightDrawer: guardedSetRightDrawer,
    setEditingSectionId,
  });

  const handleOpenSingleView = useCallback((target: Artboard) => {
    setSingleViewArtboardId(target.id);
  }, []);

  const shouldVirtualize = displayedArtboards.length > VIRTUALIZATION_THRESHOLD;
  const visibleBounds = useMemo(() => {
    const overscan = VIRTUALIZATION_OVERSCAN_PX / camera.zoom;
    const minX = -camera.panX / camera.zoom - overscan;
    const minY = -camera.panY / camera.zoom - overscan;
    const maxX = (viewportSize.width - camera.panX) / camera.zoom + overscan;
    const maxY = (viewportSize.height - camera.panY) / camera.zoom + overscan;
    return { minX, minY, maxX, maxY };
  }, [camera, viewportSize]);

  const historyArtboard = useMemo(
    () => artboards.find((a) => a.id === historyArtboardId) ?? null,
    [artboards, historyArtboardId],
  );

  const compareArtboardIds = useMemo(() => {
    const validIds = new Set(artboards.map((a) => a.id));
    return compareIds.filter((id) => validIds.has(id)).slice(0, 4);
  }, [compareIds, artboards]);

  const commandPaletteActions = useMemo<CommandPaletteAction[]>(
    () =>
      buildCommandPaletteActions({
        artboards,
        boards,
        onSelectAndFitArtboard: (a) => {
          setSelectedArtboardIds([a.id]);
          fitArtboards([a], true);
        },
        onSelectBoard: guardedSelectBoard,
        onFitAll: () => fitArtboards(artboards, true),
        onResetZoom: () =>
          animateCameraTo({ panX: uiPrefs.sidebarCollapsed ? 32 : 272, panY: 76, zoom: 1 }, 200),
        onCreatePreset: (preset) => void createPresetArtboard(preset),
        onOpenDrawer: (kind) => {
          if (kind === 'artboard-inspect') {
            const target =
              artboards.find((a) => selectedArtboardIds.includes(a.id)) ?? artboards[0];
            if (target) {
              handleInspectArtboard(target, 'tweaks');
            }
            return;
          }
          guardedSetRightDrawer(kind);
        },
        onToggleFlowArrows: toggleFlowArrows,
        onOpenShortcuts: () => setShowShortcutsModal(true),
      }),
    [
      animateCameraTo,
      artboards,
      boards,
      createPresetArtboard,
      fitArtboards,
      guardedSelectBoard,
      guardedSetRightDrawer,
      handleInspectArtboard,
      selectedArtboardIds,
      toggleFlowArrows,
      uiPrefs.sidebarCollapsed,
    ],
  );

  const selectedFlow = useMemo(
    () => (selectedFlowId ? (flows.find((f) => f.id === selectedFlowId) ?? null) : null),
    [flows, selectedFlowId],
  );
  const selectedFlowAnchor = useMemo(() => {
    if (!selectedFlow) {
      return null;
    }
    const fromArt = displayedArtboards.find((a) => a.id === selectedFlow.fromArtboardId);
    const toArt = displayedArtboards.find((a) => a.id === selectedFlow.toArtboardId);
    if (!fromArt || !toArt) {
      return null;
    }
    const geom = computeFlowArrowGeometry(fromArt, toArt);
    const rect = canvasViewportRef.current?.getBoundingClientRect();
    const baseLeft = rect?.left ?? 0;
    const baseTop = rect?.top ?? 0;
    return {
      x: baseLeft + geom.midX * camera.zoom + camera.panX,
      y: baseTop + geom.midY * camera.zoom + camera.panY,
    };
  }, [selectedFlow, displayedArtboards, camera, canvasViewportRef]);

  useEffect(() => {
    if (workspaceMode !== 'design' || rightDrawer === null) {
      setRightDrawerWidth(0);
      return;
    }
    const el = rightDrawerWrapperRef.current;
    if (!el) {
      return;
    }
    const updateWidth = () => {
      setRightDrawerWidth(Math.round(el.getBoundingClientRect().width));
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [rightDrawer, workspaceMode]);

  const vendorBaseUrl = window.location.origin;
  safeInsetsRef.current = {
    left: uiPrefs.sidebarCollapsed ? 48 : 272,
    top: 68,
    right: rightDrawer !== null ? Math.max(320, rightDrawerWidth + 24) : 48,
    bottom: 92,
  };
  const liveCam = cameraRef.current;
  const invZoom = 1 / Math.max(liveCam.zoom, 0.1);
  const sidebarOffset = uiPrefs.sidebarCollapsed ? 12 : 272;
  const effectiveDrawerWidth = workspaceMode === 'design' ? rightDrawerWidth : 0;
  const toastCenterX =
    workspaceMode === 'prototype'
      ? viewportSize.width / 2
      : sidebarOffset +
        Math.max(240, viewportSize.width - sidebarOffset - effectiveDrawerWidth) / 2;

  return (
    <div
      className="h-screen w-screen overflow-hidden relative"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <input
        ref={uploadImageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            void createScreenshotArtboard(file);
          }
        }}
      />
      {/* Full-bleed infinite canvas viewport */}
      <main
        ref={canvasViewportRef}
        data-testid="canvas-viewport"
        onPointerDown={handleCanvasPointerDown}
        onContextMenu={handleCanvasContextMenu}
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
            f.type.startsWith('image/'),
          );
          if (files.length === 0) {
            return;
          }
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const baseX = Math.round(
            (e.clientX - rect.left - cameraRef.current.panX) / cameraRef.current.zoom,
          );
          const baseY = Math.round(
            (e.clientY - rect.top - cameraRef.current.panY) / cameraRef.current.zoom,
          );
          files.forEach((file, idx) => {
            void createScreenshotArtboard(file, {
              x: baseX + idx * 40,
              y: baseY + idx * 40,
            });
          });
        }}
        className={`absolute inset-0 z-0 overflow-hidden canvas-grid-bg select-none ${
          dragState?.type === 'pan'
            ? 'cursor-grabbing'
            : isSpacePressed || toolMode === 'hand'
              ? 'cursor-grab'
              : toolMode === 'artboard' || toolMode === 'section' || toolMode === 'edit'
                ? 'cursor-crosshair'
                : ''
        }`}
      >
        {/* First-v4 Canvas Atmosphere (sky whisper, 2-cloud sculpted cumulus, dot grid) */}
        <CanvasAtmosphere rightOffset={effectiveDrawerWidth} />

        {!activeBoard ? (
          <div
            className="h-full w-full flex items-center justify-center text-sm"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Create or select a board in the top bar to begin.
          </div>
        ) : (
          <div
            ref={canvasSurfaceRef}
            data-testid="canvas-surface"
            style={
              {
                transform: `translate3d(${liveCam.panX}px, ${liveCam.panY}px, 0) scale(${liveCam.zoom})`,
                transformOrigin: '0 0',
                '--oc-inv-zoom': String(invZoom),
              } as CSSProperties
            }
            className="oc-canvas-surface absolute top-0 left-0 w-px h-px"
          >
            <CanvasSectionsLayer
              sections={displayedSections}
              artboards={displayedArtboards}
              selectedSectionId={selectedSectionId}
              zoom={liveCam.zoom}
              invZoom={invZoom}
              editingSectionId={editingSectionId}
              sectionDraftTitle={sectionDraftTitle}
              onSelectSection={(sectionId) => {
                setSelectedSectionId(sectionId);
                setSelectedArtboardIds([]);
              }}
              onStartDrag={handleStartSectionDrag}
              onStartResize={handleStartSectionResize}
              onBeginEdit={(section) => {
                setSectionDraftTitle(section.title);
                setEditingSectionId(section.id);
              }}
              onChangeDraftTitle={setSectionDraftTitle}
              onCommitEdit={(section) => handleCommitSectionEdit(section, sectionDraftTitle)}
              onCancelEdit={() => setEditingSectionId(null)}
              onDeleteSection={handleDeleteSection}
            />

            {displayedArtboards.map((artboard) => {
              const isVisible =
                artboard.x + artboard.width >= visibleBounds.minX &&
                artboard.x <= visibleBounds.maxX &&
                artboard.y + artboard.height >= visibleBounds.minY &&
                artboard.y <= visibleBounds.maxY;

              return (
                <ArtboardFrame
                  key={artboard.id}
                  artboard={artboard}
                  boardTokensCss={activeBoard.tokensCss}
                  boardFonts={boardFonts}
                  auditReport={
                    auditByArtboardId[artboard.id] ??
                    auditArtboardStatic(artboard, activeBoard.tokensCss)
                  }
                  vendorBaseUrl={vendorBaseUrl}
                  zoom={camera.zoom}
                  toolMode={toolMode}
                  flowWiringState={flowWiringState}
                  isVirtualized={shouldVirtualize && !isVisible}
                  isInteracting={dragState !== null}
                  isSelected={selectedArtboardIds.includes(artboard.id)}
                  isSingleSelected={
                    selectedArtboardIds.length === 1 && selectedArtboardIds[0] === artboard.id
                  }
                  isLocked={lockedSet.has(artboard.id)}
                  isDecided={activeBoard.decidedArtboardId === artboard.id}
                  isPrototypeStart={activeBoard.prototypeStartArtboardId === artboard.id}
                  isSelectedForCompare={compareIds.includes(artboard.id)}
                  isMcpHighlighted={mcpHighlightedArtboardId === artboard.id}
                  isAgentWorking={
                    agentActivity.status === 'creating' && agentActivity.artboardId === artboard.id
                  }
                  forceEditingTitle={
                    renamingTarget?.surface === 'canvas' &&
                    renamingTarget.artboardId === artboard.id
                  }
                  onEndRenameTitle={() =>
                    setRenamingTarget((prev) =>
                      prev?.surface === 'canvas' && prev.artboardId === artboard.id ? null : prev,
                    )
                  }
                  openComments={openCommentsByArtboard[artboard.id] ?? EMPTY_COMMENTS}
                  pinPositions={pinPositionsByArtboard[artboard.id] ?? EMPTY_PIN_POSITIONS}
                  pendingCommentPick={pendingCommentPick}
                  activePinCommentId={activePinCommentId}
                  highlightedCommentId={highlightedCommentId}
                  runtimeError={runtimeErrors[artboard.id]}
                  previewHtml={previewHtmlByArtboardId[artboard.id]}
                  registerIframe={registerIframe}
                  onStartDrag={handleStartArtboardDrag}
                  onStartResize={handleStartResize}
                  onRenameTitle={handleRenameArtboardTitle}
                  onContextMenu={openArtboardContextMenu}
                  onOpenSingleView={handleOpenSingleView}
                  onOpenAudit={(target) => handleInspectArtboard(target, 'audit')}
                  onRevertPrevious={handleRevertPrevious}
                  onDiscardPreview={handleDiscardPreview}
                  onSelectPin={handleSelectPin}
                  onFlowHeaderClick={(target) => void handleFlowHeaderClick(target)}
                  onFlowTargetPick={(toId) => void handleFlowTargetPick(toId)}
                  onFlowPortPointerDown={handleFlowPortPointerDown}
                />
              );
            })}

            <BoardNotesLayer
              notes={notes}
              selectedNoteId={selectedNoteId}
              editingNoteId={editingNoteId}
              resizingNoteId={resizingNoteId}
              onSelectNote={(noteId) => {
                setSelectedArtboardIds([]);
                setSelectedNoteId(noteId);
                setSelectedTextNoteId(noteId);
              }}
              onStartEditNote={(noteId) => {
                setSelectedArtboardIds([]);
                setSelectedNoteId(noteId);
                setEditingNoteId(noteId);
                setSelectedTextNoteId(noteId);
                setEditingTextNoteId(noteId);
              }}
              onStopEditNote={() => {
                setEditingNoteId(null);
                setEditingTextNoteId(null);
              }}
              onCommitPatch={commitNotePatch}
              onDuplicateNote={duplicateNote}
              onDeleteNote={deleteNote}
              onStartMoveNote={(note, e) => {
                setSelectedArtboardIds([]);
                startMoveNote(note, e);
              }}
              onStartResizeNote={startResizeNote}
            />

            <CanvasDragOverlays
              selectedCount={selectedDisplayedArtboards.length}
              selectionGroupBox={selectionGroupBox}
              snapGuides={snapGuides}
              dragState={dragState}
              artboards={artboards}
              invZoom={invZoom}
            />

            <FlowArrowsLayer
              artboards={displayedArtboards}
              flows={flows}
              selectedArtboardIds={selectedArtboardIds}
              selectedFlowId={selectedFlowId}
              flowSelectorStatusById={flowSelectorStatusById}
              toolMode={toolMode}
              visible={uiPrefs.showFlowArrows}
              onSelectFlow={(flowId) => {
                setSelectedFlowId(flowId);
                setContextMenu(null);
              }}
            />

            {(flowWiringState.kind === 'dragging-port' ||
              flowWiringState.kind === 'picking-target') && (
              <svg
                data-testid="flow-rubber-band-layer"
                className="absolute top-0 left-0 overflow-visible pointer-events-none"
                style={{ width: 1, height: 1, zIndex: 35 }}
                aria-hidden="true"
              >
                <path
                  ref={rubberBandPathRef}
                  data-testid="flow-rubber-band-path"
                  d=""
                  fill="none"
                  stroke="var(--oc-accent)"
                  strokeWidth={2.5 * invZoom}
                  strokeDasharray={`${6 * invZoom} ${4 * invZoom}`}
                />
                <circle
                  ref={rubberBandEndRef}
                  cx={0}
                  cy={0}
                  r={5 * invZoom}
                  fill="var(--oc-accent)"
                />
              </svg>
            )}
          </div>
        )}
      </main>

      {/* Soft edge-fog curtain on bottom edge (pointer-events: none, under chrome) */}
      <div
        className="oc-fog-bottom pointer-events-none absolute bottom-0 left-0 right-0 h-14 z-10"
        aria-hidden="true"
      />

      {workspaceMode === 'design' && toolMode === 'flow' && (
        <div
          data-testid="flow-wiring-hint"
          className="oc-glass-pill fixed top-14 left-1/2 -translate-x-1/2 z-30 h-8 px-3.5 rounded-full flex items-center gap-2 text-[11.5px] font-medium pointer-events-none"
          style={{ color: 'var(--oc-text)' }}
        >
          <span>
            {flowWiringState.kind === 'dragging-port'
              ? 'Drop on destination screen to connect · Esc to cancel'
              : flowWiringState.kind === 'picking-target'
                ? 'Click destination screen to connect · Esc to cancel'
                : flowWiringState.kind === 'repicking-trigger'
                  ? 'Click a button or screen header on source to re-pick · Esc to cancel'
                  : 'Drag a + port or click a button to wire a flow · Esc to exit'}
          </span>
        </div>
      )}

      {workspaceMode === 'design' && selectedFlow && selectedFlowAnchor && (
        <FlowArrowPopover
          flow={selectedFlow}
          artboards={artboards}
          anchorX={selectedFlowAnchor.x}
          anchorY={selectedFlowAnchor.y}
          isStale={flowSelectorStatusById[selectedFlow.id] === false}
          onUpdateFlow={handleUpdateFlow}
          onDeleteFlow={handleDeleteFlow}
          onStartRePick={(flow) => {
            setSelectedFlowId(null);
            setToolMode('flow');
            setFlowWiringState({
              kind: 'repicking-trigger',
              flowId: flow.id,
              fromArtboardId: flow.fromArtboardId,
            });
          }}
          onClose={() => setSelectedFlowId(null)}
        />
      )}

      {workspaceMode === 'design' && (
        <CanvasViewportOverlays
          activeBoard={activeBoard}
          resolvedTheme={resolvedTheme}
          toolMode={toolMode}
          suppressFlowHint={
            workspaceMode === 'design' &&
            !showQuickTour &&
            !uiPrefs.dismissedModeTips.includes('flow')
          }
          hintCenterX={toastCenterX}
          rightDrawer={rightDrawer}
          inlineEditWarning={inlineEditWarning}
          selectionActionScreenPos={selectionActionScreenPos}
          selectedDisplayedArtboards={selectedDisplayedArtboards}
          lockedSet={lockedSet}
          activePinPopoverData={activePinPopoverData}
          pendingPinPopoverData={pendingPinPopoverData}
          showWizard={showWizard}
          moreMenuOpen={activeFloatingMenu === 'screen-actions'}
          onSetMoreMenuOpen={(open) => setActiveFloatingMenu(open ? 'screen-actions' : 'none')}
          onRenameArtboard={(art) => setRenamingTarget({ artboardId: art.id, surface: 'canvas' })}
          onViewCode={(art) => setCodeModalArtboardId(art.id)}
          onDismissInlineEditWarning={() => setInlineEditWarning(null)}
          onInspectArtboard={(target) => handleInspectArtboard(target, 'tweaks')}
          onOpenSingleView={setSingleViewArtboardId}
          onSetBoards={setBoards}
          onSetDecidedPromotePreview={setDecidedPromotePreview}
          onDuplicateSnapshots={(snaps) => void duplicateSnapshots(snaps)}
          onToggleLock={toggleLockArtboards}
          onExportPng={(art) => void exportArtboardPng(art, false)}
          onCopyScopedPrompt={(ids) => void handleCopyFeedbackPrompt(ids)}
          onCompare={(ids) => {
            setCompareIds(ids.slice(0, 4));
            setShowCompareModal(true);
          }}
          onTidyRow={(items) => void handleTidyRow(items)}
          onGroupSection={handleGroupIntoSection}
          sharedSection={findSharedSectionForSelection(
            selectedArtboardIds,
            artboards,
            boardMeta.sections,
          )}
          onUngroupSection={handleDeleteSection}
          onRequestDelete={requestDeleteArtboards}
          onSetComments={setComments}
          onSubmitInlineComment={handleSubmitInlineComment}
          onCancelPendingComment={() => setPendingCommentPick(null)}
          onClosePinPopover={() => setActivePinCommentId(null)}
          onCopySingleCommentPrompt={handleCopySingleCommentPrompt}
          onDismissOnboarding={dismissOnboarding}
          onOpenDesignSystem={(tab = 'sources') => {
            setDesignSystemTab(tab);
            guardedSetRightDrawer('design-system');
          }}
          onOpenConnectAgent={() => guardedSetRightDrawer('connect-agent')}
          onApplyPreset={applyOnboardingPreset}
          onQueueBrief={handleCreateBrief}
        />
      )}

      {workspaceMode === 'design' && (
        <CanvasDock
          hasActiveBoard={Boolean(activeBoard)}
          sidebarCollapsed={uiPrefs.sidebarCollapsed}
          rightDrawerWidth={rightDrawerWidth}
          viewportWidth={viewportSize.width}
          toolMode={toolMode}
          artboardCount={artboards.length}
          canUndo={historyStack.past.length > 0}
          canRedo={historyStack.future.length > 0}
          themePref={uiPrefs.theme}
          globalPlayAnimations={globalPlayAnimations}
          showFlowArrows={uiPrefs.showFlowArrows}
          activeFloatingMenu={activeFloatingMenu}
          zoomPercentRef={zoomPercentRef}
          zoomPercent={Math.round(liveCam.zoom * 100)}
          onSetActiveFloatingMenu={setActiveFloatingMenu}
          onSelectToolMode={(mode) => {
            setToolMode(mode);
            setInlineEditWarning(null);
            setActiveFloatingMenu('none');
          }}
          onCreatePresetArtboard={(preset) => void createPresetArtboard(preset)}
          onTriggerUploadImage={() => uploadImageInputRef.current?.click()}
          onUndo={() => void performUndo()}
          onRedo={() => void performRedo()}
          onZoomOut={() =>
            commitCamera({
              ...cameraRef.current,
              zoom: clampZoom(cameraRef.current.zoom - 0.1, 2),
            })
          }
          onZoomIn={() =>
            commitCamera({
              ...cameraRef.current,
              zoom: clampZoom(cameraRef.current.zoom + 0.1, 2),
            })
          }
          onFitArtboards={() => fitArtboards(artboards, true)}
          onResetZoom={() =>
            commitCamera({
              panX: uiPrefs.sidebarCollapsed ? 32 : 272,
              panY: 76,
              zoom: 1,
            })
          }
          onSelectTheme={setThemePreference}
          onOpenShortcuts={() => setShowShortcutsModal(true)}
          onOpenQuickTour={() => {
            setUiPrefs((prev) => ({ ...prev, dismissedModeTips: [] }));
            setShowQuickTour(true);
          }}
          onToggleGlobalAnimations={() => setGlobalPlayAnimations((v) => !v)}
          onToggleFlowArrows={toggleFlowArrows}
        />
      )}

      <CanvasTopBar
        boards={boards}
        activeBoard={activeBoard}
        artboardCount={artboards.length}
        sidebarCollapsed={
          workspaceMode === 'prototype' ? !uiPrefs.prototypeSidebarOpen : uiPrefs.sidebarCollapsed
        }
        rightDrawerWidth={rightDrawerWidth}
        workspaceMode={workspaceMode}
        copiedPrompt={copiedPrompt}
        onToggleSidebar={workspaceMode === 'prototype' ? togglePrototypeSidebar : toggleSidebar}
        onChangeWorkspaceMode={handleChangeWorkspaceMode}
        onSelectBoard={guardedSelectBoard}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        onDeleteBoard={handleRequestDeleteBoard}
        onCopyFeedbackPrompt={() => void handleCopyFeedbackPrompt()}
        onExportHandoffZip={() => {
          if (!activeBoard) {
            return;
          }
          window.open(
            `/api/boards/${encodeURIComponent(activeBoard.id)}/handoff.zip`,
            '_blank',
            'noopener',
          );
        }}
      />

      {workspaceMode === 'design' && (
        <Sidebar
          collapsed={uiPrefs.sidebarCollapsed}
          resolvedTheme={resolvedTheme}
          boards={boards}
          activeBoard={activeBoard}
          artboards={artboards}
          sections={boardMeta.sections}
          notes={notes}
          selectedNoteId={selectedNoteId}
          selectedArtboardIds={selectedArtboardIds}
          lockedIds={boardMeta.lockedIds}
          openCommentCount={openCommentCount}
          pendingBriefCount={pendingBriefCount}
          designTokenCount={designTokenCount}
          flowCount={flows.length}
          rightDrawer={rightDrawer}
          agentActivity={agentActivity}
          renamingArtboardId={
            renamingTarget?.surface === 'sidebar' ? renamingTarget.artboardId : null
          }
          onStartRenameArtboard={(artboardId) =>
            setRenamingTarget({ artboardId, surface: 'sidebar' })
          }
          onCancelRenameArtboard={() => setRenamingTarget(null)}
          onCommitRenameArtboard={async (artboardId, newTitle) => {
            setRenamingTarget(null);
            await handleRenameArtboardTitle(artboardId, newTitle);
          }}
          onToggleSidebar={toggleSidebar}
          onSelectBoard={guardedSelectBoard}
          onCreateBoard={handleCreateBoard}
          onRenameBoard={handleRenameBoard}
          onDeleteBoard={handleRequestDeleteBoard}
          onFocusArtboard={(art) => {
            setSelectedArtboardIds([art.id]);
            fitArtboards([art], true);
          }}
          onFocusNote={(note) => {
            setSelectedArtboardIds([]);
            setSelectedNoteId(note.id);
            void focusWorldPoint(note.x + note.width / 2, note.y + note.height / 2, 1.0);
          }}
          onToggleRightDrawer={(kind) => {
            guardedSetRightDrawer((curr) => (curr === kind ? null : kind));
            if (kind === 'design-system') {
              setDesignSystemTab('sources');
            }
          }}
          onOpenCommandPalette={() => setShowCommandPalette(true)}
          onToggleConnectAgent={() =>
            guardedSetRightDrawer((curr) => (curr === 'connect-agent' ? null : 'connect-agent'))
          }
          onDeleteSection={handleDeleteSection}
        />
      )}

      {workspaceMode === 'design' && rightDrawer !== null && (
        <div
          ref={rightDrawerWrapperRef}
          className="absolute top-0 bottom-0 right-0 z-20 flex pointer-events-auto"
          style={{
            background: 'var(--oc-bg)',
            borderLeft: '1px solid var(--oc-border)',
          }}
        >
          <CanvasRightDrawers
            rightDrawer={rightDrawer}
            designSystemTab={designSystemTab}
            inspectTab={inspectTab}
            onChangeInspectTab={guardedSetInspectTab}
            activeBoard={activeBoard}
            agentActivity={agentActivity}
            artboards={artboards}
            selectedArtboardIds={selectedArtboardIds}
            artboardsRef={artboardsRef}
            activeBoardIdRef={activeBoardIdRef}
            boardReferences={boardReferences}
            boardFonts={boardFonts}
            briefs={briefs}
            flows={flows}
            flowSelectorStatusById={flowSelectorStatusById}
            auditByArtboardId={auditByArtboardId}
            historyArtboard={historyArtboard}
            historyVersions={historyVersions}
            historyLoading={historyLoading}
            tweakArtboardId={tweakArtboardId}
            pendingCommentPick={pendingCommentPick}
            comments={comments}
            commentsRef={commentsRef}
            artboardTitles={artboardTitles}
            activeCommentId={activePinCommentId ?? highlightedCommentId}
            vendorBaseUrl={vendorBaseUrl}
            markLocalMutation={markLocalMutation}
            recordHistory={recordHistory}
            loadComments={loadComments}
            onSelectTweakArtboard={guardedSetTweakArtboardId}
            onPreviewTweaks={handlePreviewTweaks}
            codeDiscardNonce={codeDiscardNonce}
            onCodeDirtyChange={setCodeDirty}
            onCodeDraftSnapshotChange={setLiveCodeDraft}
            onOpenCodeViewerModal={(artboardId) => setCodeModalArtboardId(artboardId)}
            onPreviewHtmlChange={handlePreviewHtmlChange}
            onRevertVersion={handleRevertVersion}
            onSelectComment={navigateToComment}
            onCopyCommentPrompt={handleCopySingleCommentPrompt}
            onCreateBrief={handleCreateBrief}
            onUpdateBriefStatus={handleUpdateBriefStatus}
            onDeleteBrief={handleDeleteBrief}
            onTogglePrototypeStart={handleTogglePrototypeStart}
            onCreateFlow={handleCreateFlowFromDrawer}
            onUpdateFlow={handleUpdateFlow}
            onDeleteFlow={handleDeleteFlow}
            onJumpToFlow={(flow) => {
              const pair = artboards.filter(
                (a) => a.id === flow.fromArtboardId || a.id === flow.toArtboardId,
              );
              if (pair.length > 0) {
                fitArtboards(pair, true);
              }
              setSelectedFlowId(flow.id);
            }}
            onStartRePickFlow={(flow) => {
              setSelectedFlowId(null);
              setToolMode('flow');
              setFlowWiringState({
                kind: 'repicking-trigger',
                flowId: flow.id,
                fromArtboardId: flow.fromArtboardId,
              });
            }}
            setBoards={setBoards}
            setArtboards={setArtboards}
            setBoardReferences={setBoardReferences}
            setBoardFonts={setBoardFonts}
            setComments={setComments}
            setPendingCommentPick={setPendingCommentPick}
            setHistoryArtboardId={setHistoryArtboardId}
            setRightDrawer={guardedSetRightDrawer}
          />
        </div>
      )}

      {workspaceMode === 'prototype' && activeBoard && (
        <PrototypePlayer
          board={activeBoard}
          artboards={artboards}
          flows={flows}
          selectedArtboardIds={selectedArtboardIds}
          loadedBoardId={loadedBoardId}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          sidebarOpen={uiPrefs.prototypeSidebarOpen}
          onToggleSidebar={togglePrototypeSidebar}
          onTogglePrototypeStart={(artId, nextStart) =>
            void handleTogglePrototypeStart(artId, nextStart)
          }
          onWireFlows={(artId) => {
            setWorkspaceMode('design');
            setToolMode('flow');
            setSelectedArtboardIds([artId]);
            setUiPrefs((prev) => (prev.showFlowArrows ? prev : { ...prev, showFlowArrows: true }));
            const target = artboards.find((a) => a.id === artId);
            if (target) {
              void focusWorldPoint(target.x + target.width / 2, target.y + target.height / 2, 1.0, {
                forcePan: true,
              });
            }
          }}
          onExit={() => setWorkspaceMode('design')}
        />
      )}

      {workspaceMode === 'design' &&
        !showQuickTour &&
        (toolMode === 'flow' || toolMode === 'comment' || toolMode === 'edit') &&
        !uiPrefs.dismissedModeTips.includes(toolMode) && (
          <FirstVisitModeTip
            mode={toolMode as FirstVisitTipMode}
            centerX={toastCenterX}
            onDismiss={() =>
              setUiPrefs((prev) =>
                prev.dismissedModeTips.includes(toolMode)
                  ? prev
                  : { ...prev, dismissedModeTips: [...prev.dismissedModeTips, toolMode] },
              )
            }
          />
        )}

      <QuickTourModal
        open={showQuickTour}
        onClose={() => {
          setShowQuickTour(false);
          setUiPrefs((prev) =>
            prev.hasSeenQuickTour ? prev : { ...prev, hasSeenQuickTour: true },
          );
        }}
      />

      <CanvasModals
        activeBoard={activeBoard}
        artboards={artboards}
        boardFonts={boardFonts}
        vendorBaseUrl={vendorBaseUrl}
        showCompareModal={showCompareModal}
        compareArtboardIds={compareArtboardIds}
        singleViewArtboardId={singleViewArtboardId}
        contextMenu={contextMenu}
        confirmDelete={confirmDelete}
        showCommandPalette={showCommandPalette}
        commandPaletteActions={commandPaletteActions}
        showShortcutsModal={showShortcutsModal}
        decidedPromotePreview={decidedPromotePreview}
        onToggleCompareDecided={async (target) => {
          if (!activeBoard) {
            return;
          }
          const nextId = activeBoard.decidedArtboardId === target.id ? null : target.id;
          const res = await api.setDecidedArtboard(activeBoard.id, {
            artboardId: nextId,
            promoteSystem: false,
          });
          setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
        }}
        onCloseCompare={() => setShowCompareModal(false)}
        onSelectSingleView={setSingleViewArtboardId}
        onChangeViewport={handleChangeViewport}
        onExportPng={(art) => void exportArtboardPng(art, false)}
        onCloseSingleView={() => setSingleViewArtboardId(null)}
        onCloseContextMenu={() => setContextMenu(null)}
        onCancelDelete={() => setConfirmDelete(null)}
        onConfirmDelete={async (target) => {
          setConfirmDelete(null);
          if (target.type === 'board') {
            await api.deleteBoard(target.board.id);
            await loadBoards(activeBoardId === target.board.id ? null : activeBoardId);
          } else {
            await executeDeleteArtboards(target.artboards);
          }
        }}
        onCloseCommandPalette={() => setShowCommandPalette(false)}
        onCloseShortcuts={() => setShowShortcutsModal(false)}
        onCancelDecidedPromote={() => setDecidedPromotePreview(null)}
        onConfirmDecidedPromote={(target, mode) => {
          setDecidedPromotePreview(null);
          void api
            .setDecidedArtboard(target.boardId, {
              artboardId: target.artboard.id,
              promoteSystem: true,
              mode,
              dryRun: false,
            })
            .then((res) => {
              setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
            });
        }}
      />

      {codeModalArtboardId &&
        (() => {
          const target = artboards.find((a) => a.id === codeModalArtboardId);
          return target ? (
            <CodeViewerModal
              artboard={target}
              liveDraft={liveCodeDraft}
              onClose={() => setCodeModalArtboardId(null)}
            />
          ) : null;
        })()}

      {toastMessage && (
        <CanvasToast
          toast={toastMessage}
          centerX={toastCenterX}
          onAction={() => {
            if (typeof toastMessage.undoHistoryEntryId === 'number') {
              void performUndoIfTop(toastMessage.undoHistoryEntryId);
              setToastMessage(null);
              return;
            }
            if (toastMessage.artboardId) {
              const target =
                artboardsRef.current.find((a) => a.id === toastMessage.artboardId) ??
                toastMessage.artboard;
              setSingleViewArtboardId(null);
              setShowCompareModal(false);
              setWorkspaceMode('design');
              if (target) {
                setSelectedArtboardIds([target.id]);
                fitArtboards([target], true);
              }
              setToastMessage(null);
            }
          }}
          onDismiss={() => setToastMessage(null)}
        />
      )}
    </div>
  );
}
