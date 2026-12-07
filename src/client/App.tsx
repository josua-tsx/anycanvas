import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auditArtboardStatic } from '../shared/artboard-audit.js';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardVersion,
  Board,
  BoardBrief,
  BoardFont,
  BoardReference,
  Comment,
  Flow,
  PromotedSystemPreview,
  UpdateFlowInput,
} from '../shared/types.js';
import { ArtboardFrame, type FlowWiringState } from './components/ArtboardFrame.js';
import { CanvasDock } from './components/CanvasDock.js';
import { CanvasDragOverlays } from './components/CanvasDragOverlays.js';
import { CanvasModals } from './components/CanvasModals.js';
import { CanvasRightDrawers } from './components/CanvasRightDrawers.js';
import { CanvasSectionsLayer } from './components/CanvasSectionsLayer.js';
import { CanvasTextNotesLayer } from './components/CanvasTextNotesLayer.js';
import { CanvasTopBar } from './components/CanvasTopBar.js';
import { CanvasViewportOverlays } from './components/CanvasViewportOverlays.js';
import type { CommandPaletteAction } from './components/CommandPalette.js';
import type { PendingCommentPick } from './components/CommentsPanel.js';
import type { ContextMenuEntry } from './components/ContextMenu.js';
import { FlowArrowPopover } from './components/FlowArrowPopover.js';
import { FlowArrowsLayer } from './components/FlowArrowsLayer.js';
import { PrototypePlayer } from './components/PrototypePlayer.js';
import { Sidebar } from './components/Sidebar.js';
import { useBoardActions } from './hooks/useBoardActions.js';
import { useBoardSync } from './hooks/useBoardSync.js';
import { useBoardWorkflow } from './hooks/useBoardWorkflow.js';
import { type CameraSafeInsets, clampZoom, useCamera } from './hooks/useCamera.js';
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
import { useInspectDrawerState } from './hooks/useInspectDrawerState.js';
import * as api from './lib/api.js';
import { type BoardMeta, loadBoardMeta, saveBoardMeta } from './lib/board-meta.js';
import { buildCommandPaletteActions } from './lib/canvas-menus.js';
import { computeFlowArrowGeometry } from './lib/flow-geometry.js';
import {
  type ArtboardSnapshot,
  EMPTY_HISTORY,
  type HistoryCommand,
  type HistoryStack,
  pushHistory,
  snapshotFlow,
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
  const [flows, setFlows] = useState<Flow[]>([]);
  const [loadedBoardId, setLoadedBoardId] = useState<string | null>(null);
  const [flowWiringState, setFlowWiringState] = useState<FlowWiringState>({ kind: 'idle' });
  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(null);
  const [flowSelectorStatusById, setFlowSelectorStatusById] = useState<Record<string, boolean>>({});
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
  const flowWiringStateRef = useRef<FlowWiringState>(flowWiringState);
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
  flowWiringStateRef.current = flowWiringState;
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

  const { loadBoards, loadArtboards, loadFlows, loadComments, loadVersions } = useBoardSync({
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
      setFlowWiringState({ kind: 'idle' });
      setSelectedFlowId(null);
      setFlowSelectorStatusById({});
    },
  });

  useEffect(() => {
    if (toolMode !== 'flow') {
      setFlowWiringState({ kind: 'idle' });
    }
  }, [toolMode]);

  const handleTogglePrototypeStart = useCallback(
    async (artboardId: string, nextStart: boolean) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        return;
      }
      try {
        const updated = await api.updateBoard(boardId, {
          prototypeStartArtboardId: nextStart ? artboardId : null,
        });
        setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        showToast(nextStart ? 'Pinned Start Screen' : 'Cleared Start Screen');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to update Start Screen');
      }
    },
    [showToast],
  );

  const handleFlowTriggerPicked = useCallback(
    async (pick: {
      artboardId: string;
      selector: string;
      elementSnippet: string;
      suggestedLabel: string;
    }) => {
      const wiring = flowWiringStateRef.current;
      if (wiring.kind === 'repicking-trigger') {
        if (pick.artboardId !== wiring.fromArtboardId) {
          return;
        }
        const existing = flowsRef.current.find((f) => f.id === wiring.flowId);
        if (!existing) {
          setFlowWiringState({ kind: 'idle' });
          return;
        }
        try {
          const updated = await api.updateFlow(existing.id, {
            triggerSelector: pick.selector,
            triggerSnippet: pick.elementSnippet || null,
            ...(existing.label.trim().length === 0 && pick.suggestedLabel
              ? { label: pick.suggestedLabel }
              : {}),
          });
          setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
          recordHistory({
            type: 'flow-update',
            label: 'Re-pick flow trigger',
            flowId: updated.id,
            before: snapshotFlow(existing),
            after: snapshotFlow(updated),
          });
          setFlowWiringState({ kind: 'idle' });
          setSelectedFlowId(updated.id);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not update flow trigger');
        }
        return;
      }

      if (wiring.kind === 'idle') {
        setSelectedFlowId(null);
        setFlowWiringState({
          kind: 'picking-target',
          fromArtboardId: pick.artboardId,
          triggerSelector: pick.selector,
          triggerSnippet: pick.elementSnippet || null,
          suggestedLabel: pick.suggestedLabel,
        });
      }
    },
    [recordHistory, showToast],
  );

  const handleFlowHeaderClick = useCallback(
    async (artboard: Artboard) => {
      const wiring = flowWiringStateRef.current;
      if (wiring.kind === 'repicking-trigger') {
        if (artboard.id !== wiring.fromArtboardId) {
          return;
        }
        const existing = flowsRef.current.find((f) => f.id === wiring.flowId);
        if (!existing) {
          setFlowWiringState({ kind: 'idle' });
          return;
        }
        try {
          const updated = await api.updateFlow(existing.id, {
            triggerSelector: null,
            triggerSnippet: null,
          });
          setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
          recordHistory({
            type: 'flow-update',
            label: 'Switch flow to screen-level',
            flowId: updated.id,
            before: snapshotFlow(existing),
            after: snapshotFlow(updated),
          });
          setFlowWiringState({ kind: 'idle' });
          setSelectedFlowId(updated.id);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not update flow trigger');
        }
        return;
      }
      if (wiring.kind === 'idle') {
        setSelectedFlowId(null);
        setFlowWiringState({
          kind: 'picking-target',
          fromArtboardId: artboard.id,
          triggerSelector: null,
          triggerSnippet: null,
          suggestedLabel: '',
        });
      }
    },
    [recordHistory, showToast],
  );

  const handleFlowTargetPick = useCallback(
    async (toArtboardId: string) => {
      const wiring = flowWiringStateRef.current;
      if (wiring.kind !== 'picking-target') {
        return;
      }
      if (toArtboardId === wiring.fromArtboardId) {
        setFlowWiringState({ kind: 'idle' });
        return;
      }
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        setFlowWiringState({ kind: 'idle' });
        return;
      }
      const toArt = artboardsRef.current.find((a) => a.id === toArtboardId);
      const label = wiring.suggestedLabel.trim() || toArt?.title || '';
      try {
        const created = await api.createFlow(boardId, {
          fromArtboardId: wiring.fromArtboardId,
          toArtboardId,
          triggerSelector: wiring.triggerSelector,
          triggerSnippet: wiring.triggerSnippet,
          label,
          transition: 'fade',
        });
        setFlows((prev) => [...prev, created]);
        recordHistory({
          type: 'flow-create',
          label: `Create flow to ${toArt?.title ?? 'screen'}`,
          flowId: created.id,
          snapshot: snapshotFlow(created),
        });
        setFlowWiringState({ kind: 'idle' });
        setSelectedFlowId(created.id);
      } catch (err) {
        setFlowWiringState({ kind: 'idle' });
        showToast(err instanceof Error ? err.message : 'Could not create flow');
      }
    },
    [recordHistory, showToast],
  );

  const handleFlowEscape = useCallback(() => {
    if (flowWiringStateRef.current.kind !== 'idle') {
      setFlowWiringState({ kind: 'idle' });
    } else {
      setToolMode('select');
    }
  }, []);

  const handleFlowSelectorStatus = useCallback(
    (_artboardId: string, statusByFlowId: Record<string, boolean>) => {
      setFlowSelectorStatusById((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [id, ok] of Object.entries(statusByFlowId)) {
          if (next[id] !== ok) {
            next[id] = ok;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  const handleUpdateFlow = useCallback(
    async (flowId: string, patch: UpdateFlowInput) => {
      const existing = flowsRef.current.find((f) => f.id === flowId);
      if (!existing) {
        return;
      }
      try {
        const updated = await api.updateFlow(flowId, patch);
        setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
        recordHistory({
          type: 'flow-update',
          label: 'Update flow',
          flowId: updated.id,
          before: snapshotFlow(existing),
          after: snapshotFlow(updated),
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update flow');
      }
    },
    [recordHistory, showToast],
  );

  const handleDeleteFlow = useCallback(
    async (flowId: string) => {
      const existing = flowsRef.current.find((f) => f.id === flowId);
      if (!existing) {
        return;
      }
      try {
        await api.deleteFlow(flowId);
        setFlows((prev) => prev.filter((f) => f.id !== flowId));
        setSelectedFlowId((curr) => (curr === flowId ? null : curr));
        recordHistory({
          type: 'flow-delete',
          label: 'Delete flow',
          flowId: existing.id,
          snapshot: snapshotFlow(existing),
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not delete flow');
      }
    },
    [recordHistory, showToast],
  );

  const { isArtboardAnimating, registerIframe } = useIframeBridge({
    iframeRefs,
    pendingPngRequestsRef,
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
    onFlowEscape: handleFlowEscape,
    onFlowSelectorStatus: handleFlowSelectorStatus,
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
    loadVersions,
    historyArtboardId,
    fitArtboards,
    showToast,
    setBoards,
    setArtboards,
    setFlows,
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
    [confirmDiscardDirtyCode, workspaceMode],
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
    workspaceMode,
    hasActiveFlowDraft: () => flowWiringStateRef.current.kind !== 'idle',
    cancelFlowDraft: () => setFlowWiringState({ kind: 'idle' }),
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
      setSelectedFlowId(null);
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
    handleCommitTextNoteChange,
    handleChangeTextNoteFontSize,
    handleChangeTextNoteColor,
    handleDeleteTextNote,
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
    setSelectedTextNoteId,
    setEditingTextNoteId,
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

  const vendorBaseUrl = window.location.origin;
  const dockShifted = rightDrawer !== null;
  safeInsetsRef.current = {
    left: uiPrefs.sidebarCollapsed ? 48 : 264,
    top: 68,
    right: rightDrawer !== null ? 344 : 48,
    bottom: 92,
  };
  const liveCam = cameraRef.current;
  const invZoom = 1 / Math.max(liveCam.zoom, 0.1);

  return (
    <div
      className="h-screen w-screen overflow-hidden relative"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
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
                    agentActivity.status === 'running' && agentActivity.artboardId === artboard.id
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
              onCommitTextChange={handleCommitTextNoteChange}
              onChangeFontSize={handleChangeTextNoteFontSize}
              onChangeColor={handleChangeTextNoteColor}
              onDeleteNote={handleDeleteTextNote}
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
          </div>
        )}
      </main>

      {/* Soft edge-fog curtains on bottom & right drawer only (pointer-events: none, under chrome) */}
      <div
        className="oc-fog-bottom pointer-events-none absolute bottom-0 left-0 right-0 h-14 z-10"
        aria-hidden="true"
      />
      {rightDrawer !== null && (
        <div
          className="oc-fog-right pointer-events-none absolute top-11 bottom-0 right-0 w-[352px] z-10"
          aria-hidden="true"
        />
      )}

      {workspaceMode === 'design' && toolMode === 'flow' && (
        <div
          data-testid="flow-wiring-hint"
          className="oc-glass-pill fixed top-14 left-1/2 -translate-x-1/2 z-30 h-8 px-3.5 rounded-full flex items-center gap-2 text-[11.5px] font-medium pointer-events-none"
          style={{ color: 'var(--oc-text)' }}
        >
          <span>
            {flowWiringState.kind === 'picking-target'
              ? 'Click destination screen to connect · Esc to cancel'
              : flowWiringState.kind === 'repicking-trigger'
                ? 'Click a button or screen header on source to re-pick · Esc to cancel'
                : 'Click a button or screen header to start a flow · Esc to exit'}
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
          onCompare={(ids) => {
            setCompareIds(ids.slice(0, 4));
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

      {workspaceMode === 'design' && activeBoard && (
        <CanvasDock
          dockShifted={dockShifted}
          toolMode={toolMode}
          artboardCount={artboards.length}
          globalPlayAnimations={globalPlayAnimations}
          showFlowArrows={uiPrefs.showFlowArrows}
          zoomPercentRef={zoomPercentRef}
          zoomPercent={Math.round(liveCam.zoom * 100)}
          onSelectToolMode={(mode) => {
            setToolMode(mode);
            setInlineEditWarning(null);
          }}
          onToggleGlobalAnimations={() => setGlobalPlayAnimations((v) => !v)}
          onToggleFlowArrows={toggleFlowArrows}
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
        workspaceMode={workspaceMode}
        copiedPrompt={copiedPrompt}
        agentActivity={agentActivity}
        onToggleSidebar={toggleSidebar}
        onToggleTheme={toggleTheme}
        onChangeWorkspaceMode={handleChangeWorkspaceMode}
        onSelectBoard={guardedSelectBoard}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        onDeleteBoard={handleRequestDeleteBoard}
        onUndo={() => void performUndo()}
        onRedo={() => void performRedo()}
        onOpenCommandPalette={() => setShowCommandPalette(true)}
        onToggleConnectAgent={() =>
          guardedSetRightDrawer((curr) => (curr === 'connect-agent' ? null : 'connect-agent'))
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

      {workspaceMode === 'design' && (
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
            guardedSetRightDrawer((curr) => (curr === kind ? null : kind));
            if (kind === 'design-system') {
              setDesignSystemTab('sources');
            }
          }}
        />
      )}

      {workspaceMode === 'design' && rightDrawer !== null && (
        <div className="absolute top-11 bottom-0 right-0 z-20 flex pointer-events-auto">
          <CanvasRightDrawers
            rightDrawer={rightDrawer}
            designSystemTab={designSystemTab}
            inspectTab={inspectTab}
            onChangeInspectTab={guardedSetInspectTab}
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
            onSelectTweakArtboard={guardedSetTweakArtboardId}
            onPreviewTweaks={handlePreviewTweaks}
            codeDiscardNonce={codeDiscardNonce}
            onCodeDirtyChange={setCodeDirty}
            onPreviewHtmlChange={handlePreviewHtmlChange}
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
          onTogglePrototypeStart={(artId, nextStart) =>
            void handleTogglePrototypeStart(artId, nextStart)
          }
          onExit={() => setWorkspaceMode('design')}
        />
      )}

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
    </div>
  );
}
