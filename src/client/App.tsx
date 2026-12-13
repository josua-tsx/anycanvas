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
  BoardSection,
  Comment,
  Flow,
  PublicRuntimeConfig,
} from '../shared/types.js';
import { AgentBuildDraftLayer } from './components/AgentBuildDraftCard.js';
import { AppOverlays } from './components/AppOverlays.js';
import { ArtboardFrame } from './components/ArtboardFrame.js';
import { BoardNotesLayer } from './components/BoardNotesLayer.js';
import { CanvasAtmosphere } from './components/CanvasAtmosphere.js';
import { CanvasDock } from './components/CanvasDock.js';
import { CanvasDragOverlays } from './components/CanvasDragOverlays.js';
import { CanvasRightDrawers } from './components/CanvasRightDrawers.js';
import { CanvasSectionsLayer } from './components/CanvasSectionsLayer.js';
import { CanvasTopBar } from './components/CanvasTopBar.js';
import { CanvasViewportOverlays } from './components/CanvasViewportOverlays.js';
import type { LiveCodeDraftSnapshot } from './components/CodeViewerModal.js';
import type { PendingCommentPick } from './components/CommentsPanel.js';
import type { ContextMenuEntry } from './components/ContextMenu.js';
import { FlowArrowPopover } from './components/FlowArrowPopover.js';
import { FlowArrowsLayer } from './components/FlowArrowsLayer.js';
import { PrototypePlayer } from './components/PrototypePlayer.js';
import { Sidebar } from './components/Sidebar.js';
import {
  buildCenterSectionRect,
  computeSelectedFlowAnchor,
  computeVisibleBounds,
  getViewportCenterWorld,
  handleCanvasImageDrop,
  useAppCommandPaletteActions,
} from './hooks/useAppStageHelpers.js';
import type { AuthState } from './hooks/useAuth.js';
import { useBoardActions } from './hooks/useBoardActions.js';
import { useBoardNotes } from './hooks/useBoardNotes.js';
import { useBoardSections } from './hooks/useBoardSections.js';
import { INITIAL_AGENT_ACTIVITY, useBoardSync } from './hooks/useBoardSync.js';
import { useBoardWorkflow } from './hooks/useBoardWorkflow.js';
import { type CameraSafeInsets, clampZoom, useCamera } from './hooks/useCamera.js';
import {
  computeSelectionGroupBox,
  projectDisplayedArtboards,
  projectDisplayedSections,
  useCanvasDrag,
} from './hooks/useCanvasDrag.js';
import { useCanvasShortcuts } from './hooks/useCanvasShortcuts.js';
import { useCanvasToast } from './hooks/useCanvasToast.js';
import { useContextMenus } from './hooks/useContextMenus.js';
import { useDesignSystemWorkspace } from './hooks/useDesignSystemWorkspace.js';
import { useFirstVisit } from './hooks/useFirstVisit.js';
import { useFlowWiring } from './hooks/useFlowWiring.js';
import { useHandoffWorkspace } from './hooks/useHandoffWorkspace.js';
import { useIframeBridge } from './hooks/useIframeBridge.js';
import { useInspectDrawerState } from './hooks/useInspectDrawerState.js';
import { useLiveAgentCursors } from './hooks/useLiveAgentCursors.js';
import { usePreferences } from './hooks/usePreferences.js';
import { useReportPresenceEditing } from './hooks/usePresence.js';
import { DEFAULT_LOCAL_RUNTIME_CONFIG } from './hooks/useRuntimeConfig.js';
import { useStudioModals } from './hooks/useStudioModals.js';
import { useVisualHistory } from './hooks/useVisualHistory.js';
import { useWorkspaceChrome } from './hooks/useWorkspaceChrome.js';
import { useWorkspaceHome } from './hooks/useWorkspaceHome.js';
import { useWorkspaceRouting } from './hooks/useWorkspaceRouting.js';
import { type BoardMeta, loadBoardMeta, saveBoardMeta } from './lib/board-meta.js';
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

const VIRTUALIZATION_THRESHOLD = 12;
const VIRTUALIZATION_OVERSCAN_PX = 200;
const EMPTY_COMMENTS: Comment[] = [];
const EMPTY_PIN_POSITIONS: ResolvedPinPosition[] = [];

