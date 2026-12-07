import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auditArtboardStatic } from '../shared/artboard-audit.js';
import { extractRootCssVariables } from '../shared/css-tokens.js';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardVersion,
  Board,
  BoardBrief,
  BoardFont,
  BoardReference,
  BriefFidelity,
  BriefIntent,
  Comment,
  CommentTag,
  PromotedSystemPreview,
} from '../shared/types.js';
import { ArtboardFrame } from './components/ArtboardFrame.js';
import { CanvasDock } from './components/CanvasDock.js';
import { CanvasDragOverlays } from './components/CanvasDragOverlays.js';
import { CanvasModals } from './components/CanvasModals.js';
import { type ArtboardInspectTab, CanvasRightDrawers } from './components/CanvasRightDrawers.js';
import { CanvasSectionsLayer } from './components/CanvasSectionsLayer.js';
import { CanvasTextNotesLayer } from './components/CanvasTextNotesLayer.js';
import { CanvasTopBar } from './components/CanvasTopBar.js';
import { CanvasViewportOverlays } from './components/CanvasViewportOverlays.js';
import type { CommandPaletteAction } from './components/CommandPalette.js';
import type { PendingCommentPick } from './components/CommentsPanel.js';
import type { ContextMenuEntry } from './components/ContextMenu.js';
import type { DesignSystemTab } from './components/DesignSystemPanel.js';
import { Sidebar } from './components/Sidebar.js';
import { useBoardActions } from './hooks/useBoardActions.js';
import { useBoardSync } from './hooks/useBoardSync.js';
import { clampZoom, useCamera } from './hooks/useCamera.js';
import {
  computeSelectionGroupBox,
  projectDisplayedArtboards,
  projectDisplayedSections,
  projectDisplayedTextNotes,
  useCanvasDrag,
} from './hooks/useCanvasDrag.js';
import { useCanvasShortcuts } from './hooks/useCanvasShortcuts.js';
import { useContextMenus } from './hooks/useContextMenus.js';
import { useIframeBridge } from './hooks/useIframeBridge.js';
import * as api from './lib/api.js';
import { type BoardMeta, loadBoardMeta, saveBoardMeta } from './lib/board-meta.js';
import { buildCommandPaletteActions, type RightDrawerKind } from './lib/canvas-menus.js';
import {
  type ArtboardSnapshot,
  EMPTY_HISTORY,
  type HistoryCommand,
  type HistoryStack,
  pushHistory,
} from './lib/history.js';
import type { ResolvedPinPosition, ToolMode } from './lib/iframe-bridge.js';
import { applyThemeToDocument, loadUiPrefs, saveUiPrefs, type UiPrefs } from './lib/ui-prefs.js';

const VIRTUALIZATION_THRESHOLD = 12;
const VIRTUALIZATION_OVERSCAN_PX = 200;
const EMPTY_COMMENTS: Comment[] = [];
const EMPTY_PIN_POSITIONS: ResolvedPinPosition[] = [];
const INITIAL_AGENT_ACTIVITY: AgentActivitySnapshot = {
  status: 'idle',
  activeCount: 0,
  agentName: null,
  toolName: null,
  boardId: null,
  artboardId: null,
  lastActiveAt: null,
  lastError: null,
};

