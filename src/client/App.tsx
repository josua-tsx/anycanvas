import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardVersion,
  Board,
  BoardFont,
  BoardNote,
  BoardReference,
  BoardSection,
  Comment,
  Flow,
  PublicRuntimeConfig,
} from '../shared/types.js';
import { AppOverlays } from './components/AppOverlays.js';
import { CanvasDock } from './components/CanvasDock.js';
import type { ConfirmDeleteTarget } from './components/CanvasModals.js';
import { CanvasRightDrawers } from './components/CanvasRightDrawers.js';
import { CanvasStage } from './components/CanvasStage.js';
import { CanvasTopBar } from './components/CanvasTopBar.js';
import { CanvasViewportOverlays } from './components/CanvasViewportOverlays.js';
import type { PendingCommentPick } from './components/CommentsPanel.js';
import type { ContextMenuEntry } from './components/ContextMenu.js';
import { FlowArrowPopover } from './components/FlowArrowPopover.js';
import { PrototypePlayer } from './components/PrototypePlayer.js';
import { Sidebar } from './components/Sidebar.js';
import {
  computeStudioLayoutMetrics,
  getViewportCenterWorld,
  handleCanvasImageDrop,
  useAppCommandPaletteActions,
  useSelectedFlowAnchor,
  useSelectionActionScreenPos,
  useViewportSize,
} from './hooks/useAppStageHelpers.js';
import { type AuthState, usePendingAuthNotice } from './hooks/useAuth.js';
import { useBoardActions } from './hooks/useBoardActions.js';
import { useBoardNotes } from './hooks/useBoardNotes.js';
import { useBoardPages } from './hooks/useBoardPages.js';
import { useBoardSections } from './hooks/useBoardSections.js';
import { useBoardStage } from './hooks/useBoardStage.js';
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
import { useBoardVirtualizationAndCss } from './hooks/useCanvasVirtualization.js';
import { useCommentPinHover } from './hooks/useCommentPinHover.js';
import { useContextMenus } from './hooks/useContextMenus.js';
import { useDesignSystemPanel } from './hooks/useDesignSystemPanel.js';
import { useFlowWiring } from './hooks/useFlowWiring.js';
import { useHandoffWorkspace } from './hooks/useHandoffWorkspace.js';
import { useHelpFeedback } from './hooks/useHelpFeedback.js';
import { useIframeBridge } from './hooks/useIframeBridge.js';
import { useInspectDrawerState } from './hooks/useInspectDrawerState.js';
import { useLiveAgentCursors } from './hooks/useLiveAgentCursors.js';
import { usePreferences } from './hooks/usePreferences.js';
import { useReportPresenceEditing } from './hooks/usePresence.js';
import { DEFAULT_LOCAL_RUNTIME_CONFIG } from './hooks/useRuntimeConfig.js';
import { useStudioModals } from './hooks/useStudioModals.js';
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
import {
  type ResolvedPinPosition,
  syncCommentToolCursor,
  type ToolMode,
} from './lib/iframe-bridge.js';
import { findSharedSectionForSelection } from './lib/section-geometry.js';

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
  const [agentActivity, setAgentActivity] = useState<AgentActivitySnapshot>(INITIAL_AGENT_ACTIVITY);
  const viewportSizeRef = useRef({ width: 1280, height: 800 });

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
  const viewportSize = useViewportSize(canvasViewportRef, activeBoardId);
  viewportSizeRef.current = viewportSize;

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  useLayoutEffect(() => {
    syncCommentToolCursor(toolMode === 'comment');
    return () => syncCommentToolCursor(false);
  }, [toolMode]);
  const [workspaceMode, setWorkspaceMode] = useState<'design' | 'prototype'>('design');
  const [pendingCommentPick, setPendingCommentPick] = useState<PendingCommentPick | null>(null);
  const [pinPositionsByArtboard, setPinPositionsByArtboard] = useState<
    Record<string, ResolvedPinPosition[]>
  >({});
  const pinHover = useCommentPinHover();
  const effectivePinCommentId = pendingCommentPick ? null : pinHover.effectiveCommentId;
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const [inlineEditWarning, setInlineEditWarning] = useState<string | null>(null);
  const { toastMessage, setToastMessage, showToast } = useCanvasToast();
  usePendingAuthNotice(auth, showToast);
  const [renamingTarget, setRenamingTarget] = useState<{
    artboardId: string;
    surface: 'sidebar' | 'canvas';
  } | null>(null);
  const uploadImageInputRef = useRef<HTMLInputElement | null>(null);
  const [mcpHighlightedArtboardId, setMcpHighlightedArtboardId] = useState<string | null>(null);
  const [_copiedPrompt, setCopiedPrompt] = useState(false);

  const [globalPlayAnimations, setGlobalPlayAnimations] = useState(false);
  const [playingAnimationIds, setPlayingAnimationIds] = useState<string[]>([]);

  const [historyArtboardId, setHistoryArtboardId] = useState<string | null>(null);
  const [_historyVersions, setHistoryVersions] = useState<ArtboardVersion[]>([]);
  const [_historyLoading, setHistoryLoading] = useState(false);

  const [selectedArtboardIds, setSelectedArtboardIds] = useState<string[]>([]);
  const [agentHubRequestedTab, setAgentHubRequestedTab] = useState<{
    tab: 'activity' | 'setup';
    nonce: number;
  } | null>(null);

  const {
    compareIds,
    setCompareIds,
    compareArtboardIds,
    showCompareModal,
    setShowCompareModal,
    openCompare,
    singleViewArtboardId,
    setSingleViewArtboardId,
    showCommandPalette,
    setShowCommandPalette,
    showShortcutsModal,
    setShowShortcutsModal,
    versionPopoverArtboardId,
    setVersionPopoverArtboardId,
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

  const [confirmDelete, setConfirmDelete] = useState<ConfirmDeleteTarget | null>(null);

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
    guardInspectBeforeModeChange,
    inspectGuardProps,
    guardedSelectBoard,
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
    toggleRadialAdd,
    activeFloatingMenu,
    setActiveFloatingMenu,
    activeFloatingMenuRef,
    rightDrawerWidth,
    rightDrawerWrapperRef,
  } = useWorkspaceChrome({ workspaceMode, rightDrawer });
  const prefs = usePreferences({ uiPrefs, setUiPrefs, auth });
  const helpFeedback = useHelpFeedback({ activeBoardId });
  const routeHomeCallbackRef = useRef<() => void>(() => {});
  const routeBackToBoardCallbackRef = useRef<() => void>(() => {});
  const workspaceHome = useWorkspaceHome({
    workspaceId: auth?.workspace?.id,
    workspaceName: auth?.workspace?.name,
    workspaceKind: auth?.workspace?.kind,
    workspaces: auth?.workspaces,
    uiPrefs,
    setUiPrefs,
    guestHomeEnabled: runtimeConfig.auth?.guestMode === 'open',
    onRouteHome: () => routeHomeCallbackRef.current(),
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
  const reloadBoardEntitiesRef = useRef<(boardId: string) => void>(() => {});
  const clearPageOverlaysRef = useRef<() => void>(() => {});
  const boardPages = useBoardPages({
    activeBoardId,
    artboards,
    sections,
    notes,
    setArtboards,
    setSelectedArtboardIds,
    setConfirmDelete,
    markLocalMutation,
    recordHistory,
    showToast,
    onReloadBoardAfterDelete: (boardId) => reloadBoardEntitiesRef.current(boardId),
    onClearPageSelectionOverlays: () => clearPageOverlaysRef.current(),
    readOnly: auth?.role === 'viewer',
  });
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
    handleJumpToFlow,
    handleWireFlowsFromPrototype,
    flowStartsControl,
    setFlowStarts,
  } = useFlowWiring({
    toolMode,
    activeBoardId,
    activeBoardIdRef,
    artboardsRef,
    flowsRef,
    cameraRef,
    canvasViewportRef,
    setBoards,
    setFlows,
    setToolMode,
    setSelectedArtboardIds,
    setWorkspaceMode,
    fitArtboards,
    focusWorldPoint,
    readOnly: auth?.role === 'viewer',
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
    activePageIdRef: boardPages.activePageIdRef,
    loadedBoardId,
    notes,
    setNotes,
    boardMeta,
    updateBoardMeta,
    recordHistory,
    showToast,
    zoomRef,
  });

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
    activePageIdRef: boardPages.activePageIdRef,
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
    reloadBoardEntities,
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
    setFlowStarts,
    setNotes,
    setSections,
    setPages: boardPages.setPages,
    setLoadedBoardId,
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
      setBoardMeta(boardId ? loadBoardMeta(boardId) : { lockedIds: [], textNotes: [] });
      setHistoryArtboardId(null);
      resetInspectDrawerOnBoardChange();
      setPendingCommentPick(null);
      pinHover.clearAllPins();
      setHighlightedCommentId(null);
      setPinPositionsByArtboard({});
      setSelectedNoteId(null);
      setEditingNoteId(null);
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
  reloadBoardEntitiesRef.current = reloadBoardEntities;

  const workspaceRouting = useWorkspaceRouting({
    boards,
    boardsLoaded,
    activeBoardId,
    setActiveBoardId,
    workspaceId: auth?.workspace?.id ?? null,
    isGuest: auth?.workspace?.kind === 'guest',
    guestHomeEnabled: runtimeConfig.auth?.guestMode === 'open',
    isTeam: Boolean(auth?.required) && auth?.workspace?.kind === 'team',
    homeOpen: workspaceHome.homeOpen,
    setHomeOpenState: workspaceHome.setHomeOpen,
    setTeamSettingsOpenState: workspaceHome.setTeamSettingsOpen,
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

  const { isArtboardAnimating, registerIframe, contentHeightsByArtboard } = useIframeBridge({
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
    onCommentToggle: () => setToolMode((m) => (m === 'comment' ? 'select' : 'comment')),
  });

  const handleOpenHistoryDrawer = useCallback(
    (artId?: string) => {
      const targetId = artId ?? selectedArtboardIds[0] ?? artboards[0]?.id ?? null;
      if (targetId) setVersionPopoverArtboardId(targetId);
    },
    [artboards, selectedArtboardIds, setVersionPopoverArtboardId],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable across renders
  const handleClearOverlays = useCallback(() => {
    setContextMenu(null);
    pinHover.clearAllPins();
    setSelectedFlowId(null);
    setSelectedSectionId(null);
    if (flowWiringStateRef.current.kind !== 'idle') {
      setFlowWiringState({ kind: 'idle' });
    }
  }, []);
  clearPageOverlaysRef.current = () => {
    setSelectedNoteId(null);
    handleClearOverlays();
  };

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
    handleToggleArtboardHeight,
    handleCreateBoard,
    handleRenameBoard,
    handleRequestDeleteBoard,
    handlePreviewTweaks,
    handleRevertPrevious,
  } = useBoardActions({
    boards,
    iframeRefs,
    pendingPngRequestsRef,
    activeBoardIdRef,
    activePageIdRef: boardPages.activePageIdRef,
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
    setSelectedTextNoteId: setSelectedNoteId,
    setEditingTextNoteId: setEditingNoteId,
    setHistoryStack,
    setCopiedPrompt,
    setCompareIds,
    setHistoryArtboardId,
    onOpenHistoryDrawer: handleOpenHistoryDrawer,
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

  const boardStage = useBoardStage({
    boardsLoaded,
    boardLoadError,
    activeBoardId,
    loadedBoardId,
    artboardCount: artboards.length,
    boardCount: boards.length,
    activeBoardIdRef,
    setBoards,
    setActiveBoardId,
    setLoadedBoardId,
    createPresetArtboard,
  });

  useCanvasShortcuts({
    canvasViewportRef,
    artboardsRef: boardPages.pageArtboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    clipboardRef,
    toolModeRef,
    isModalOpen: Boolean(hasModalOpen || confirmDelete),
    workspaceMode,
    readOnly: auth?.role === 'viewer',
    hasActiveBoard: Boolean(activeBoard),
    onToggleRadialAdd: toggleRadialAdd,
    hasActiveFloatingMenu: () => activeFloatingMenuRef.current !== 'none',
    onCloseActiveFloatingMenu: () => setActiveFloatingMenu('none'),
    onOpenCodeTab: (artboardId) => {
      guardedSetTweakArtboardId(artboardId);
      guardedSetInspectTab('code');
      guardedSetRightDrawer('artboard-inspect');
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
    setActivePinCommentId: pinHover.clearAllPins,
    setHighlightedCommentId,
    setSelectedArtboardIds,
    onDeleteSelectedNote: () => {
      if (!selectedNoteId) return false;
      const target = notes.find((n) => n.id === selectedNoteId);
      if (!target) return false;
      void deleteNote(target);
      return true;
    },
    onClearNoteSelection: () => setSelectedNoteId(null),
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
    artboardsRef: boardPages.pageArtboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    sectionsRef: boardPages.pageSectionsRef,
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
    addTextNoteAt: createNoteAt,
    setArtboards,
    setSelectedArtboardIds,
    setSelectedTextNoteId: setSelectedNoteId,
    setEditingTextNoteId: setEditingNoteId,
    setToolMode,
    onClearOverlays: handleClearOverlays,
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
    artboardsRef: boardPages.pageArtboardsRef,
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
    addTextNoteAt: createNoteAt,
    fitArtboards,
    animateCameraTo,
    setSelectedArtboardIds,
    setContextMenu,
    setSingleViewArtboardId,
    setGlobalPlayAnimations,
    setPlayingAnimationIds,
    setClipboardSnapshots,
    setHistoryArtboardId,
    onOpenHistoryDrawer: handleOpenHistoryDrawer,
    setShowShortcutsModal,
    pagesControl: boardPages.sidebarProps,
    sectionsRef: boardPages.pageSectionsRef,
    onGroupSection: handleGroupIntoSection,
    onUngroupSection: (sec) => void deleteSection(sec as BoardSection),
  });

  const displayedArtboards = useMemo(
    () => projectDisplayedArtboards(boardPages.pageArtboards, dragState),
    [boardPages.pageArtboards, dragState],
  );
  const displayedSections = useMemo(
    () => projectDisplayedSections(boardPages.pageSections, dragState),
    [boardPages.pageSections, dragState],
  );
  const selectedDisplayedArtboards = useMemo(
    () => displayedArtboards.filter((a) => selectedArtboardIds.includes(a.id)),
    [displayedArtboards, selectedArtboardIds],
  );
  const selectionGroupBox = useMemo(
    () => computeSelectionGroupBox(selectedDisplayedArtboards),
    [selectedDisplayedArtboards],
  );
  const selectionActionScreenPos = useSelectionActionScreenPos(
    selectionGroupBox,
    dragState !== null,
    camera,
    canvasViewportRef,
    viewportSize,
  );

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
    camera,
    cameraRef,
    canvasViewportRef,
    viewportSizeRef,
    pinPositionsByArtboard,
    pinPositionsRef,
    pendingCommentPick,
    activePinCommentId: effectivePinCommentId,
    animateCameraTo,
    loadVersions,
    recordHistory,
    showToast,
    updateSection,
    deleteSection,
    setBoards,
    setComments,
    setPendingCommentPick,
    setActivePinCommentId: pinHover.setPinnedCommentId,
    setHighlightedCommentId,
    setSelectedArtboardIds,
    setTweakArtboardId: guardedSetTweakArtboardId,
    setHistoryArtboardId,
    setInspectTab: guardedSetInspectTab,
    setRightDrawer: guardedSetRightDrawer,
    setEditingSectionId,
  });

  const handleOpenSingleView = useCallback(
    (t: Artboard) => setSingleViewArtboardId(t.id),
    [setSingleViewArtboardId],
  );

  const {
    hydratedArtboardIds,
    pendingCssArtboardIds,
    precompiledCssByArtboardId,
    promoteArtboard,
    thumbnailUrlByArtboardId,
  } = useBoardVirtualizationAndCss({
    activeBoard,
    artboards: displayedArtboards,
    boardFonts,
    camera,
    viewportSize,
    runtimeConfig,
    workspacePlan: auth?.workspace?.plan ?? null,
    renamingArtboardId: renamingTarget?.artboardId,
    tweakArtboardId,
    rightDrawer,
    agentWorkingIds: liveCursors.activeWorkingArtboardIds,
    selectedIds: selectedArtboardIds,
    suspended: workspaceHome.canvasSuspended,
    toolMode,
    previewHtmlByArtboardId: {},
  });

  const handleEndRenameTitle = useCallback(
    (id: string) =>
      setRenamingTarget((prev) =>
        prev?.surface === 'canvas' && prev.artboardId === id ? null : prev,
      ),
    [],
  );
  const handleOpenAudit = useCallback(
    (target: Artboard) => handleInspectArtboard(target, 'audit'),
    [handleInspectArtboard],
  );
  const handoffWorkspace = useHandoffWorkspace({
    activeBoard,
    artboards,
    sections,
    flows,
    notesCount: notes.length,
    openComments: comments,
    auditByArtboardId,
    selectedArtboardIds,
    selectedSectionId,
    pagesControl: boardPages.sidebarProps,
    showToast,
  });
  const designSystemPanel = useDesignSystemPanel({
    board: activeBoard,
    artboards,
    setBoards,
    readOnly: auth?.role === 'viewer',
  });
  const openAgentHubToActivity = useCallback(() => {
    closeOverlayModals();
    if (designSystemPanel.open) {
      designSystemPanel.closePanel();
    }
    setWorkspaceMode('design');
    setAgentHubRequestedTab((prev) => ({ tab: 'activity', nonce: (prev?.nonce ?? 0) + 1 }));
    guardedSetRightDrawer('connect-agent');
  }, [closeOverlayModals, designSystemPanel, guardedSetRightDrawer]);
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
    openDesignSystem: () => designSystemPanel.openPanel('skill'),
    toggleFlowArrows,
    openShortcuts: () => setShowShortcutsModal(true),
  });
  const { selectedFlow, selectedFlowAnchor } = useSelectedFlowAnchor(
    flows,
    selectedFlowId,
    displayedArtboards,
    camera,
    canvasViewportRef,
  );
  const vendorBaseUrl = window.location.origin;
  const liveCam = cameraRef.current;
  const { safeInsets, invZoom, effectiveDrawerWidth, toastCenterX } = computeStudioLayoutMetrics({
    workspaceMode,
    effectiveSidebarCollapsed,
    rightDrawer,
    rightDrawerWidth,
    viewportWidth: viewportSize.width,
    zoom: liveCam.zoom,
  });
  safeInsetsRef.current = safeInsets;
  const startRePickFlow = (flow: Flow) => {
    setSelectedFlowId(null);
    setToolMode('flow');
    setFlowWiringState({
      kind: 'repicking-trigger',
      flowId: flow.id,
      fromArtboardId: flow.fromArtboardId,
    });
  };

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
      <CanvasStage
        canvasViewportRef={canvasViewportRef}
        canvasSurfaceRef={canvasSurfaceRef}
        rubberBandPathRef={rubberBandPathRef}
        rubberBandEndRef={rubberBandEndRef}
        activeBoard={activeBoard}
        boardStage={boardStage.stage}
        effectiveDrawerWidth={effectiveDrawerWidth}
        hasRightDrawer={rightDrawer !== null}
        canvasPaused={workspaceHome.homeOpen}
        dragState={dragState}
        isSpacePressed={isSpacePressed}
        toolMode={toolMode}
        liveCam={liveCam}
        cameraZoom={camera.zoom}
        invZoom={invZoom}
        displayedSections={displayedSections}
        displayedArtboards={displayedArtboards}
        artboards={boardPages.pageArtboards}
        selectedSectionId={selectedSectionId}
        editingSectionId={editingSectionId}
        sectionDraftTitle={sectionDraftTitle}
        selectedArtboardIds={selectedArtboardIds}
        selectedDisplayedArtboards={selectedDisplayedArtboards}
        selectionGroupBox={selectionGroupBox}
        snapGuides={snapGuides}
        hydratedArtboardIds={hydratedArtboardIds}
        pendingCssArtboardIds={pendingCssArtboardIds}
        precompiledCssByArtboardId={precompiledCssByArtboardId}
        thumbnailUrlByArtboardId={thumbnailUrlByArtboardId}
        boardFonts={boardFonts}
        auditByArtboardId={auditByArtboardId}
        vendorBaseUrl={vendorBaseUrl}
        assetBaseUrl={runtimeConfig.assetBaseUrl}
        cloudCsp={runtimeConfig.capabilities.cloudCsp}
        flowWiringState={flowWiringState}
        lockedSet={lockedSet}
        readOnly={auth?.role === 'viewer'}
        presenceUsers={presenceUsers}
        presenceSelfId={auth?.user?.id ?? null}
        compareIds={compareIds}
        mcpHighlightedArtboardId={mcpHighlightedArtboardId}
        liveCursors={liveCursors}
        renamingTarget={renamingTarget}
        openCommentsByArtboard={openCommentsByArtboard}
        pinPositionsByArtboard={pinPositionsByArtboard}
        pendingCommentPick={pendingCommentPick}
        activePinCommentId={effectivePinCommentId}
        highlightedCommentId={highlightedCommentId}
        runtimeErrors={runtimeErrors}
        notes={boardPages.pageNotes}
        selectedNoteId={selectedNoteId}
        editingNoteId={editingNoteId}
        resizingNoteId={resizingNoteId}
        flows={flows}
        selectedFlowId={selectedFlowId}
        flowSelectorStatusById={flowSelectorStatusById}
        showFlowArrows={uiPrefs.showFlowArrows || toolMode === 'flow' || rightDrawer === 'flows'}
        onPointerDown={handleCanvasPointerDown}
        onContextMenu={handleCanvasContextMenu}
        onDropImage={(e) => handleCanvasImageDrop(e, cameraRef.current, createScreenshotArtboard)}
        onSelectSection={(id) => {
          setSelectedSectionId(id);
          setSelectedArtboardIds([]);
        }}
        onStartSectionDrag={handleStartSectionDrag}
        onStartSectionResize={handleStartSectionResize}
        onBeginSectionEdit={(section) => {
          setSectionDraftTitle(section.title);
          setEditingSectionId(section.id);
        }}
        onChangeSectionDraftTitle={setSectionDraftTitle}
        onCommitSectionEdit={(section) => handleCommitSectionEdit(section, sectionDraftTitle)}
        onCancelSectionEdit={() => setEditingSectionId(null)}
        onChangeSectionColor={(sec, color) =>
          void updateSection(sec.id, { color }, 'Color section')
        }
        onDeleteSection={handleDeleteSection}
        onEndRenameTitle={handleEndRenameTitle}
        onPromoteArtboard={promoteArtboard}
        registerIframe={registerIframe}
        onStartArtboardDrag={handleStartArtboardDrag}
        onStartArtboardResize={handleStartResize}
        onRenameArtboardTitle={handleRenameArtboardTitle}
        onOpenArtboardContextMenu={openArtboardContextMenu}
        onOpenSingleView={handleOpenSingleView}
        onOpenAudit={handleOpenAudit}
        onOpenHistory={(artboardId) => setVersionPopoverArtboardId(artboardId)}
        onRevertPrevious={handleRevertPrevious}
        onSelectPin={handleSelectPin}
        onHoverPinStart={pinHover.handlePinHoverStart}
        onHoverPinEnd={pinHover.handlePinHoverEnd}
        onFlowHeaderClick={(target) => void handleFlowHeaderClick(target)}
        onFlowTargetPick={(toId) => void handleFlowTargetPick(toId)}
        onFlowPortPointerDown={handleFlowPortPointerDown}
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
        onCommitNotePatch={commitNotePatch}
        onDuplicateNote={duplicateNote}
        onDeleteNote={deleteNote}
        onStartMoveNote={(note, e) => {
          setSelectedArtboardIds([]);
          startMoveNote(note, e);
        }}
        onStartResizeNote={startResizeNote}
        onSelectFlow={(flowId) => {
          setSelectedFlowId(flowId);
          setContextMenu(null);
        }}
      />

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
          onStartRePick={startRePickFlow}
          onClose={() => setSelectedFlowId(null)}
        />
      )}

      {workspaceMode === 'design' && showCanvasChrome && (
        <CanvasViewportOverlays
          activeBoard={activeBoard}
          readOnly={auth?.role === 'viewer'}
          sidebarCollapsed={effectiveSidebarCollapsed}
          boardStage={boardStage.stage}
          cloudAuthEnabled={Boolean(runtimeConfig.auth?.required)}
          auth={auth}
          onOpenSignIn={() => setActiveFloatingMenu('topbar-signin')}
          onTokenCreated={prefs.handleTokenCreated}
          onRefreshAuth={auth?.refresh}
          onAddScreenManually={boardStage.addScreenManually}
          wsStatus={wsStatus}
          onReconnectWs={reconnectWs}
          boardLoadError={boardLoadError}
          onRetryBoardLoad={retryBoardLoad}
          flowWiringKind={flowWiringState.kind}
          toolMode={toolMode}
          suppressFlowHint={false}
          hintCenterX={toastCenterX}
          rightDrawer={rightDrawer}
          rightDrawerWidth={rightDrawerWidth}
          inlineEditWarning={inlineEditWarning}
          selectionActionScreenPos={selectionActionScreenPos}
          selectedDisplayedArtboards={selectedDisplayedArtboards}
          lockedSet={lockedSet}
          activePinPopoverData={activePinPopoverData}
          pendingPinPopoverData={pendingPinPopoverData}
          moreMenuOpen={activeFloatingMenu === 'screen-actions'}
          onSetMoreMenuOpen={(open) => setActiveFloatingMenu(open ? 'screen-actions' : 'none')}
          onRenameArtboard={(art) => setRenamingTarget({ artboardId: art.id, surface: 'canvas' })}
          onViewCode={(art) => {
            guardedSetTweakArtboardId(art.id);
            guardedSetInspectTab('code');
            guardedSetRightDrawer('artboard-inspect');
          }}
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
          onCompare={openCompare}
          onTidyRow={(items) => void handleTidyRow(items)}
          onGroupSection={handleGroupIntoSection}
          sharedSection={findSharedSectionForSelection(
            selectedArtboardIds,
            boardPages.pageArtboards,
            boardPages.pageSections,
          )}
          onUngroupSection={handleDeleteSection}
          onRequestDelete={requestDeleteArtboards}
          contentHeightsByArtboard={contentHeightsByArtboard}
          onToggleArtboardHeight={handleToggleArtboardHeight}
          onSetComments={setComments}
          onSubmitInlineComment={handleSubmitInlineComment}
          onCancelPendingComment={() => setPendingCommentPick(null)}
          onClosePinPopover={pinHover.clearAllPins}
          onPopoverMouseEnter={pinHover.handlePopoverHoverStart}
          onPopoverMouseLeave={pinHover.handlePinHoverEnd}
          onCopySingleCommentPrompt={handleCopySingleCommentPrompt}
          actorRole={auth?.role ?? null}
          actorUserId={auth?.user?.id ?? null}
          onOpenConnectAgent={() => guardedSetRightDrawer('connect-agent')}
        />
      )}

      {workspaceMode === 'design' && showCanvasChrome && (
        <CanvasDock
          hasActiveBoard={Boolean(activeBoard)}
          sidebarCollapsed={effectiveSidebarCollapsed}
          rightDrawerWidth={rightDrawerWidth}
          viewportWidth={viewportSize.width}
          toolMode={toolMode}
          artboardCount={boardPages.pageArtboards.length}
          canUndo={historyStack.past.length > 0}
          canRedo={historyStack.future.length > 0}
          globalPlayAnimations={globalPlayAnimations}
          showFlowArrows={uiPrefs.showFlowArrows}
          activeFloatingMenu={activeFloatingMenu}
          zoomPercentRef={zoomPercentRef}
          zoomPercent={Math.round(liveCam.zoom * 100)}
          onSetActiveFloatingMenu={setActiveFloatingMenu}
          onSelectToolMode={(mode) => {
            syncCommentToolCursor(mode === 'comment');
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
          onFitArtboards={() => fitArtboards(boardPages.pageArtboards, true)}
          onResetZoom={() =>
            commitCamera({ panX: effectiveSidebarCollapsed ? 32 : 272, panY: 76, zoom: 1 })
          }
          onOpenShortcuts={() => setShowShortcutsModal(true)}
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
          pagesControl={boardPages.sidebarProps}
          resolveHandoffData={handoffWorkspace.resolveHandoffData}
          showToast={showToast}
          auth={auth}
          runtimeConfig={runtimeConfig}
          onOpenPreferences={prefs.openPreferences}
          onOpenAgentTokens={prefs.openAccessTokens}
          onOpenHelpFeedback={() => helpFeedback.openModal()}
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
          artboards={boardPages.pageArtboards}
          sections={boardPages.pageSections}
          notes={boardPages.pageNotes}
          pagesControl={boardPages.sidebarProps}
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
            void createNoteAt(c.x, c.y);
          }}
          onDrawSection={() => setToolMode('section')}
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
          onOpenDesignSystem={() => designSystemPanel.openPanel('skill')}
          designSystemOpen={designSystemPanel.open}
          onOpenHistory={() => handleOpenHistoryDrawer()}
          onOpenPreferences={prefs.openPreferences}
          onOpenAgentTokens={prefs.openAccessTokens}
          onOpenHelpFeedback={() => helpFeedback.openModal()}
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
        flowStartsControl={flowStartsControl}
        pagesControl={boardPages.sidebarProps}
        auditByArtboardId={auditByArtboardId}
        tweakArtboardId={tweakArtboardId}
        pendingCommentPick={pendingCommentPick}
        comments={comments}
        commentsRef={commentsRef}
        artboardTitles={artboardTitles}
        activeCommentId={pinHover.pinnedCommentId ?? highlightedCommentId}
        vendorBaseUrl={vendorBaseUrl}
        auth={auth}
        createdBearerToken={prefs.createdBearerToken}
        onOpenAccessTokens={prefs.openAccessTokens}
        onOpenSignIn={() => setActiveFloatingMenu('topbar-signin')}
        markLocalMutation={markLocalMutation}
        recordHistory={recordHistory}
        loadComments={loadComments}
        onSelectTweakArtboard={guardedSetTweakArtboardId}
        onPreviewTweaks={handlePreviewTweaks}
        inspectGuardProps={inspectGuardProps}
        onShowToast={(msg) => showToast(msg)}
        onSelectComment={navigateToComment}
        onCopyCommentPrompt={handleCopySingleCommentPrompt}
        onTogglePrototypeStart={handleTogglePrototypeStart}
        onCreateFlow={handleCreateFlowFromDrawer}
        onUpdateFlow={handleUpdateFlow}
        onDeleteFlow={handleDeleteFlow}
        onJumpToFlow={handleJumpToFlow}
        onStartRePickFlow={startRePickFlow}
        onShowArtboard={(artId) => {
          const target = artboards.find((a) => a.id === artId);
          if (!target) return;
          setSelectedArtboardIds([target.id]);
          fitArtboards([target], true);
        }}
        onVerifiedActivity={setAgentActivity}
        agentHubRequestedTab={agentHubRequestedTab}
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
          pagesControl={boardPages.sidebarProps}
          flowStartsControl={flowStartsControl}
          selectedArtboardIds={selectedArtboardIds}
          loadedBoardId={loadedBoardId}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          assetBaseUrl={runtimeConfig.assetBaseUrl}
          cloudCsp={runtimeConfig.capabilities.cloudCsp}
          sidebarOpen={uiPrefs.prototypeSidebarOpen}
          reduceMotion={uiPrefs.reduceMotion}
          readOnly={auth?.role === 'viewer'}
          onToggleSidebar={togglePrototypeSidebar}
          onTogglePrototypeStart={handleTogglePrototypeStart}
          onWireFlows={handleWireFlowsFromPrototype}
          onExit={() => setWorkspaceMode('design')}
        />
      )}
      <AppOverlays
        workspaceMode={workspaceMode}
        toolMode={toolMode}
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
        exportArtboardPng={exportArtboardPng}
        setContextMenu={setContextMenu}
        setConfirmDelete={setConfirmDelete}
        loadBoards={loadBoards}
        executeDeleteArtboards={executeDeleteArtboards}
        onExecuteDeletePage={boardPages.executeDeletePage}
        setShowCommandPalette={setShowCommandPalette}
        setShowShortcutsModal={setShowShortcutsModal}
        setDecidedPromotePreview={setDecidedPromotePreview}
        versionPopoverArtboardId={versionPopoverArtboardId}
        setVersionPopoverArtboardId={setVersionPopoverArtboardId}
        markLocalMutation={markLocalMutation}
        toastMessage={toastMessage}
        setToastMessage={setToastMessage}
        performUndoIfTop={performUndoIfTop}
        closeOverlayModals={closeOverlayModals}
        setWorkspaceMode={setWorkspaceMode}
        setSelectedArtboardIds={setSelectedArtboardIds}
        fitArtboards={fitArtboards}
        prefs={prefs}
        helpFeedback={helpFeedback}
        onSelectTheme={setThemePreference}
        auth={auth}
        agentActivity={agentActivity}
        rightDrawer={rightDrawer}
        rightDrawerWidth={rightDrawerWidth}
        onOpenAgentHub={openAgentHubToActivity}
        designSystemPanel={designSystemPanel}
        workspaceHome={workspaceHome}
        boards={boards}
        boardsLoaded={boardsLoaded}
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