export function App({
  runtimeConfig = DEFAULT_LOCAL_RUNTIME_CONFIG,
  auth,
}: {
  runtimeConfig?: PublicRuntimeConfig;
  auth?: AuthState;
}) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [artboards, setArtboards] = useState<Artboard[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [notes, setNotes] = useState<BoardNote[]>([]);
  const [sections, setSections] = useState<BoardSection[]>([]);
  const [loadedBoardId, setLoadedBoardId] = useState<string | null>(null);
  const [briefs, setBriefs] = useState<BoardBrief[]>([]);
  const [agentActivity, setAgentActivity] = useState<AgentActivitySnapshot>(INITIAL_AGENT_ACTIVITY);
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 800 });
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;

  const safeInsetsRef = useRef<CameraSafeInsets>({ left: 264, top: 68, right: 48, bottom: 92 });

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
  const { toastMessage, setToastMessage, showToast } = useCanvasToast();
  const [renamingTarget, setRenamingTarget] = useState<{
    artboardId: string;
    surface: 'sidebar' | 'canvas';
  } | null>(null);
  const [codeModalArtboardId, setCodeModalArtboardId] = useState<string | null>(null);
  const [liveCodeDraft, setLiveCodeDraft] = useState<LiveCodeDraftSnapshot | null>(null);
  const uploadImageInputRef = useRef<HTMLInputElement | null>(null);
  const [mcpHighlightedArtboardId, setMcpHighlightedArtboardId] = useState<string | null>(null);
  const [_copiedPrompt, setCopiedPrompt] = useState(false);

  const [globalPlayAnimations, setGlobalPlayAnimations] = useState(false);
  const [playingAnimationIds, setPlayingAnimationIds] = useState<string[]>([]);

  const [historyArtboardId, setHistoryArtboardId] = useState<string | null>(null);
  const [_historyVersions, setHistoryVersions] = useState<ArtboardVersion[]>([]);
  const [_historyLoading, setHistoryLoading] = useState(false);

  const [selectedArtboardIds, setSelectedArtboardIds] = useState<string[]>([]);
  const {
    compareIds,
    setCompareIds,
    compareArtboardIds,
    showCompareModal,
    setShowCompareModal,
    openCompare,
    singleViewArtboardId,
    setSingleViewArtboardId,
    singleViewInitialMode,
    openLiveCompare,
    showCommandPalette,
    setShowCommandPalette,
    showShortcutsModal,
    setShowShortcutsModal,
    decidedPromotePreview,
    setDecidedPromotePreview,
    resetBoardModals,
    closeOverlayModals,
    hasModalOpen,
  } = useStudioModals(artboards);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [runtimeErrors, setRuntimeErrors] = useState<Record<string, string>>({});
  const [boardReferences, setBoardReferences] = useState<BoardReference[]>([]);
  const [boardFonts, setBoardFonts] = useState<BoardFont[]>([]);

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
  const routeToBoardCallbackRef = useRef<((boardId: string) => void) | null>(null);
  const {
    rightDrawer,
    setRightDrawer: guardedSetRightDrawer,
    inspectTab,
    setInspectTab: guardedSetInspectTab,
    tweakArtboardId,
    setTweakArtboardId: guardedSetTweakArtboardId,
    setCodeDirty,
    guardInspectBeforeModeChange,
    previewHtmlByArtboardId,
    codeDiscardNonce,
    inspectGuardProps,
    guardedSelectBoard,
    handlePreviewHtmlChange,
    handleDiscardPreview,
    resetInspectDrawerOnBoardChange,
  } = useInspectDrawerState({
    activeBoardIdRef,
    setActiveBoardId,
    setRuntimeErrors,
    onBoardSwitched: (boardId) => routeToBoardCallbackRef.current?.(boardId),
  });
  const {
    uiPrefs,
    setUiPrefs,
    resolvedTheme,
    isCompactViewport,
    effectiveSidebarCollapsed,
    setThemePreference,
    toggleSidebar,
    togglePrototypeSidebar,
    toggleFlowArrows,
    activeFloatingMenu,
    setActiveFloatingMenu,
    activeFloatingMenuRef,
    rightDrawerWidth,
    rightDrawerWrapperRef,
  } = useWorkspaceChrome({ workspaceMode, rightDrawer });
  const prefs = usePreferences({ uiPrefs, setUiPrefs, auth });
  const routeHomeCallbackRef = useRef<(section: 'boards' | 'members') => void>(() => {});
  const routeBackToBoardCallbackRef = useRef<() => void>(() => {});
  const workspaceHome = useWorkspaceHome({
    workspaceId: auth?.workspace?.id,
    workspaceName: auth?.workspace?.name,
    workspaceKind: auth?.workspace?.kind,
    workspaces: auth?.workspaces,
    uiPrefs,
    setUiPrefs,
    onRouteHome: (section) => routeHomeCallbackRef.current(section),
    onRouteBackToBoard: () => routeBackToBoardCallbackRef.current(),
  });
  const showCanvasChrome = !workspaceHome.homeOpen && workspaceHome.revokedWorkspaceName === null;
  const historyArtboardIdRef = useRef<string | null>(null);
  const autoFittedBoardsRef = useRef<Set<string>>(new Set());
  const recentLocalMutationRef = useRef<Map<string, number>>(new Map());
  const pendingLocalCreateCountRef = useRef(0);
  const pendingPngRequestsRef = useRef<
    Map<string, (res: { dataUrl?: string; error?: string }) => void>
  >(new Map());

  const toolModeRef = useRef<ToolMode>(toolMode);
  const artboardsRef = useRef<Artboard[]>(artboards);
  const commentsRef = useRef<Comment[]>(comments);
  const flowsRef = useRef<Flow[]>(flows);
  const notesRef = useRef<BoardNote[]>(notes);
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
  notesRef.current = notes;
  selectedArtboardIdsRef.current = selectedArtboardIds;
  boardMetaRef.current = boardMeta;
  historyRef.current = historyStack;
  clipboardRef.current = clipboardSnapshots;
  isSpacePressedRef.current = isSpacePressed;
  pinPositionsRef.current = pinPositionsByArtboard;
  globalPlayAnimationsRef.current = globalPlayAnimations;
  playingAnimationIdsRef.current = playingAnimationIds;

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? null,
    [boards, activeBoardId],
  );
  activeBoardRef.current = activeBoard;

  const lockedSet = useMemo(() => new Set(boardMeta.lockedIds), [boardMeta.lockedIds]);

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
    (worldX: number, worldY: number) => void createNoteAt(worldX, worldY),
    [createNoteAt],
  );
  const setSelectedTextNoteId = setSelectedNoteId;
  const setEditingTextNoteId = setEditingNoteId;

  const sectionsRef = useRef<BoardSection[]>(sections);
  sectionsRef.current = sections;

  const {
    selectedSectionId,
    setSelectedSectionId,
    createSection,
    updateSection,
    deleteSection,
    moveSectionWithChildren,
  } = useBoardSections({
    activeBoardId,
    loadedBoardId,
    sections,
    setSections,
    setArtboards,
    boardMeta,
    updateBoardMeta,
    recordHistory,
    markLocalMutation,
    showToast,
  });

  const {
    boardsLoaded,
    boardLoadError,
    retryBoardLoad,
    wsStatus,
    reconnectWs,
    loadBoards,
    loadArtboards,
    loadFlows,
    loadNotes,
    loadSections,
    loadComments,
    loadVersions,
    presenceUsers,
    setPresenceEditing,
  } = useBoardSync({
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
    setSections,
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
    cloudMode: runtimeConfig.mode === 'cloud',
    onUnauthorized: auth?.markUnauthenticated,
    onWorkspaceChanged: () => void auth?.refresh(),
    onMembershipRevoked: workspaceHome.triggerRevoked,
    workspaceId: auth?.workspace?.id ?? null,
    workspaceKind: auth?.workspace?.kind ?? null,
    workspaceRole: auth?.role ?? null,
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
      resetBoardModals();
      setSelectedArtboardIds([]);
      setHistoryStack(EMPTY_HISTORY);
      cancelDragRef.current();
      setContextMenu(null);
      setRuntimeErrors({});
      resetFlowUiState();
    },
    onArtboardChangedEvent: (e, meta) => liveCursors.handleArtboardChangedEventRef.current(e, meta),
  });

  const workspaceRouting = useWorkspaceRouting({
    boards,
    boardsLoaded,
    activeBoardId,
    setActiveBoardId,
    workspaceId: auth?.workspace?.id ?? null,
    isGuest: auth?.workspace?.kind === 'guest',
    isTeam: Boolean(auth?.required) && auth?.workspace?.kind === 'team',
    homeOpen: workspaceHome.homeOpen,
    homeSection: workspaceHome.homeSection,
    setHomeOpenState: workspaceHome.setHomeOpen,
    setHomeSectionState: workspaceHome.setHomeSection,
    showToast,
  });
  routeHomeCallbackRef.current = workspaceRouting.navigateToHome;
  routeToBoardCallbackRef.current = workspaceRouting.navigateToBoard;
  routeBackToBoardCallbackRef.current = () => {
    if (activeBoardId) {
      workspaceRouting.navigateToBoard(activeBoardId);
    }
  };

  const liveCursors = useLiveAgentCursors({
    agentActivity,
    activeBoardId,
    artboards,
    reduceMotion: uiPrefs.reduceMotion,
    cloudMotion: uiPrefs.cloudMotion,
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
    notesRef,
    boardMetaRef,
    sectionsRef,
    createSection,
    historyRef,
    pendingLocalCreateCountRef,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    loadBoards,
    loadArtboards,
    loadFlows,
    loadNotes,
    loadSections,
    loadVersions,
    historyArtboardId,
    fitArtboards,
    showToast,
    onBoardCreated: workspaceRouting.navigateToBoard,
    authRequired: auth?.required === true,
    setBoards,
    setArtboards,
    setFlows,
    setNotes,
    setSections,
    setSelectedArtboardIds,
    setSelectedTextNoteId,
    setEditingTextNoteId,
    setHistoryStack,
    setCopiedPrompt,
    setCompareIds,
    setHistoryArtboardId,
    onOpenHistoryDrawer: (artId) => visualHistory.openHistory(artId),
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
        if (!guardInspectBeforeModeChange()) {
          return;
        }
        setSelectedFlowId(null);
        setContextMenu(null);
        setFlowWiringState({ kind: 'idle' });
      }
      setWorkspaceMode(nextMode);
    },
    [guardInspectBeforeModeChange, setFlowWiringState, setSelectedFlowId, workspaceMode],
  );

  const firstVisit = useFirstVisit({
    boardsLoaded,
    boardLoadError,
    boardCount: boards.length,
    activeBoardId,
    loadedBoardId,
    artboardCount: artboards.length,
    activeBoardIdRef,
    setBoards,
    setActiveBoardId,
    setLoadedBoardId,
    setBriefs,
    createPresetArtboard,
  });

  useCanvasShortcuts({
    canvasViewportRef,
    artboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    clipboardRef,
    toolModeRef,
    isModalOpen: Boolean(
      hasModalOpen || firstVisit.stage === 'first-visit' || confirmDelete || codeModalArtboardId,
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
    sectionsRef,
    activeBoardIdRef,
    isSpacePressedRef,
    toolModeRef,
    applyCameraToDom,
    setCamera,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    createSection,
    updateSection,
    moveSectionWithChildren,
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
  useReportPresenceEditing(
    setPresenceEditing,
    auth?.role,
    dragState,
    tweakArtboardId,
    rightDrawer,
    selectedArtboardIds,
  );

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
    onOpenHistoryDrawer: (artId) => visualHistory.openHistory(artId),
    setShowShortcutsModal,
  });

  const displayedArtboards = useMemo(
    () => projectDisplayedArtboards(artboards, dragState),
    [artboards, dragState],
  );
  const displayedSections = useMemo(
    () => projectDisplayedSections(sections, dragState),
    [sections, dragState],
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
    navigateToComment,
    handleSelectPin,
    pendingPinPopoverData,
    activePinPopoverData,
    openCommentsByArtboard,
    artboardTitles,
    openCommentCount,
    designTokenCount,
    auditByArtboardId,
    handleInspectArtboard,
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
    updateSection,
    deleteSection,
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

  const handleOpenSingleView = useCallback(
    (target: Artboard) => {
      setSingleViewArtboardId(target.id);
    },
    [setSingleViewArtboardId],
  );

  const shouldVirtualize = displayedArtboards.length > VIRTUALIZATION_THRESHOLD;
  const visibleBounds = useMemo(
    () => computeVisibleBounds(camera, viewportSize, VIRTUALIZATION_OVERSCAN_PX),
    [camera, viewportSize],
  );

  const visualHistory = useVisualHistory({
    activeBoardId,
    artboards,
    selectedArtboardIds,
    onRevertVersion: handleRevertVersion,
  });
  const handoffWorkspace = useHandoffWorkspace({
    activeBoard,
    artboards,
    sections,
    flows,
    notesCount: notes.length,
    openComments: comments,
    pendingBriefs: briefs,
    auditByArtboardId,
    selectedArtboardIds,
    selectedSectionId,
    showToast,
  });
  const designSystemWorkspace = useDesignSystemWorkspace({
    board: activeBoard,
    artboards,
    selectedArtboardIds,
    setBoards,
    recordHistory,
    performUndoIfTop,
  });
  const commandPaletteActions = useAppCommandPaletteActions({
    artboards,
    boards,
    selectedArtboardIds,
    sidebarCollapsed: uiPrefs.sidebarCollapsed,
    setSelectedArtboardIds,
    fitArtboards,
    guardedSelectBoard,
    animateCameraTo,
    createPresetArtboard,
    handleInspectArtboard,
    guardedSetRightDrawer,
    openDesignSystem: () => designSystemWorkspace.openWorkspace('styles'),
    toggleFlowArrows,
    openShortcuts: () => setShowShortcutsModal(true),
  });
  const selectedFlow = useMemo(
    () => (selectedFlowId ? (flows.find((f) => f.id === selectedFlowId) ?? null) : null),
    [flows, selectedFlowId],
  );
  const selectedFlowAnchor = useMemo(
    () => computeSelectedFlowAnchor(selectedFlow, displayedArtboards, camera, canvasViewportRef),
    [selectedFlow, displayedArtboards, camera, canvasViewportRef],
  );
  const vendorBaseUrl = window.location.origin;
  safeInsetsRef.current = {
    left: effectiveSidebarCollapsed ? 48 : 272,
    top: 68,
    right: rightDrawer !== null ? Math.max(320, rightDrawerWidth + 24) : 48,
    bottom: 92,
  };
  const liveCam = cameraRef.current;
  const invZoom = 1 / Math.max(liveCam.zoom, 0.1);
  const sidebarOffset = effectiveSidebarCollapsed ? 12 : 272;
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
          if (file) void createScreenshotArtboard(file);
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
        onDrop={(e) => handleCanvasImageDrop(e, cameraRef.current, createScreenshotArtboard)}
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
        <CanvasAtmosphere rightOffset={effectiveDrawerWidth} showMotionToggle={!rightDrawer} />

        {!activeBoard || firstVisit.stage === 'loading' || firstVisit.stage === 'load-error' ? (
          !activeBoard && firstVisit.stage !== 'loading' && firstVisit.stage !== 'load-error' ? (
            <div
              className="h-full w-full flex items-center justify-center text-sm"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Create or select a board in the top bar to begin.
            </div>
          ) : null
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
                  assetBaseUrl={runtimeConfig.assetBaseUrl}
                  cloudCsp={runtimeConfig.capabilities.cloudCsp}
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
                  readOnly={auth?.role === 'viewer'}
                  presenceUsers={presenceUsers}
                  presenceSelfId={auth?.user?.id ?? null}
                  isDecided={artboard.status === 'decided'}
                  isPrototypeStart={activeBoard.prototypeStartArtboardId === artboard.id}
                  isSelectedForCompare={compareIds.includes(artboard.id)}
                  isMcpHighlighted={mcpHighlightedArtboardId === artboard.id}
                  isAgentWorking={liveCursors.activeWorkingArtboardIds.has(artboard.id)}
                  editCursorTarget={liveCursors.editTargetByArtboardId.get(artboard.id) ?? null}
                  cursorMotionMode={liveCursors.cursorMotionMode}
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
            <AgentBuildDraftLayer
              drafts={liveCursors.liveCursorTargets.buildDrafts}
              motionMode={liveCursors.cursorMotionMode}
            />
            <BoardNotesLayer
              notes={notes}
              selectedNoteId={selectedNoteId}
              editingNoteId={editingNoteId}
              resizingNoteId={resizingNoteId}
              onSelectNote={(noteId) => {
                setSelectedArtboardIds([]);
                setSelectedNoteId(noteId);
              }}
              onStartEditNote={(noteId) => {
                setSelectedArtboardIds([]);
                setSelectedNoteId(noteId);
                setEditingNoteId(noteId);
              }}
              onStopEditNote={() => setEditingNoteId(null)}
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
          readOnly={auth?.role === 'viewer'}
          firstVisit={firstVisit}
          briefs={briefs}
          wsStatus={wsStatus}
          onReconnectWs={reconnectWs}
          boardLoadError={boardLoadError}
          onRetryBoardLoad={retryBoardLoad}
          flowWiringKind={flowWiringState.kind}
          toolMode={toolMode}
          suppressFlowHint={
            workspaceMode === 'design' &&
            firstVisit.stage !== 'first-visit' &&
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
          moreMenuOpen={activeFloatingMenu === 'screen-actions'}
          onSetMoreMenuOpen={(open) => setActiveFloatingMenu(open ? 'screen-actions' : 'none')}
          onRenameArtboard={(art) => setRenamingTarget({ artboardId: art.id, surface: 'canvas' })}
          onViewCode={(art) => setCodeModalArtboardId(art.id)}
          onDismissInlineEditWarning={() => setInlineEditWarning(null)}
          onInspectArtboard={(target) => handleInspectArtboard(target, 'tweaks')}
          onOpenSingleView={setSingleViewArtboardId}
          onEnterEditText={(art) => {
            setToolMode('edit');
            setInlineEditWarning(null);
            fitArtboards([art], true);
            iframeRefs.current.get(art.id)?.focus();
          }}
          onMarkLocalMutation={markLocalMutation}
          onSetBoards={setBoards}
          onSetArtboards={setArtboards}
          onSetDecidedPromotePreview={setDecidedPromotePreview}
          onDuplicateSnapshots={(snaps) => void duplicateSnapshots(snaps)}
          onToggleLock={toggleLockArtboards}
          onExportPng={(art) => void exportArtboardPng(art, false)}
          onOpenHandoff={(items) =>
            void handoffWorkspace.copyDirectImplementPrompt({
              scope: 'selection',
              artboardIds: items.map((a) => a.id),
            })
          }
          onOpenLiveCompare={(items) => openLiveCompare(items.map((a) => a.id))}
          onCompare={openCompare}
          onTidyRow={(items) => void handleTidyRow(items)}
          onGroupSection={handleGroupIntoSection}
          sharedSection={findSharedSectionForSelection(selectedArtboardIds, artboards, sections)}
          onUngroupSection={handleDeleteSection}
          onRequestDelete={requestDeleteArtboards}
          onSetComments={setComments}
          onSubmitInlineComment={handleSubmitInlineComment}
          onCancelPendingComment={() => setPendingCommentPick(null)}
          onClosePinPopover={() => setActivePinCommentId(null)}
          onCopySingleCommentPrompt={handleCopySingleCommentPrompt}
          actorRole={auth?.role ?? null}
          actorUserId={auth?.user?.id ?? null}
          onOpenConnectAgent={() => guardedSetRightDrawer('connect-agent')}
        />
      )}

      {workspaceMode === 'design' && (
        <CanvasDock
          hasActiveBoard={Boolean(activeBoard)}
          sidebarCollapsed={effectiveSidebarCollapsed}
          rightDrawerWidth={rightDrawerWidth}
          viewportWidth={viewportSize.width}
          toolMode={toolMode}
          artboardCount={artboards.length}
          canUndo={historyStack.past.length > 0}
          canRedo={historyStack.future.length > 0}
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
            commitCamera({ ...cameraRef.current, zoom: clampZoom(cameraRef.current.zoom - 0.1, 2) })
          }
          onZoomIn={() =>
            commitCamera({ ...cameraRef.current, zoom: clampZoom(cameraRef.current.zoom + 0.1, 2) })
          }
          onFitArtboards={() => fitArtboards(artboards, true)}
          onResetZoom={() =>
            commitCamera({ panX: effectiveSidebarCollapsed ? 32 : 272, panY: 76, zoom: 1 })
          }
          onOpenShortcuts={() => setShowShortcutsModal(true)}
          onOpenQuickTour={() => {
            setUiPrefs((prev) => ({ ...prev, dismissedModeTips: [] }));
            firstVisit.openOnboardingTour();
          }}
          onToggleGlobalAnimations={() => setGlobalPlayAnimations((v) => !v)}
          onToggleFlowArrows={toggleFlowArrows}
          readOnly={auth?.role === 'viewer'}
        />
      )}

      {showCanvasChrome && (
        <CanvasTopBar
          boards={boards}
          activeBoard={activeBoard}
          artboardCount={artboards.length}
          sidebarCollapsed={
            workspaceMode === 'prototype'
              ? !uiPrefs.prototypeSidebarOpen
              : effectiveSidebarCollapsed
          }
          rightDrawerWidth={rightDrawerWidth}
          workspaceMode={workspaceMode}
          onToggleSidebar={workspaceMode === 'prototype' ? togglePrototypeSidebar : toggleSidebar}
          onChangeWorkspaceMode={handleChangeWorkspaceMode}
          onSelectBoard={guardedSelectBoard}
          onCreateBoard={handleCreateBoard}
          onRenameBoard={handleRenameBoard}
          onDeleteBoard={handleRequestDeleteBoard}
          artboards={artboards}
          sections={sections}
          selectedArtboardIds={selectedArtboardIds}
          selectedSectionId={selectedSectionId}
          resolveHandoffData={handoffWorkspace.resolveHandoffData}
          onOpenDevInspect={handoffWorkspace.openDevInspect}
          showToast={showToast}
          auth={auth}
          runtimeConfig={runtimeConfig}
          onOpenPreferences={prefs.openPreferences}
          onOpenAgentTokens={prefs.openAccessTokens}
          workspaceHome={workspaceHome}
          presenceUsers={presenceUsers}
          activeFloatingMenu={activeFloatingMenu}
          onSetActiveFloatingMenu={setActiveFloatingMenu}
          resolvedTheme={resolvedTheme}
          onToggleTheme={() => setThemePreference(resolvedTheme === 'dark' ? 'light' : 'dark')}
        />
      )}
      {workspaceMode === 'design' && showCanvasChrome && (
        <Sidebar
          collapsed={effectiveSidebarCollapsed}
          isDrawerOverlay={isCompactViewport}
          resolvedTheme={resolvedTheme}
          boards={boards}
          activeBoard={activeBoard}
          artboards={artboards}
          sections={sections}
          notes={notes}
          selectedNoteId={selectedNoteId}
          selectedArtboardIds={selectedArtboardIds}
          lockedIds={boardMeta.lockedIds}
          openCommentCount={openCommentCount}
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
          auth={auth}
          workspaceHome={workspaceHome}
          activeFloatingMenu={activeFloatingMenu}
          onSetActiveFloatingMenu={setActiveFloatingMenu}
          onCreatePresetArtboard={(preset) => void createPresetArtboard(preset)}
          onTriggerUploadImage={() => uploadImageInputRef.current?.click()}
          onAddNoteAtCenter={() => {
            const c = getViewportCenterWorld(
              canvasViewportRef.current,
              viewportSize,
              cameraRef.current,
            );
            addTextNoteAt(c.x, c.y);
          }}
          onAddSectionAtCenter={() =>
            void createSection(
              buildCenterSectionRect(canvasViewportRef.current, viewportSize, cameraRef.current),
            )
          }
          maxTeamsPerOwner={runtimeConfig.teams?.maxTeamsPerOwner ?? 5}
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
          onToggleRightDrawer={(kind) => guardedSetRightDrawer((c) => (c === kind ? null : kind))}
          onOpenDesignSystem={() => designSystemWorkspace.openWorkspace('styles')}
          designSystemOpen={designSystemWorkspace.open}
          onOpenHistory={visualHistory.openHistory}
          onOpenCommandPalette={() => setShowCommandPalette(true)}
          onToggleConnectAgent={() =>
            guardedSetRightDrawer((c) => (c === 'connect-agent' ? null : 'connect-agent'))
          }
          onDeleteSection={handleDeleteSection}
          onOpenSectionHandoff={(section) =>
            void handoffWorkspace.copyDirectImplementPrompt({
              scope: 'section',
              sectionId: section.id,
            })
          }
        />
      )}
      <CanvasRightDrawers
        workspaceMode={workspaceMode}
        rightDrawerWrapperRef={rightDrawerWrapperRef}
        rightDrawer={rightDrawer}
        inspectTab={inspectTab}
        onChangeInspectTab={guardedSetInspectTab}
        activeBoard={activeBoard}
        agentActivity={agentActivity}
        artboards={artboards}
        selectedArtboardIds={selectedArtboardIds}
        artboardsRef={artboardsRef}
        activeBoardIdRef={activeBoardIdRef}
        flows={flows}
        flowSelectorStatusById={flowSelectorStatusById}
        auditByArtboardId={auditByArtboardId}
        tweakArtboardId={tweakArtboardId}
        pendingCommentPick={pendingCommentPick}
        comments={comments}
        commentsRef={commentsRef}
        artboardTitles={artboardTitles}
        activeCommentId={activePinCommentId ?? highlightedCommentId}
        vendorBaseUrl={vendorBaseUrl}
        cloudAuthEnabled={auth?.required === true}
        createdBearerToken={prefs.createdBearerToken}
        onOpenAccessTokens={() => prefs.openAccessTokens()}
        workspaceRole={auth?.role ?? null}
        actorUserId={auth?.user?.id ?? null}
        markLocalMutation={markLocalMutation}
        recordHistory={recordHistory}
        loadComments={loadComments}
        onSelectTweakArtboard={guardedSetTweakArtboardId}
        onPreviewTweaks={handlePreviewTweaks}
        codeDiscardNonce={codeDiscardNonce}
        onCodeDirtyChange={setCodeDirty}
        inspectGuardProps={inspectGuardProps}
        onCodeDraftSnapshotChange={setLiveCodeDraft}
        onOpenCodeViewerModal={(artboardId) => setCodeModalArtboardId(artboardId)}
        onPreviewHtmlChange={handlePreviewHtmlChange}
        onSelectComment={navigateToComment}
        onCopyCommentPrompt={handleCopySingleCommentPrompt}
        onTogglePrototypeStart={handleTogglePrototypeStart}
        onCreateFlow={handleCreateFlowFromDrawer}
        onUpdateFlow={handleUpdateFlow}
        onDeleteFlow={handleDeleteFlow}
        onJumpToFlow={(flow) => {
          const pair = artboards.filter(
            (a) => a.id === flow.fromArtboardId || a.id === flow.toArtboardId,
          );
          if (pair.length > 0) fitArtboards(pair, true);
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
        onShowArtboard={(artId) => {
          const target = artboards.find((a) => a.id === artId);
          if (!target) return;
          setSelectedArtboardIds([target.id]);
          fitArtboards([target], true);
        }}
        onVerifiedActivity={setAgentActivity}
        setBoards={setBoards}
        setArtboards={setArtboards}
        setComments={setComments}
        setPendingCommentPick={setPendingCommentPick}
        setRightDrawer={guardedSetRightDrawer}
      />

      {workspaceMode === 'prototype' && activeBoard && (
        <PrototypePlayer
          board={activeBoard}
          artboards={artboards}
          flows={flows}
          selectedArtboardIds={selectedArtboardIds}
          loadedBoardId={loadedBoardId}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={runtimeConfig.assetBaseUrl}
          cloudCsp={runtimeConfig.capabilities.cloudCsp}
          sidebarOpen={uiPrefs.prototypeSidebarOpen}
          reduceMotion={uiPrefs.reduceMotion}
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
            if (target)
              void focusWorldPoint(target.x + target.width / 2, target.y + target.height / 2, 1.0, {
                forcePan: true,
              });
          }}
          onExit={() => setWorkspaceMode('design')}
        />
      )}
      <AppOverlays
        workspaceMode={workspaceMode}
        toolMode={toolMode}
        firstVisit={firstVisit}
        uiPrefs={uiPrefs}
        setUiPrefs={setUiPrefs}
        toastCenterX={toastCenterX}
        activeBoard={activeBoard}
        activeBoardId={activeBoardId}
        artboards={artboards}
        artboardsRef={artboardsRef}
        boardFonts={boardFonts}
        vendorBaseUrl={vendorBaseUrl}
        runtimeConfig={runtimeConfig}
        showCompareModal={showCompareModal}
        compareArtboardIds={compareArtboardIds}
        singleViewArtboardId={singleViewArtboardId}
        singleViewInitialMode={singleViewInitialMode}
        liveCompare={boardMeta.liveCompare}
        updateBoardMeta={updateBoardMeta}
        contextMenu={contextMenu}
        confirmDelete={confirmDelete}
        showCommandPalette={showCommandPalette}
        commandPaletteActions={commandPaletteActions}
        showShortcutsModal={showShortcutsModal}
        decidedPromotePreview={decidedPromotePreview}
        setBoards={setBoards}
        setArtboards={setArtboards}
        setShowCompareModal={setShowCompareModal}
        setSingleViewArtboardId={setSingleViewArtboardId}
        handleChangeViewport={handleChangeViewport}
        exportArtboardPng={exportArtboardPng}
        setContextMenu={setContextMenu}
        setConfirmDelete={setConfirmDelete}
        loadBoards={loadBoards}
        executeDeleteArtboards={executeDeleteArtboards}
        setShowCommandPalette={setShowCommandPalette}
        setShowShortcutsModal={setShowShortcutsModal}
        setDecidedPromotePreview={setDecidedPromotePreview}
        codeModalArtboardId={codeModalArtboardId}
        liveCodeDraft={liveCodeDraft}
        setCodeModalArtboardId={setCodeModalArtboardId}
        toastMessage={toastMessage}
        setToastMessage={setToastMessage}
        performUndoIfTop={performUndoIfTop}
        closeOverlayModals={closeOverlayModals}
        setWorkspaceMode={setWorkspaceMode}
        setSelectedArtboardIds={setSelectedArtboardIds}
        fitArtboards={fitArtboards}
        prefs={prefs}
        onSelectTheme={setThemePreference}
        auth={auth}
        agentActivity={agentActivity}
        visualHistory={visualHistory}
        handoffWorkspace={handoffWorkspace}
        designSystemWorkspace={designSystemWorkspace}
        workspaceHome={workspaceHome}
        boards={boards}
        onSelectBoard={guardedSelectBoard}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        boardReferences={boardReferences}
        setBoardReferences={setBoardReferences}
        setBoardFonts={setBoardFonts}
      />
    </div>
  );
}