export function App() {
  const [boards, setBoards] = useState<Board[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [artboards, setArtboards] = useState<Artboard[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [briefs, setBriefs] = useState<BoardBrief[]>([]);
  const [agentActivity, setAgentActivity] = useState<AgentActivitySnapshot>(INITIAL_AGENT_ACTIVITY);
  const [uiPrefs, setUiPrefs] = useState<UiPrefs>(() => loadUiPrefs());
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 800 });
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;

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
    fitArtboards,
    applyZoomAtClientPoint,
    scheduleWheelFlush,
  } = useCamera(viewportSizeRef);

  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [rightDrawer, setRightDrawer] = useState<RightDrawerKind>(null);
  const [designSystemTab, setDesignSystemTab] = useState<DesignSystemTab>('sources');
  const [inspectTab, setInspectTab] = useState<ArtboardInspectTab>('tweaks');
  const [tweakArtboardId, setTweakArtboardId] = useState<string | null>(null);
  const [pendingCommentPick, setPendingCommentPick] = useState<PendingCommentPick | null>(null);
  const [pinPositionsByArtboard, setPinPositionsByArtboard] = useState<
    Record<string, ResolvedPinPosition[]>
  >({});
  const [activePinCommentId, setActivePinCommentId] = useState<string | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const [inlineEditWarning, setInlineEditWarning] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    actionLabel?: string;
    artboardId?: string;
    artboard?: Artboard;
  } | null>(null);
  const [mcpHighlightedArtboardId, setMcpHighlightedArtboardId] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const [globalPlayAnimations, setGlobalPlayAnimations] = useState(false);
  const [playingAnimationIds, setPlayingAnimationIds] = useState<string[]>([]);

  const [historyArtboardId, setHistoryArtboardId] = useState<string | null>(null);
  const [historyVersions, setHistoryVersions] = useState<ArtboardVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [selectedArtboardIds, setSelectedArtboardIds] = useState<string[]>([]);
  const [singleViewArtboardId, setSingleViewArtboardId] = useState<string | null>(null);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [runtimeErrors, setRuntimeErrors] = useState<Record<string, string>>({});
  const [boardReferences, setBoardReferences] = useState<BoardReference[]>([]);
  const [boardFonts, setBoardFonts] = useState<BoardFont[]>([]);
  const [dismissedOnboardingIds, setDismissedOnboardingIds] = useState<Record<string, boolean>>({});
  const [latchedWizardIds, setLatchedWizardIds] = useState<Record<string, boolean>>({});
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
  const [selectedTextNoteId, setSelectedTextNoteId] = useState<string | null>(null);
  const [editingTextNoteId, setEditingTextNoteId] = useState<string | null>(null);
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
  selectedArtboardIdsRef.current = selectedArtboardIds;
  boardMetaRef.current = boardMeta;
  historyRef.current = historyStack;
  clipboardRef.current = clipboardSnapshots;
  isSpacePressedRef.current = isSpacePressed;
  pinPositionsRef.current = pinPositionsByArtboard;
  globalPlayAnimationsRef.current = globalPlayAnimations;
  playingAnimationIdsRef.current = playingAnimationIds;

  useEffect(() => {
    applyThemeToDocument(uiPrefs.theme);
    saveUiPrefs(uiPrefs);
  }, [uiPrefs]);

  const toggleTheme = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }));
  }, []);

  const toggleSidebar = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }));
  }, []);

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? null,
    [boards, activeBoardId],
  );
  activeBoardRef.current = activeBoard;

  // Latch the 3-step Guided New-Board Wizard open through Step 3 until completed or dismissed.
  useEffect(() => {
    if (!activeBoard) {
      return;
    }
    if (dismissedOnboardingIds[activeBoard.id]) {
      return;
    }
    if (
      artboards.length === 0 &&
      activeBoard.designMd.trim().length === 0 &&
      activeBoard.tokensCss.trim().length === 0
    ) {
      setLatchedWizardIds((prev) =>
        prev[activeBoard.id] ? prev : { ...prev, [activeBoard.id]: true },
      );
    }
  }, [activeBoard, artboards.length, dismissedOnboardingIds]);

  const lockedSet = useMemo(() => new Set(boardMeta.lockedIds), [boardMeta.lockedIds]);

  const showToast = useCallback(
    (
      text: string,
      opts?: {
        actionLabel?: string;
        artboardId?: string;
        artboard?: Artboard;
        durationMs?: number;
      },
    ) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToastMessage({
        text,
        actionLabel: opts?.actionLabel,
        artboardId: opts?.artboardId,
        artboard: opts?.artboard,
      });
      toastTimerRef.current = window.setTimeout(() => {
        setToastMessage(null);
        toastTimerRef.current = null;
      }, opts?.durationMs ?? 4500);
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

  const recordHistory = useCallback((cmd: HistoryCommand) => {
    setHistoryStack((prev) => pushHistory(prev, cmd));
  }, []);

  const cancelDragRef = useRef<() => void>(() => {});

  const { loadBoards, loadArtboards, loadComments, loadVersions } = useBoardSync({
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
    setBriefs,
    setAgentActivity,
    setBoardReferences,
    setBoardFonts,
    setHistoryLoading,
    setHistoryVersions,
    setHistoryArtboardId,
    setRightDrawer,
    setCompareIds,
    setSelectedArtboardIds,
    setSingleViewArtboardId,
    setTweakArtboardId,
    setRuntimeErrors,
    setMcpHighlightedArtboardId,
    onBoardChanged: (boardId) => {
      setBoardMeta(
        boardId ? loadBoardMeta(boardId) : { lockedIds: [], sections: [], textNotes: [] },
      );
      setHistoryArtboardId(null);
      setRightDrawer(null);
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
    },
  });

  const { isArtboardAnimating, registerIframe } = useIframeBridge({
    iframeRefs,
    pendingPngRequestsRef,
    zoomRef,
    toolModeRef,
    commentsRef,
    artboardsRef,
    activeBoardIdRef,
    globalPlayAnimationsRef,
    playingAnimationIdsRef,
    toolMode,
    comments,
    artboards,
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

  const openHistoryDrawer = useCallback(() => setRightDrawer('history'), []);

  const {
    exportArtboardPng,
    toggleLockArtboards,
    duplicateSnapshots,
    executeDeleteArtboards,
    requestDeleteArtboards,
    createPresetArtboard,
    createScreenshotArtboard,
    addTextNoteAt,
    performUndo,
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
    handlePreviewTokens,
    handleRevertVersion,
    handleRevertPrevious,
  } = useBoardActions({
    boards,
    iframeRefs,
    pendingPngRequestsRef,
    activeBoardIdRef,
    artboardsRef,
    commentsRef,
    boardMetaRef,
    historyRef,
    pendingLocalCreateCountRef,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    loadBoards,
    loadArtboards,
    loadVersions,
    historyArtboardId,
    fitArtboards,
    showToast,
    setBoards,
    setArtboards,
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: cameraRef and canvasViewportRef are stable React refs returned by useCamera
  const navigateToComment = useCallback(
    (comment: Comment) => {
      const art = artboardsRef.current.find((a) => a.id === comment.artboardId);
      if (!art) {
        return;
      }
      setActivePinCommentId(comment.id);
      setHighlightedCommentId(comment.id);
      setSelectedArtboardIds([art.id]);

      const resolvedList = pinPositionsRef.current[art.id] ?? [];
      const resolved = resolvedList.find((p) => p.id === comment.id);
      const localX = resolved ? resolved.left : (comment.xPct / 100) * art.width;
      const localY = resolved ? resolved.top : (comment.yPct / 100) * art.height;

      const worldX = art.x + localX;
      const worldY = art.y + localY;
      const vw = canvasViewportRef.current?.clientWidth || viewportSizeRef.current.width || 1280;
      const vh = canvasViewportRef.current?.clientHeight || viewportSizeRef.current.height || 800;
      const targetZoom = clampZoom(Math.max(cameraRef.current.zoom, 0.85));

      animateCameraTo(
        {
          panX: vw / 2 - worldX * targetZoom,
          panY: vh / 2 - worldY * targetZoom,
          zoom: targetZoom,
        },
        260,
      );
    },
    [animateCameraTo],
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
        confirmDelete ||
        showCompareModal ||
        singleViewArtboardId ||
        decidedPromotePreview,
    ),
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
    onClearContextMenu: () => setContextMenu(null),
    setActivePinCommentId,
    setHighlightedCommentId,
    setSelectedArtboardIds,
  });

  const {
    dragState,
    snapGuides,
    cancelDrag,
    beginDrag,
    handleCanvasPointerDown,
    handleStartArtboardDrag,
    handleStartResize,
    handleStartSectionDrag,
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
  const displayedTextNotes = useMemo(
    () => projectDisplayedTextNotes(boardMeta.textNotes, dragState),
    [boardMeta.textNotes, dragState],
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable React ref returned by useCamera
  const pendingPinPopoverData = useMemo(() => {
    if (!pendingCommentPick) {
      return null;
    }
    const art = displayedArtboards.find((a) => a.id === pendingCommentPick.artboardId);
    if (!art) {
      return null;
    }
    const rect = canvasViewportRef.current?.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    const anchorX =
      typeof pendingCommentPick.wPct === 'number'
        ? ((pendingCommentPick.xPct + pendingCommentPick.wPct) / 100) * art.width
        : (pendingCommentPick.xPct / 100) * art.width;
    const anchorY = (pendingCommentPick.yPct / 100) * art.height;
    return {
      pendingPick: pendingCommentPick,
      artboardTitle: art.title,
      screenX: rect.left + camera.panX + (art.x + anchorX) * camera.zoom,
      screenY: rect.top + camera.panY + (art.y + anchorY) * camera.zoom,
    };
  }, [camera, displayedArtboards, pendingCommentPick]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable React ref returned by useCamera
  const activePinPopoverData = useMemo(() => {
    if (!activePinCommentId) {
      return null;
    }
    const comment = comments.find((c) => c.id === activePinCommentId);
    if (!comment) {
      return null;
    }
    const art = displayedArtboards.find((a) => a.id === comment.artboardId);
    if (!art) {
      return null;
    }
    const rect = canvasViewportRef.current?.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    const resolved = (pinPositionsByArtboard[art.id] ?? []).find((p) => p.id === comment.id);
    const localX = resolved ? resolved.left : (comment.xPct / 100) * art.width;
    const localY = resolved ? resolved.top : (comment.yPct / 100) * art.height;
    return {
      comment,
      artboardTitle: art.title,
      screenX: rect.left + camera.panX + (art.x + localX) * camera.zoom,
      screenY: rect.top + camera.panY + (art.y + localY) * camera.zoom,
    };
  }, [activePinCommentId, camera, comments, displayedArtboards, pinPositionsByArtboard]);

  const openCommentsByArtboard = useMemo(() => {
    const map: Record<string, Comment[]> = {};
    for (const c of comments) {
      if (c.status === 'open') {
        const list = map[c.artboardId];
        if (list) {
          list.push(c);
        } else {
          map[c.artboardId] = [c];
        }
      }
    }
    return map;
  }, [comments]);

  const handleOpenSingleView = useCallback((target: Artboard) => {
    setSingleViewArtboardId(target.id);
  }, []);

  const handleSelectPin = useCallback((comment: Comment) => {
    setActivePinCommentId(comment.id);
    setHighlightedCommentId(comment.id);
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

  const comparePair = useMemo(() => {
    if (compareIds.length !== 2) {
      return null;
    }
    const left = artboards.find((a) => a.id === compareIds[0]);
    const right = artboards.find((a) => a.id === compareIds[1]);
    return left && right ? { left, right } : null;
  }, [compareIds, artboards]);

  const artboardTitles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of artboards) {
      map[a.id] = a.title;
    }
    return map;
  }, [artboards]);

  const openCommentCount = useMemo(
    () => comments.filter((c) => c.status === 'open').length,
    [comments],
  );
  const pendingBriefCount = useMemo(
    () => briefs.filter((b) => b.status === 'pending').length,
    [briefs],
  );
  const designTokenCount = useMemo(
    () => (activeBoard ? extractRootCssVariables(activeBoard.tokensCss, 'board-tokens').length : 0),
    [activeBoard],
  );
  const auditByArtboardId = useMemo(() => {
    if (!activeBoard) {
      return {};
    }
    const map: Record<string, ReturnType<typeof auditArtboardStatic>> = {};
    for (const art of artboards) {
      map[art.id] = auditArtboardStatic(art, activeBoard.tokensCss);
    }
    return map;
  }, [activeBoard, artboards]);

  const handleInspectArtboard = useCallback(
    (artboard: Artboard, tab: ArtboardInspectTab = 'tweaks') => {
      setSelectedArtboardIds([artboard.id]);
      setTweakArtboardId(artboard.id);
      setHistoryArtboardId(artboard.id);
      void loadVersions(artboard.id);
      setInspectTab(tab);
      setRightDrawer('artboard-inspect');
    },
    [loadVersions],
  );

  const handleCreateBrief = useCallback(
    async (input: {
      intent: BriefIntent;
      fidelity: BriefFidelity;
      prompt: string;
      targetArtboardIds: string[];
    }) => {
      if (!activeBoardIdRef.current) {
        return;
      }
      const created = await api.createBoardBrief(activeBoardIdRef.current, input);
      setBriefs((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
    },
    [],
  );

  const handleUpdateBriefStatus = useCallback(
    async (briefId: string, status: 'pending' | 'done') => {
      const updated = await api.updateBoardBrief(briefId, { status });
      setBriefs((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    },
    [],
  );

  const handleDeleteBrief = useCallback(async (briefId: string) => {
    await api.deleteBoardBrief(briefId);
    setBriefs((prev) => prev.filter((b) => b.id !== briefId));
  }, []);

  const handleSubmitInlineComment = useCallback(
    async (input: { body: string; tag: CommentTag | null }) => {
      if (!pendingCommentPick) {
        return;
      }
      const created = await api.createComment(pendingCommentPick.artboardId, {
        selector: pendingCommentPick.selector,
        elementSnippet: pendingCommentPick.elementSnippet,
        xPct: pendingCommentPick.xPct,
        yPct: pendingCommentPick.yPct,
        tag: input.tag,
        wPct: pendingCommentPick.wPct ?? null,
        hPct: pendingCommentPick.hPct ?? null,
        body: input.body,
      });
      setComments((prev) => [...prev, created]);
      setPendingCommentPick(null);
      setActivePinCommentId(created.id);
      setHighlightedCommentId(created.id);
    },
    [pendingCommentPick],
  );

  const commandPaletteActions = useMemo<CommandPaletteAction[]>(
    () =>
      buildCommandPaletteActions({
        artboards,
        boards,
        onSelectAndFitArtboard: (a) => {
          setSelectedArtboardIds([a.id]);
          fitArtboards([a], true);
        },
        onSelectBoard: setActiveBoardId,
        onFitAll: () => fitArtboards(artboards, true),
        onResetZoom: () => animateCameraTo({ panX: 32, panY: 32, zoom: 1 }, 200),
        onCreatePreset: (preset) => void createPresetArtboard(preset),
        onOpenDrawer: setRightDrawer,
        onOpenShortcuts: () => setShowShortcutsModal(true),
      }),
    [animateCameraTo, artboards, boards, createPresetArtboard, fitArtboards],
  );

  const vendorBaseUrl = window.location.origin;
  const dockShifted = rightDrawer !== null;
  const liveCam = cameraRef.current;
  const invZoom = 1 / Math.max(liveCam.zoom, 0.1);
  const showWizard = Boolean(
    activeBoard &&
      artboards.length === 0 &&
      !dismissedOnboardingIds[activeBoard.id] &&
      (latchedWizardIds[activeBoard.id] ||
        (activeBoard.designMd.trim().length === 0 && activeBoard.tokensCss.trim().length === 0)),
  );

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden relative"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      {/* Progressive edge-fog curtains (pointer-events: none, under chrome) */}
      <div
        className="oc-fog-top pointer-events-none absolute top-0 left-0 right-0 h-20 z-10"
        aria-hidden="true"
      />
      <div
        className="oc-fog-bottom pointer-events-none absolute bottom-0 left-0 right-0 h-24 z-10"
        aria-hidden="true"
      />
      <div
        className={`oc-fog-left pointer-events-none absolute top-0 bottom-0 left-0 z-10 transition-all duration-200 ${
          uiPrefs.sidebarCollapsed ? 'w-14' : 'w-[300px]'
        }`}
        aria-hidden="true"
      />
      {rightDrawer !== null && (
        <div
          className="oc-fog-right pointer-events-none absolute top-0 bottom-0 right-0 w-[360px] z-10"
          aria-hidden="true"
        />
      )}

      <CanvasTopBar
        boards={boards}
        activeBoard={activeBoard}
        artboardCount={artboards.length}
        theme={uiPrefs.theme}
        sidebarCollapsed={uiPrefs.sidebarCollapsed}
        canUndo={historyStack.past.length > 0}
        canRedo={historyStack.future.length > 0}
        rightDrawer={rightDrawer}
        copiedPrompt={copiedPrompt}
        agentActivity={agentActivity}
        onToggleSidebar={toggleSidebar}
        onToggleTheme={toggleTheme}
        onSelectBoard={setActiveBoardId}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        onDeleteBoard={handleRequestDeleteBoard}
        onUndo={() => void performUndo()}
        onRedo={() => void performRedo()}
        onOpenCommandPalette={() => setShowCommandPalette(true)}
        onToggleConnectAgent={() =>
          setRightDrawer((curr) => (curr === 'connect-agent' ? null : 'connect-agent'))
        }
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

      <div className="flex-1 flex min-h-0 relative">
        <Sidebar
          collapsed={uiPrefs.sidebarCollapsed}
          activeBoard={activeBoard}
          artboards={artboards}
          sections={boardMeta.sections}
          selectedArtboardIds={selectedArtboardIds}
          lockedIds={boardMeta.lockedIds}
          openCommentCount={openCommentCount}
          pendingBriefCount={pendingBriefCount}
          designTokenCount={designTokenCount}
          rightDrawer={rightDrawer}
          agentActivity={agentActivity}
          onFocusArtboard={(art) => {
            setSelectedArtboardIds([art.id]);
            fitArtboards([art], true);
          }}
          onCreatePresetArtboard={(preset) => void createPresetArtboard(preset)}
          onToggleRightDrawer={(kind) => {
            setRightDrawer((curr) => (curr === kind ? null : kind));
            if (kind === 'design-system') {
              setDesignSystemTab('sources');
            }
          }}
        />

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
          className={`flex-1 relative overflow-hidden canvas-grid-bg select-none ${
            dragState?.type === 'pan'
              ? 'cursor-grabbing'
              : isSpacePressed || toolMode === 'hand'
                ? 'cursor-grab'
                : toolMode === 'artboard' || toolMode === 'section' || toolMode === 'edit'
                  ? 'cursor-crosshair'
                  : ''
          }`}
        >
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
                zoom={liveCam.zoom}
                invZoom={invZoom}
                editingSectionId={editingSectionId}
                sectionDraftTitle={sectionDraftTitle}
                onStartDrag={handleStartSectionDrag}
                onBeginEdit={(section) => {
                  setSectionDraftTitle(section.title);
                  setEditingSectionId(section.id);
                }}
                onChangeDraftTitle={setSectionDraftTitle}
                onCommitEdit={(section) => {
                  const nextTitle = sectionDraftTitle.trim();
                  setEditingSectionId(null);
                  if (nextTitle && nextTitle !== section.title) {
                    const before = boardMetaRef.current.sections;
                    const after = before.map((s) =>
                      s.id === section.id ? { ...s, title: nextTitle } : s,
                    );
                    recordHistory({
                      type: 'sections',
                      label: 'Rename section',
                      before,
                      after,
                    });
                    updateBoardMeta((prev) => ({ ...prev, sections: after }));
                  }
                }}
                onCancelEdit={() => setEditingSectionId(null)}
                onDeleteSection={(section) => {
                  const before = boardMetaRef.current.sections;
                  const after = before.filter((s) => s.id !== section.id);
                  recordHistory({
                    type: 'sections',
                    label: `Remove section "${section.title}"`,
                    before,
                    after,
                  });
                  updateBoardMeta((prev) => ({ ...prev, sections: after }));
                }}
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
                    auditReport={auditArtboardStatic(artboard, activeBoard.tokensCss)}
                    vendorBaseUrl={vendorBaseUrl}
                    zoom={camera.zoom}
                    toolMode={toolMode}
                    isVirtualized={shouldVirtualize && !isVisible}
                    isInteracting={dragState !== null}
                    isSelected={selectedArtboardIds.includes(artboard.id)}
                    isSingleSelected={
                      selectedArtboardIds.length === 1 && selectedArtboardIds[0] === artboard.id
                    }
                    isLocked={lockedSet.has(artboard.id)}
                    isDecided={activeBoard.decidedArtboardId === artboard.id}
                    isSelectedForCompare={compareIds.includes(artboard.id)}
                    isMcpHighlighted={mcpHighlightedArtboardId === artboard.id}
                    isAgentWorking={
                      agentActivity.status === 'running' && agentActivity.artboardId === artboard.id
                    }
                    openComments={openCommentsByArtboard[artboard.id] ?? EMPTY_COMMENTS}
                    pinPositions={pinPositionsByArtboard[artboard.id] ?? EMPTY_PIN_POSITIONS}
                    pendingCommentPick={pendingCommentPick}
                    activePinCommentId={activePinCommentId}
                    highlightedCommentId={highlightedCommentId}
                    runtimeError={runtimeErrors[artboard.id]}
                    registerIframe={registerIframe}
                    onStartDrag={handleStartArtboardDrag}
                    onStartResize={handleStartResize}
                    onRenameTitle={handleRenameArtboardTitle}
                    onContextMenu={openArtboardContextMenu}
                    onOpenSingleView={handleOpenSingleView}
                    onOpenAudit={(target) => handleInspectArtboard(target, 'audit')}
                    onRevertPrevious={handleRevertPrevious}
                    onSelectPin={handleSelectPin}
                  />
                );
              })}

              <CanvasTextNotesLayer
                notes={displayedTextNotes}
                invZoom={invZoom}
                selectedTextNoteId={selectedTextNoteId}
                editingTextNoteId={editingTextNoteId}
                onPointerDownNote={(note, e) => {
                  e.stopPropagation();
                  setSelectedArtboardIds([]);
                  setSelectedTextNoteId(note.id);
                  if (editingTextNoteId === note.id || e.button !== 0) {
                    return;
                  }
                  beginDrag(
                    {
                      type: 'drag-text-note',
                      noteId: note.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: note.x,
                      origY: note.y,
                      dx: 0,
                      dy: 0,
                    },
                    e.currentTarget,
                    e.pointerId,
                  );
                }}
                onBeginEditNote={(noteId) => {
                  setSelectedTextNoteId(noteId);
                  setEditingTextNoteId(noteId);
                }}
                onCancelEditNote={() => setEditingTextNoteId(null)}
                onCommitTextChange={(note, nextText) => {
                  setEditingTextNoteId(null);
                  const trimmed = nextText.trim();
                  const prevNotes = boardMetaRef.current.textNotes;
                  if (!trimmed) {
                    const after = prevNotes.filter((n) => n.id !== note.id);
                    recordHistory({
                      type: 'text-notes',
                      label: 'Delete text note',
                      before: prevNotes,
                      after,
                    });
                    updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                    setSelectedTextNoteId(null);
                    return;
                  }
                  if (trimmed === note.text) {
                    return;
                  }
                  const after = prevNotes.map((n) =>
                    n.id === note.id ? { ...n, text: nextText } : n,
                  );
                  recordHistory({
                    type: 'text-notes',
                    label: 'Edit text note',
                    before: prevNotes,
                    after,
                  });
                  updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                }}
                onChangeFontSize={(note, sz) => {
                  const before = boardMetaRef.current.textNotes;
                  const after = before.map((n) => (n.id === note.id ? { ...n, fontSize: sz } : n));
                  recordHistory({
                    type: 'text-notes',
                    label: 'Resize text note',
                    before,
                    after,
                  });
                  updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                }}
                onChangeColor={(note, col) => {
                  const before = boardMetaRef.current.textNotes;
                  const after = before.map((n) => (n.id === note.id ? { ...n, color: col } : n));
                  recordHistory({
                    type: 'text-notes',
                    label: 'Color text note',
                    before,
                    after,
                  });
                  updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                }}
                onDeleteNote={(noteId) => {
                  const before = boardMetaRef.current.textNotes;
                  const after = before.filter((n) => n.id !== noteId);
                  recordHistory({
                    type: 'text-notes',
                    label: 'Delete text note',
                    before,
                    after,
                  });
                  updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                  setSelectedTextNoteId(null);
                }}
              />

              <CanvasDragOverlays
                selectedCount={selectedDisplayedArtboards.length}
                selectionGroupBox={selectionGroupBox}
                snapGuides={snapGuides}
                dragState={dragState}
                artboards={artboards}
                invZoom={invZoom}
              />
            </div>
          )}

          <CanvasViewportOverlays
            activeBoard={activeBoard}
            artboardsRef={artboardsRef}
            rightDrawer={rightDrawer}
            inlineEditWarning={inlineEditWarning}
            toastMessage={toastMessage}
            selectionActionScreenPos={selectionActionScreenPos}
            selectedDisplayedArtboards={selectedDisplayedArtboards}
            lockedSet={lockedSet}
            activePinPopoverData={activePinPopoverData}
            pendingPinPopoverData={pendingPinPopoverData}
            showWizard={showWizard}
            onDismissInlineEditWarning={() => setInlineEditWarning(null)}
            onDismissToast={() => setToastMessage(null)}
            onSelectAndFitArtboard={(target) => {
              setSelectedArtboardIds([target.id]);
              fitArtboards([target], true);
            }}
            onInspectArtboard={(target) => handleInspectArtboard(target, 'tweaks')}
            onOpenSingleView={setSingleViewArtboardId}
            onSetBoards={setBoards}
            onSetDecidedPromotePreview={setDecidedPromotePreview}
            onDuplicateSnapshots={(snaps) => void duplicateSnapshots(snaps)}
            onToggleLock={toggleLockArtboards}
            onExportPng={(art) => void exportArtboardPng(art, false)}
            onCopyScopedPrompt={(ids) => void handleCopyFeedbackPrompt(ids)}
            onCompare={(leftId, rightId) => {
              setCompareIds([leftId, rightId]);
              setShowCompareModal(true);
            }}
            onTidyRow={(items) => void handleTidyRow(items)}
            onGroupSection={handleGroupIntoSection}
            onRequestDelete={requestDeleteArtboards}
            onSetComments={setComments}
            onSubmitInlineComment={handleSubmitInlineComment}
            onCancelPendingComment={() => setPendingCommentPick(null)}
            onClosePinPopover={() => setActivePinCommentId(null)}
            onCopySingleCommentPrompt={handleCopySingleCommentPrompt}
            onDismissOnboarding={(boardId) => {
              setDismissedOnboardingIds((prev) => ({ ...prev, [boardId]: true }));
              setLatchedWizardIds((prev) => ({ ...prev, [boardId]: false }));
            }}
            onOpenDesignSystem={(tab = 'sources') => {
              setDesignSystemTab(tab);
              setRightDrawer('design-system');
            }}
            onOpenConnectAgent={() => setRightDrawer('connect-agent')}
            onApplyPreset={async (presetId) => {
              if (!activeBoard) {
                return;
              }
              const updated = await api.applyDesignPreset(activeBoard.id, presetId, 'replace');
              setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
            }}
            onQueueBrief={handleCreateBrief}
          />

          {activeBoard && (
            <CanvasDock
              dockShifted={dockShifted}
              toolMode={toolMode}
              artboardCount={artboards.length}
              globalPlayAnimations={globalPlayAnimations}
              zoomPercentRef={zoomPercentRef}
              zoomPercent={Math.round(liveCam.zoom * 100)}
              onSelectToolMode={(mode) => {
                setToolMode(mode);
                setInlineEditWarning(null);
              }}
              onToggleGlobalAnimations={() => setGlobalPlayAnimations((v) => !v)}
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
              onResetZoom={() => commitCamera({ panX: 32, panY: 32, zoom: 1 })}
            />
          )}
        </main>

        <CanvasRightDrawers
          rightDrawer={rightDrawer}
          designSystemTab={designSystemTab}
          inspectTab={inspectTab}
          onChangeInspectTab={setInspectTab}
          activeBoard={activeBoard}
          artboards={artboards}
          selectedArtboardIds={selectedArtboardIds}
          artboardsRef={artboardsRef}
          activeBoardIdRef={activeBoardIdRef}
          boardReferences={boardReferences}
          boardFonts={boardFonts}
          briefs={briefs}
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
          onSelectTweakArtboard={setTweakArtboardId}
          onPreviewTokens={handlePreviewTokens}
          onRevertVersion={handleRevertVersion}
          onSelectComment={navigateToComment}
          onCopyCommentPrompt={handleCopySingleCommentPrompt}
          onCreateBrief={handleCreateBrief}
          onUpdateBriefStatus={handleUpdateBriefStatus}
          onDeleteBrief={handleDeleteBrief}
          setBoards={setBoards}
          setArtboards={setArtboards}
          setBoardReferences={setBoardReferences}
          setBoardFonts={setBoardFonts}
          setComments={setComments}
          setPendingCommentPick={setPendingCommentPick}
          setHistoryArtboardId={setHistoryArtboardId}
          setRightDrawer={setRightDrawer}
        />
      </div>

      <CanvasModals
        activeBoard={activeBoard}
        artboards={artboards}
        boardFonts={boardFonts}
        vendorBaseUrl={vendorBaseUrl}
        showCompareModal={showCompareModal}
        comparePair={comparePair}
        singleViewArtboardId={singleViewArtboardId}
        contextMenu={contextMenu}
        confirmDelete={confirmDelete}
        showCommandPalette={showCommandPalette}
        commandPaletteActions={commandPaletteActions}
        showShortcutsModal={showShortcutsModal}
        decidedPromotePreview={decidedPromotePreview}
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
    </div>
  );
}
