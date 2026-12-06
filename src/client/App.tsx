import {
  AlertTriangle,
  Check,
  Clipboard,
  ClipboardCopy,
  Columns2,
  Copy,
  CopyPlus,
  Download,
  FileText,
  FolderPlus,
  Hand,
  History,
  Image as ImageIcon,
  Keyboard,
  Link2,
  Lock,
  Maximize2,
  MessageSquare,
  Minus,
  MousePointer2,
  MousePointerClick,
  Pause,
  Play,
  Plug,
  Plus,
  Redo2,
  RotateCcw,
  Scan,
  Scissors,
  Search,
  SlidersHorizontal,
  SquarePlus,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { auditArtboardStatic } from '../shared/artboard-audit.js';
import {
  type Artboard,
  type ArtboardAuditReport,
  type ArtboardVersion,
  AUTO_STAGGER_GAP_PX,
  type Board,
  type BoardFont,
  type BoardReference,
  type Comment,
  type PromotedSystemPreview,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../shared/types.js';
import { ArtboardFrame } from './components/ArtboardFrame.js';
import { CommandPalette, type CommandPaletteAction } from './components/CommandPalette.js';
import { CommentPinPopover } from './components/CommentPinPopover.js';
import { CommentsPanel, type PendingCommentPick } from './components/CommentsPanel.js';
import { CompareModal } from './components/CompareModal.js';
import { ConfirmDialog } from './components/ConfirmDialog.js';
import { ConnectAgentDrawer } from './components/ConnectAgentDrawer.js';
import { ContextMenu, type ContextMenuEntry } from './components/ContextMenu.js';
import { DesignSystemPanel } from './components/DesignSystemPanel.js';
import { SelectionActionBar } from './components/SelectionActionBar.js';
import { ShortcutsModal } from './components/ShortcutsModal.js';
import { Sidebar } from './components/Sidebar.js';
import { SingleViewModal } from './components/SingleViewModal.js';
import { TweakPanel } from './components/TweakPanel.js';
import { VersionHistoryDrawer } from './components/VersionHistoryDrawer.js';
import { clampZoom, useCamera } from './hooks/useCamera.js';
import * as api from './lib/api.js';
import {
  type BoardMeta,
  type CanvasSection,
  type CanvasTextNote,
  loadBoardMeta,
  SECTION_COLORS,
  saveBoardMeta,
  TEXT_NOTE_COLORS,
} from './lib/board-meta.js';
import { buildFeedbackPrompt, buildSingleCommentPrompt } from './lib/feedback-prompt.js';
import {
  type ArtboardSnapshot,
  EMPTY_HISTORY,
  type HistoryCommand,
  type HistoryStack,
  pushHistory,
  remapHistoryArtboardId,
  snapshotArtboard,
} from './lib/history.js';
import type { IframeBridgeEvent, ResolvedPinPosition, ToolMode } from './lib/iframe-bridge.js';
import { computeSnapPosition, type SnapGuide } from './lib/snap-guides.js';
import { connectCanvasWs } from './lib/ws.js';

const VIRTUALIZATION_THRESHOLD = 12;
const VIRTUALIZATION_OVERSCAN_PX = 200;
const EMPTY_COMMENTS: Comment[] = [];
const EMPTY_PIN_POSITIONS: ResolvedPinPosition[] = [];

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function readHashBoardId(): string | null {
  const hash = window.location.hash;
  if (!hash.startsWith('#board=')) {
    return null;
  }
  const id = decodeURIComponent(hash.slice('#board='.length)).trim();
  return id || null;
}

function blankArtboardHtml(title: string): string {
  return `<div class="min-h-screen bg-white text-slate-900 p-8"><div class="max-w-xl mx-auto"><h1 class="text-2xl font-semibold mb-2">${title}</h1><p class="text-slate-500 text-sm">Edit text with T, pin comments with C, or iterate via MCP.</p></div></div>`;
}

function slugFileBase(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'artboard'
  );
}

export function App() {
  const [boards, setBoards] = useState<Board[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [artboards, setArtboards] = useState<Artboard[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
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
  const [rightDrawer, setRightDrawer] = useState<
    'design-system' | 'history' | 'tweaks' | 'comments' | 'connect-agent' | null
  >(null);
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
  const [showPresetMenu, setShowPresetMenu] = useState(false);
  const [runtimeErrors, setRuntimeErrors] = useState<Record<string, string>>({});
  const [boardReferences, setBoardReferences] = useState<BoardReference[]>([]);
  const [boardFonts, setBoardFonts] = useState<BoardFont[]>([]);
  const [dismissedOnboardingIds, setDismissedOnboardingIds] = useState<Record<string, boolean>>({});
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
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entries: ContextMenuEntry[];
  } | null>(null);

  const [confirmDelete, setConfirmDelete] = useState<
    { type: 'board'; board: Board } | { type: 'artboards'; artboards: Artboard[] } | null
  >(null);

  const [dragState, setDragState] = useState<
    | {
        type: 'pan';
        startClientX: number;
        startClientY: number;
        originX: number;
        originY: number;
        currentX: number;
        currentY: number;
      }
    | {
        type: 'artboard';
        startClientX: number;
        startClientY: number;
        initialPositions: Record<string, { x: number; y: number }>;
        groupOriginBox: { x: number; y: number; width: number; height: number };
        dx: number;
        dy: number;
      }
    | {
        type: 'resize';
        artboardId: string;
        edge: 'e' | 's' | 'se';
        startClientX: number;
        startClientY: number;
        origWidth: number;
        origHeight: number;
        origPreset: ViewportPreset;
        width: number;
        height: number;
      }
    | {
        type: 'marquee';
        additive: boolean;
        initialSelected: string[];
        startClientX: number;
        startClientY: number;
        startWorldX: number;
        startWorldY: number;
        currentWorldX: number;
        currentWorldY: number;
        moved: boolean;
      }
    | {
        type: 'draw-artboard';
        startClientX: number;
        startClientY: number;
        startWorldX: number;
        startWorldY: number;
        currentWorldX: number;
        currentWorldY: number;
      }
    | {
        type: 'draw-section';
        startClientX: number;
        startClientY: number;
        startWorldX: number;
        startWorldY: number;
        currentWorldX: number;
        currentWorldY: number;
      }
    | {
        type: 'drag-section';
        sectionId: string;
        startClientX: number;
        startClientY: number;
        origSectionX: number;
        origSectionY: number;
        childOrigPositions: Record<string, { x: number; y: number }>;
        dx: number;
        dy: number;
      }
    | {
        type: 'drag-text-note';
        noteId: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        dx: number;
        dy: number;
      }
    | null
  >(null);

  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const activeBoardIdRef = useRef<string | null>(null);
  const historyArtboardIdRef = useRef<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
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

  const loadBoards = useCallback(async (preferredBoardId?: string | null) => {
    const nextBoards = await api.listBoards();
    setBoards(nextBoards);
    setActiveBoardId((prev) => {
      const hashTarget = prev === null ? readHashBoardId() : null;
      const target = preferredBoardId !== undefined ? preferredBoardId : (prev ?? hashTarget);
      if (target && nextBoards.some((b) => b.id === target)) {
        return target;
      }
      return nextBoards[0]?.id ?? null;
    });
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable React ref returned by useCamera
  const loadArtboards = useCallback(
    async (boardId: string | null) => {
      if (!boardId) {
        setArtboards([]);
        return;
      }
      try {
        const next = await api.listArtboards(boardId);
        setArtboards(next);
        setCompareIds((prev) => prev.filter((id) => next.some((a) => a.id === id)));
        setSelectedArtboardIds((prev) => prev.filter((id) => next.some((a) => a.id === id)));
        setSingleViewArtboardId((prev) => (prev && next.some((a) => a.id === prev) ? prev : null));
        setTweakArtboardId((prev) =>
          prev && next.some((a) => a.id === prev) ? prev : (next[0]?.id ?? null),
        );

        // Auto-fit once per board switch only if the board already has artboards that overflow default 75% framing
        if (next.length > 0 && !autoFittedBoardsRef.current.has(boardId)) {
          autoFittedBoardsRef.current.add(boardId);
          const vw =
            canvasViewportRef.current?.clientWidth || viewportSizeRef.current.width || 1280;
          const vh =
            canvasViewportRef.current?.clientHeight || viewportSizeRef.current.height || 800;
          let maxX = -Infinity;
          let maxY = -Infinity;
          let minX = Infinity;
          let minY = Infinity;
          for (const a of next) {
            minX = Math.min(minX, a.x);
            minY = Math.min(minY, a.y);
            maxX = Math.max(maxX, a.x + a.width);
            maxY = Math.max(maxY, a.y + a.height);
          }
          const fitsDefault =
            minX * 0.75 + 32 >= 0 &&
            minY * 0.75 + 32 >= 0 &&
            maxX * 0.75 + 32 <= vw &&
            maxY * 0.75 + 32 <= vh;
          if (!fitsDefault && next.length >= 2) {
            fitArtboards(next, false);
          }
        }
      } catch {
        setArtboards([]);
      }
    },
    [fitArtboards],
  );

  const loadComments = useCallback(async (boardId: string | null) => {
    if (!boardId) {
      setComments([]);
      return;
    }
    try {
      const next = await api.listComments(boardId);
      setComments(next);
    } catch {
      setComments([]);
    }
  }, []);

  const loadBoardReferences = useCallback(async (boardId: string | null) => {
    if (!boardId) {
      setBoardReferences([]);
      return;
    }
    try {
      const next = await api.listBoardReferences(boardId);
      setBoardReferences(next);
    } catch {
      setBoardReferences([]);
    }
  }, []);

  const loadBoardFonts = useCallback(async (boardId: string | null) => {
    if (!boardId) {
      setBoardFonts([]);
      return;
    }
    try {
      const next = await api.listBoardFonts(boardId);
      setBoardFonts(next);
    } catch {
      setBoardFonts([]);
    }
  }, []);

  const loadVersions = useCallback(async (artboardId: string) => {
    setHistoryLoading(true);
    try {
      const versions = await api.listArtboardVersions(artboardId);
      setHistoryVersions(versions);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);

  useEffect(() => {
    if (activeBoardId) {
      window.history.replaceState(null, '', `#board=${encodeURIComponent(activeBoardId)}`);
      setBoardMeta(loadBoardMeta(activeBoardId));
    } else {
      setBoardMeta({ lockedIds: [], sections: [], textNotes: [] });
    }
    void loadArtboards(activeBoardId);
    void loadComments(activeBoardId);
    void loadBoardReferences(activeBoardId);
    void loadBoardFonts(activeBoardId);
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
    setSnapGuides([]);
    setContextMenu(null);
    setShowPresetMenu(false);
    setRuntimeErrors({});
  }, [activeBoardId, loadArtboards, loadComments, loadBoardReferences, loadBoardFonts]);

  // Clear runtime errors when an artboard advances to a new version (e.g. after revert or fix).
  const prevVersionMapRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const prev = prevVersionMapRef.current;
    const nextMap = new Map<string, string>();
    const clearedIds: string[] = [];
    for (const a of artboards) {
      nextMap.set(a.id, a.currentVersionId);
      const oldVer = prev.get(a.id);
      if (oldVer && oldVer !== a.currentVersionId) {
        clearedIds.push(a.id);
      }
    }
    prevVersionMapRef.current = nextMap;
    if (clearedIds.length > 0) {
      setRuntimeErrors((curr) => {
        const copy = { ...curr };
        for (const id of clearedIds) {
          delete copy[id];
        }
        return copy;
      });
    }
  }, [artboards]);

  // Live WebSocket synchronization (FR-5) + MCP activity toast.
  useEffect(() => {
    return connectCanvasWs({
      onMessage: ({ event }) => {
        if (event.type === 'board:changed' || event.type === 'board:deleted') {
          void loadBoards();
        }
        if (
          (event.type === 'artboard:changed' || event.type === 'artboard:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          const localAt = recentLocalMutationRef.current.get(event.entityId);
          let isLocal = localAt !== undefined && Date.now() - localAt < 2500;
          if (
            !isLocal &&
            event.type === 'artboard:changed' &&
            pendingLocalCreateCountRef.current > 0
          ) {
            pendingLocalCreateCountRef.current -= 1;
            markLocalMutation(event.entityId);
            isLocal = true;
          }
          if (!isLocal && event.type === 'artboard:changed') {
            void api.listArtboards(event.boardId).then((latest) => {
              const target = latest.find((a) => a.id === event.entityId);
              if (target && latest.length > 0) {
                setMcpHighlightedArtboardId(target.id);
                window.setTimeout(() => {
                  setMcpHighlightedArtboardId((curr) => (curr === target.id ? null : curr));
                }, 2200);
                if (artboardsRef.current.length > 0) {
                  const agentTag = target.source.agent ? ` via ${target.source.agent}` : '';
                  showToast(`Updated "${target.title}"${agentTag}`, {
                    actionLabel: 'Jump',
                    artboardId: target.id,
                    artboard: target,
                  });
                }
              }
            });
          }

          void loadArtboards(event.boardId);
          if (
            event.type === 'artboard:changed' &&
            historyArtboardIdRef.current === event.entityId
          ) {
            void loadVersions(event.entityId);
          }
          if (
            event.type === 'artboard:deleted' &&
            historyArtboardIdRef.current === event.entityId
          ) {
            setHistoryArtboardId(null);
            setRightDrawer((curr) => (curr === 'history' ? null : curr));
          }
        }
        if (
          (event.type === 'comment:changed' || event.type === 'comment:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadComments(event.boardId);
        }
        if (
          (event.type === 'reference:changed' || event.type === 'reference:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadBoardReferences(event.boardId);
        }
        if (
          (event.type === 'font:changed' || event.type === 'font:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadBoardFonts(event.boardId);
        }
      },
      onReconnect: () => {
        void loadBoards();
        if (activeBoardIdRef.current) {
          void loadArtboards(activeBoardIdRef.current);
          void loadComments(activeBoardIdRef.current);
          void loadBoardReferences(activeBoardIdRef.current);
          void loadBoardFonts(activeBoardIdRef.current);
        }
      },
    });
  }, [
    loadBoards,
    loadArtboards,
    loadComments,
    loadVersions,
    loadBoardReferences,
    loadBoardFonts,
    markLocalMutation,
    showToast,
  ]);

  const isArtboardAnimating = useCallback((artboardId: string): boolean => {
    return (
      globalPlayAnimationsRef.current ||
      toolModeRef.current === 'interact' ||
      playingAnimationIdsRef.current.includes(artboardId)
    );
  }, []);

  const syncIframeState = useCallback(
    (artboardId: string, iframeEl: HTMLIFrameElement) => {
      const win = iframeEl.contentWindow;
      if (!win) {
        return;
      }
      win.postMessage({ type: 'oc:set-mode', mode: toolModeRef.current }, '*');
      win.postMessage({ type: 'oc:set-animations', playing: isArtboardAnimating(artboardId) }, '*');
      const pins = commentsRef.current
        .filter((c) => c.artboardId === artboardId && c.status === 'open')
        .map((c) => ({
          id: c.id,
          selector: c.selector,
          xPct: c.xPct,
          yPct: c.yPct,
        }));
      win.postMessage({ type: 'oc:resolve-pins', pins }, '*');
    },
    [isArtboardAnimating],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-sync iframes whenever mode, comments, artboards, or animation state changes
  useEffect(() => {
    for (const [artboardId, iframeEl] of iframeRefs.current) {
      syncIframeState(artboardId, iframeEl);
    }
  }, [toolMode, comments, artboards, globalPlayAnimations, playingAnimationIds, syncIframeState]);

  // Verified postMessage handler for sandboxed iframes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: zoomRef is a stable React ref returned by useCamera
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Partial<IframeBridgeEvent> | null;
      if (!msg || typeof msg !== 'object' || typeof msg.artboardId !== 'string') {
        return;
      }
      const expectedIframe = iframeRefs.current.get(msg.artboardId);
      if (!expectedIframe || event.source !== expectedIframe.contentWindow) {
        return;
      }
      if (msg.type === 'oc:ready') {
        syncIframeState(msg.artboardId, expectedIframe);
        return;
      }
      if (msg.type === 'oc:space-key' && typeof msg.pressed === 'boolean') {
        setIsSpacePressed(msg.pressed);
        document.body.classList.toggle('oc-space-pan', msg.pressed);
        return;
      }
      if (msg.type === 'oc:export-png-result' && typeof msg.requestId === 'string') {
        const resolver = pendingPngRequestsRef.current.get(msg.requestId);
        if (resolver) {
          pendingPngRequestsRef.current.delete(msg.requestId);
          resolver({
            dataUrl: typeof msg.dataUrl === 'string' ? msg.dataUrl : undefined,
            error: typeof msg.error === 'string' ? msg.error : undefined,
          });
        }
        return;
      }
      if (
        msg.type === 'oc:wheel-zoom' &&
        typeof msg.deltaY === 'number' &&
        typeof msg.clientX === 'number' &&
        typeof msg.clientY === 'number'
      ) {
        const iframeRect = expectedIframe.getBoundingClientRect();
        const parentClientX = iframeRect.left + msg.clientX * zoomRef.current;
        const parentClientY = iframeRect.top + msg.clientY * zoomRef.current;
        const deltaMode = typeof msg.deltaMode === 'number' ? msg.deltaMode : 0;
        const deltaPx =
          deltaMode === 1 ? msg.deltaY * 16 : deltaMode === 2 ? msg.deltaY * 100 : msg.deltaY;
        const clamped = Math.max(-100, Math.min(100, deltaPx));
        const sensitivity = deltaMode === 0 ? 0.007 : 0.0045;
        const factor = Math.exp(-clamped * sensitivity);
        scheduleWheelFlush(0, 0, factor, parentClientX, parentClientY);
        return;
      }
      if (msg.type === 'oc:runtime-error' && typeof msg.message === 'string') {
        setRuntimeErrors((prev) => ({
          ...prev,
          [msg.artboardId!]: msg.message!,
        }));
        return;
      }
      if (
        msg.type === 'oc:element-picked' &&
        toolModeRef.current === 'comment' &&
        typeof msg.selector === 'string' &&
        typeof msg.xPct === 'number' &&
        typeof msg.yPct === 'number'
      ) {
        const art = artboardsRef.current.find((a) => a.id === msg.artboardId);
        setPendingCommentPick({
          artboardId: msg.artboardId,
          artboardTitle: art?.title ?? 'Artboard',
          selector: msg.selector,
          elementSnippet: typeof msg.elementSnippet === 'string' ? msg.elementSnippet : '',
          xPct: msg.xPct,
          yPct: msg.yPct,
        });
        setRightDrawer('comments');
        return;
      }
      if (
        msg.type === 'oc:inline-text-commit' &&
        toolModeRef.current === 'edit' &&
        typeof msg.oldText === 'string' &&
        typeof msg.newText === 'string'
      ) {
        const artboardId = msg.artboardId;
        const beforeArt = artboardsRef.current.find((a) => a.id === artboardId);
        markLocalMutation(artboardId);
        void api
          .applyInlineTextPatch(artboardId, {
            selector: typeof msg.selector === 'string' ? msg.selector : undefined,
            nodePath: Array.isArray(msg.nodePath) ? msg.nodePath : undefined,
            oldText: msg.oldText,
            newText: msg.newText,
          })
          .then((updated) => {
            setInlineEditWarning(null);
            setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            if (beforeArt) {
              recordHistory({
                type: 'version',
                label: `Edit text on ${updated.title}`,
                artboardId,
                beforeVersionId: beforeArt.currentVersionId,
                afterVersionId: updated.currentVersionId,
              });
            }
          })
          .catch((err) => {
            setInlineEditWarning(
              err instanceof Error
                ? err.message
                : 'Cannot edit dynamically generated element in source HTML.',
            );
            if (activeBoardIdRef.current) {
              void loadArtboards(activeBoardIdRef.current);
            }
          });
        return;
      }
      if (msg.type === 'oc:pin-positions' && Array.isArray(msg.positions)) {
        const artboardId = msg.artboardId;
        const positions = msg.positions;
        setPinPositionsByArtboard((prev) => ({
          ...prev,
          [artboardId]: positions,
        }));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadArtboards, markLocalMutation, recordHistory, scheduleWheelFlush, syncIframeState]);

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

  const registerIframe = useCallback((artboardId: string, el: HTMLIFrameElement | null) => {
    if (el) {
      iframeRefs.current.set(artboardId, el);
    } else {
      iframeRefs.current.delete(artboardId);
    }
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const exportArtboardPng = useCallback(
    async (artboard: Artboard, copyToClipboard = false) => {
      const iframe = iframeRefs.current.get(artboard.id);
      if (!iframe?.contentWindow) {
        showToast('Zoom near the artboard first so it is active for PNG export.');
        return;
      }
      const requestId = `png-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const result = await new Promise<{ dataUrl?: string; error?: string }>((resolve) => {
        const timer = window.setTimeout(() => {
          pendingPngRequestsRef.current.delete(requestId);
          resolve({ error: 'Timed out waiting for PNG snapshot' });
        }, 5000);
        pendingPngRequestsRef.current.set(requestId, (res) => {
          window.clearTimeout(timer);
          resolve(res);
        });
        iframe.contentWindow!.postMessage(
          {
            type: 'oc:export-png',
            requestId,
            width: artboard.width,
            height: artboard.height,
          },
          '*',
        );
      });

      if (!result.dataUrl) {
        showToast(result.error ?? 'Could not export PNG.');
        return;
      }

      if (copyToClipboard) {
        try {
          const blob = await (await fetch(result.dataUrl)).blob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          showToast(`Copied PNG for "${artboard.title}"`);
        } catch {
          showToast('Clipboard PNG copy not permitted; try Download PNG instead.');
        }
        return;
      }

      const a = document.createElement('a');
      a.href = result.dataUrl;
      a.download = `${slugFileBase(artboard.title)}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast(`Downloaded ${slugFileBase(artboard.title)}.png`);
    },
    [showToast],
  );

  const toggleLockArtboards = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) {
        return;
      }
      const currentLocked = new Set(boardMetaRef.current.lockedIds);
      const allLocked = ids.every((id) => currentLocked.has(id));
      updateBoardMeta((prev) => {
        const nextSet = new Set(prev.lockedIds);
        for (const id of ids) {
          if (allLocked) {
            nextSet.delete(id);
          } else {
            nextSet.add(id);
          }
        }
        return { ...prev, lockedIds: Array.from(nextSet) };
      });
      showToast(allLocked ? 'Unlocked selected' : 'Locked selected');
    },
    [showToast, updateBoardMeta],
  );

  const duplicateSnapshots = useCallback(
    async (snapshots: ArtboardSnapshot[], offset = 32) => {
      if (!activeBoardIdRef.current || snapshots.length === 0) {
        return;
      }
      const boardId = activeBoardIdRef.current;
      const createdList: Artboard[] = [];
      for (const snap of snapshots) {
        pendingLocalCreateCountRef.current += 1;
        try {
          const created = await api.createArtboard(boardId, {
            title: `${snap.title} copy`,
            html: snap.html,
            tokensCss: snap.tokensCss,
            x: Math.round(snap.x + offset),
            y: Math.round(snap.y + offset),
            width: snap.width,
            height: snap.height,
            viewportPreset: snap.viewportPreset,
            source: snap.source,
            note: 'Duplicated',
          });
          markLocalMutation(created.id);
          createdList.push(created);
          recordHistory({
            type: 'create',
            label: `Duplicate ${snap.title}`,
            artboardId: created.id,
            snapshot: snapshotArtboard(created),
          });
        } catch (err) {
          pendingLocalCreateCountRef.current = Math.max(0, pendingLocalCreateCountRef.current - 1);
          throw err;
        }
      }
      await loadArtboards(boardId);
      setSelectedArtboardIds(createdList.map((a) => a.id));
    },
    [loadArtboards, markLocalMutation, recordHistory],
  );

  const executeDeleteArtboards = useCallback(
    async (targets: Artboard[]) => {
      const locked = new Set(boardMetaRef.current.lockedIds);
      const deletable = targets.filter((a) => !locked.has(a.id));
      if (deletable.length === 0) {
        showToast('Locked screens cannot be deleted. Press ⌘L to unlock.');
        return;
      }
      const snapshots = deletable.map((a) => ({
        oldId: a.id,
        snapshot: snapshotArtboard(a),
      }));
      recordHistory({
        type: 'delete',
        label:
          deletable.length === 1
            ? `Delete ${deletable[0]!.title}`
            : `Delete ${deletable.length} artboards`,
        snapshots,
      });
      for (const a of deletable) {
        markLocalMutation(a.id);
        await api.deleteArtboard(a.id);
      }
      if (activeBoardIdRef.current) {
        await loadArtboards(activeBoardIdRef.current);
      }
    },
    [loadArtboards, markLocalMutation, recordHistory, showToast],
  );

  const requestDeleteArtboards = useCallback(
    (targets: Artboard[]) => {
      const locked = new Set(boardMetaRef.current.lockedIds);
      const deletable = targets.filter((a) => !locked.has(a.id));
      if (deletable.length === 0) {
        showToast('Locked screens cannot be deleted. Press ⌘L to unlock.');
        return;
      }
      setConfirmDelete({ type: 'artboards', artboards: deletable });
    },
    [showToast],
  );

  const createPresetArtboard = useCallback(
    async (
      preset: ViewportPreset,
      position?: { x: number; y: number; width?: number; height?: number },
    ) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        return;
      }
      const num = artboardsRef.current.length + 1;
      const title = `Artboard ${num}`;
      const width = position?.width ?? VIEWPORT_WIDTHS[preset];
      const height = position?.height ?? 800;
      pendingLocalCreateCountRef.current += 1;
      let created: Artboard;
      try {
        created = await api.createArtboard(boardId, {
          title,
          html: blankArtboardHtml(title),
          viewportPreset: preset,
          width,
          height,
          x: position?.x,
          y: position?.y,
        });
      } catch (err) {
        pendingLocalCreateCountRef.current = Math.max(0, pendingLocalCreateCountRef.current - 1);
        throw err;
      }
      markLocalMutation(created.id);
      recordHistory({
        type: 'create',
        label: `Create ${title}`,
        artboardId: created.id,
        snapshot: snapshotArtboard(created),
      });
      await loadArtboards(boardId);
      setSelectedArtboardIds([created.id]);
      if (!position) {
        fitArtboards([created], true);
      }
    },
    [fitArtboards, loadArtboards, markLocalMutation, recordHistory],
  );

  const createScreenshotArtboard = useCallback(
    async (file: File, worldPos?: { x: number; y: number }) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        return;
      }
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(file);
      });

      const prepared = await new Promise<{ dataUrl: string; width: number; height: number }>(
        (resolve) => {
          const img = new Image();
          img.onload = () => {
            try {
              const maxDim = 1920;
              const scale = Math.min(
                1,
                maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
              );
              const w = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
              const h = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                resolve({ dataUrl: rawDataUrl, width: w, height: h });
                return;
              }
              ctx.drawImage(img, 0, 0, w, h);
              const compressed = canvas.toDataURL('image/webp', 0.85);
              resolve({
                dataUrl: compressed.startsWith('data:image/') ? compressed : rawDataUrl,
                width: img.naturalWidth || w,
                height: img.naturalHeight || h,
              });
            } catch {
              resolve({ dataUrl: rawDataUrl, width: 800, height: 600 });
            }
          };
          img.onerror = () => resolve({ dataUrl: rawDataUrl, width: 800, height: 600 });
          img.src = rawDataUrl;
        },
      );

      const asset = await api.uploadImageAsset(prepared.dataUrl);
      const displayW = Math.min(1280, Math.max(320, Math.round(prepared.width)));
      const displayH = Math.min(
        1600,
        Math.max(200, Math.round((prepared.height / Math.max(1, prepared.width)) * displayW)),
      );
      const preset: ViewportPreset =
        displayW <= 460 ? 'mobile' : displayW <= 900 ? 'tablet' : 'desktop';
      const num = artboardsRef.current.length + 1;
      const title = `Screenshot ${num}`;
      const absUrl = `${window.location.origin}${asset.url}`;
      const html = `<div class="w-full h-full bg-[#100e0c] flex items-center justify-center"><img src="${absUrl}" crossorigin="anonymous" data-asset-path="${asset.filePath}" alt="${title}" class="w-full h-full object-contain block" /></div>`;

      pendingLocalCreateCountRef.current += 1;
      let created: Artboard;
      try {
        created = await api.createArtboard(boardId, {
          title,
          html,
          viewportPreset: preset,
          width: displayW,
          height: displayH,
          x: worldPos?.x,
          y: worldPos?.y,
          source: { agent: 'screenshot' },
        });
      } catch (err) {
        pendingLocalCreateCountRef.current = Math.max(0, pendingLocalCreateCountRef.current - 1);
        throw err;
      }
      markLocalMutation(created.id);
      recordHistory({
        type: 'create',
        label: `Paste ${title}`,
        artboardId: created.id,
        snapshot: snapshotArtboard(created),
      });
      await loadArtboards(boardId);
      setSelectedArtboardIds([created.id]);
      if (!worldPos) {
        fitArtboards([created], true);
      }
      showToast(`Added "${title}"`);
    },
    [fitArtboards, loadArtboards, markLocalMutation, recordHistory, showToast],
  );

  const addTextNoteAt = useCallback(
    (x: number, y: number) => {
      const prevNotes = boardMetaRef.current.textNotes;
      const note: CanvasTextNote = {
        id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        x: Math.round(x),
        y: Math.round(y),
        text: 'Note',
        fontSize: 24,
        color: TEXT_NOTE_COLORS[0],
      };
      const nextNotes = [...prevNotes, note];
      recordHistory({
        type: 'text-notes',
        label: 'Add text note',
        before: prevNotes,
        after: nextNotes,
      });
      updateBoardMeta((prev) => ({ ...prev, textNotes: nextNotes }));
      setSelectedArtboardIds([]);
      setSelectedTextNoteId(note.id);
      window.setTimeout(() => setEditingTextNoteId(note.id), 0);
    },
    [recordHistory, updateBoardMeta],
  );

  const performUndo = useCallback(async () => {
    const stack = historyRef.current;
    if (stack.past.length === 0) {
      return;
    }
    const cmd = stack.past[stack.past.length - 1]!;
    let nextStack: HistoryStack = {
      past: stack.past.slice(0, -1),
      future: [cmd, ...stack.future],
    };
    const boardId = activeBoardIdRef.current;

    try {
      switch (cmd.type) {
        case 'move': {
          setArtboards((prev) =>
            prev.map((a) => (cmd.before[a.id] ? { ...a, ...cmd.before[a.id]! } : a)),
          );
          await Promise.all(
            Object.entries(cmd.before).map(([id, pos]) => {
              markLocalMutation(id);
              return api.updateArtboardLayout(id, { x: pos.x, y: pos.y });
            }),
          );
          if (cmd.sectionsBefore) {
            updateBoardMeta((prev) => ({ ...prev, sections: cmd.sectionsBefore! }));
          }
          break;
        }
        case 'resize': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboardLayout(cmd.artboardId, cmd.before);
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'rename': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboard(cmd.artboardId, { title: cmd.beforeTitle });
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'create': {
          markLocalMutation(cmd.artboardId);
          await api.deleteArtboard(cmd.artboardId);
          if (boardId) {
            await loadArtboards(boardId);
          }
          break;
        }
        case 'delete': {
          if (!boardId) {
            break;
          }
          const restoredIds: string[] = [];
          for (const entry of cmd.snapshots) {
            const recreated = await api.createArtboard(boardId, {
              ...entry.snapshot,
              note: 'Restored via Undo',
            });
            markLocalMutation(recreated.id);
            restoredIds.push(recreated.id);
            nextStack = remapHistoryArtboardId(nextStack, entry.oldId, recreated.id);
          }
          await loadArtboards(boardId);
          setSelectedArtboardIds(restoredIds);
          break;
        }
        case 'version': {
          markLocalMutation(cmd.artboardId);
          const reverted = await api.revertArtboardVersion(cmd.artboardId, cmd.beforeVersionId);
          setArtboards((prev) => prev.map((a) => (a.id === reverted.id ? reverted : a)));
          break;
        }
        case 'tokens': {
          if (cmd.scope === 'board') {
            const updated = await api.updateBoard(cmd.targetId, { tokensCss: cmd.beforeCss });
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          } else {
            markLocalMutation(cmd.targetId);
            const updated = await api.updateArtboard(cmd.targetId, { tokensCss: cmd.beforeCss });
            setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          }
          break;
        }
        case 'sections': {
          updateBoardMeta((prev) => ({ ...prev, sections: cmd.before }));
          break;
        }
        case 'text-notes': {
          updateBoardMeta((prev) => ({ ...prev, textNotes: cmd.before }));
          break;
        }
      }
      setHistoryStack(nextStack);
      showToast(`Undid ${cmd.label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nothing to undo');
    }
  }, [loadArtboards, markLocalMutation, showToast, updateBoardMeta]);

  const performRedo = useCallback(async () => {
    const stack = historyRef.current;
    if (stack.future.length === 0) {
      return;
    }
    const cmd = stack.future[0]!;
    let nextStack: HistoryStack = {
      past: [...stack.past, cmd],
      future: stack.future.slice(1),
    };
    const boardId = activeBoardIdRef.current;

    try {
      switch (cmd.type) {
        case 'move': {
          setArtboards((prev) =>
            prev.map((a) => (cmd.after[a.id] ? { ...a, ...cmd.after[a.id]! } : a)),
          );
          await Promise.all(
            Object.entries(cmd.after).map(([id, pos]) => {
              markLocalMutation(id);
              return api.updateArtboardLayout(id, { x: pos.x, y: pos.y });
            }),
          );
          if (cmd.sectionsAfter) {
            updateBoardMeta((prev) => ({ ...prev, sections: cmd.sectionsAfter! }));
          }
          break;
        }
        case 'resize': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboardLayout(cmd.artboardId, cmd.after);
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'rename': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboard(cmd.artboardId, { title: cmd.afterTitle });
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'create': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createArtboard(boardId, {
            ...cmd.snapshot,
            note: 'Redid create',
          });
          markLocalMutation(recreated.id);
          nextStack = remapHistoryArtboardId(nextStack, cmd.artboardId, recreated.id);
          await loadArtboards(boardId);
          setSelectedArtboardIds([recreated.id]);
          break;
        }
        case 'delete': {
          for (const entry of cmd.snapshots) {
            markLocalMutation(entry.oldId);
            await api.deleteArtboard(entry.oldId);
          }
          if (boardId) {
            await loadArtboards(boardId);
          }
          break;
        }
        case 'version': {
          markLocalMutation(cmd.artboardId);
          const reverted = await api.revertArtboardVersion(cmd.artboardId, cmd.afterVersionId);
          setArtboards((prev) => prev.map((a) => (a.id === reverted.id ? reverted : a)));
          break;
        }
        case 'tokens': {
          if (cmd.scope === 'board') {
            const updated = await api.updateBoard(cmd.targetId, { tokensCss: cmd.afterCss });
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          } else {
            markLocalMutation(cmd.targetId);
            const updated = await api.updateArtboard(cmd.targetId, { tokensCss: cmd.afterCss });
            setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          }
          break;
        }
        case 'sections': {
          updateBoardMeta((prev) => ({ ...prev, sections: cmd.after }));
          break;
        }
        case 'text-notes': {
          updateBoardMeta((prev) => ({ ...prev, textNotes: cmd.after }));
          break;
        }
      }
      setHistoryStack(nextStack);
      showToast(`Redid ${cmd.label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nothing to redo');
    }
  }, [loadArtboards, markLocalMutation, showToast, updateBoardMeta]);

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

  const handleCopyBoardLink = useCallback(async () => {
    if (!activeBoardIdRef.current) {
      return;
    }
    const url = `${window.location.origin}/#board=${encodeURIComponent(activeBoardIdRef.current)}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Copied link to board');
    } catch {
      showToast(url);
    }
  }, [showToast]);

  const handleCopyFeedbackPrompt = useCallback(
    async (scopedArtboardIds?: string[]) => {
      const board = boards.find((b) => b.id === activeBoardIdRef.current);
      if (!board) {
        return;
      }
      const openComments = commentsRef.current.filter((c) => c.status === 'open');
      const auditMap: Record<string, ArtboardAuditReport> = {};
      for (const art of artboardsRef.current) {
        auditMap[art.id] = auditArtboardStatic(art, board.tokensCss);
      }
      const prompt = buildFeedbackPrompt({
        board,
        openComments,
        artboards: artboardsRef.current,
        scopedArtboardIds,
        auditByArtboardId: auditMap,
      });
      await navigator.clipboard.writeText(prompt);
      if (!scopedArtboardIds || scopedArtboardIds.length === 0) {
        setCopiedPrompt(true);
        window.setTimeout(() => setCopiedPrompt(false), 2000);
      } else {
        showToast(
          `Copied prompt for ${scopedArtboardIds.length} ${
            scopedArtboardIds.length === 1 ? 'screen' : 'screens'
          }`,
        );
      }
    },
    [boards, showToast],
  );

  const handleCopySingleCommentPrompt = useCallback(
    async (comment: Comment) => {
      const board = boards.find((b) => b.id === activeBoardIdRef.current);
      if (!board) {
        return;
      }
      const art = artboardsRef.current.find((a) => a.id === comment.artboardId);
      const prompt = buildSingleCommentPrompt(board, art, comment);
      await navigator.clipboard.writeText(prompt);
      showToast('Copied feedback prompt for comment');
    },
    [boards, showToast],
  );

  const handleTidyRow = useCallback(
    async (targets: Artboard[]) => {
      if (targets.length < 2) {
        return;
      }
      const locked = new Set(boardMetaRef.current.lockedIds);
      const movable = [...targets]
        .filter((a) => !locked.has(a.id))
        .sort((a, b) => a.x - b.x || a.y - b.y);
      if (movable.length < 2) {
        showToast('Select at least 2 unlocked artboards to tidy.');
        return;
      }
      const baseX = Math.min(...movable.map((a) => a.x));
      const baseY = Math.min(...movable.map((a) => a.y));
      const before: Record<string, { x: number; y: number }> = {};
      const after: Record<string, { x: number; y: number }> = {};
      let cursorX = baseX;
      for (const art of movable) {
        before[art.id] = { x: art.x, y: art.y };
        after[art.id] = { x: cursorX, y: baseY };
        cursorX += art.width + AUTO_STAGGER_GAP_PX;
      }
      recordHistory({ type: 'move', label: 'Tidy Row', before, after });
      setArtboards((prev) => prev.map((a) => (after[a.id] ? { ...a, ...after[a.id]! } : a)));
      await Promise.all(
        Object.entries(after).map(([id, pos]) => {
          markLocalMutation(id);
          return api.updateArtboardLayout(id, pos);
        }),
      );
      showToast(`Tidied ${movable.length} screens in a row`);
    },
    [markLocalMutation, recordHistory, showToast],
  );

  const handleGroupIntoSection = useCallback(
    (targets: Artboard[]) => {
      if (targets.length === 0) {
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const a of targets) {
        minX = Math.min(minX, a.x);
        minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x + a.width);
        maxY = Math.max(maxY, a.y + a.height);
      }
      const prevSections = boardMetaRef.current.sections;
      const nextSection: CanvasSection = {
        id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Flow ${prevSections.length + 1}`,
        x: Math.round(minX - 40),
        y: Math.round(minY - 64),
        width: Math.round(maxX - minX + 80),
        height: Math.round(maxY - minY + 104),
        color: SECTION_COLORS[prevSections.length % SECTION_COLORS.length]!,
      };
      const nextSections = [...prevSections, nextSection];
      recordHistory({
        type: 'sections',
        label: `Group "${nextSection.title}"`,
        before: prevSections,
        after: nextSections,
      });
      updateBoardMeta((prev) => ({ ...prev, sections: nextSections }));
      showToast(`Created section "${nextSection.title}"`);
    },
    [recordHistory, showToast, updateBoardMeta],
  );

  // Global keyboard shortcuts (tools, zoom, undo/redo, clipboard, command palette, help).
  // biome-ignore lint/correctness/useExhaustiveDependencies: canvasViewportRef is a stable React ref returned by useCamera
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        return;
      }

      if (e.code === 'Space' && !isEditableKeyboardTarget(e.target)) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'BUTTON' && activeTag !== 'A') {
          e.preventDefault();
          setIsSpacePressed(true);
          document.body.classList.add('oc-space-pan');
        }
        return;
      }

      if (isEditableKeyboardTarget(e.target)) {
        return;
      }

      // Skip canvas shortcuts if a modal is open
      if (
        showCommandPalette ||
        showShortcutsModal ||
        confirmDelete ||
        showCompareModal ||
        singleViewArtboardId
      ) {
        return;
      }

      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === '=' || key === '+') {
          e.preventDefault();
          const rect = canvasViewportRef.current?.getBoundingClientRect();
          if (rect) {
            applyZoomAtClientPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, 1.15);
          }
          return;
        }
        if (key === '-') {
          e.preventDefault();
          const rect = canvasViewportRef.current?.getBoundingClientRect();
          if (rect) {
            applyZoomAtClientPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
              1 / 1.15,
            );
          }
          return;
        }
        if (key === '0') {
          e.preventDefault();
          animateCameraTo({ panX: 32, panY: 32, zoom: 1 }, 200);
          return;
        }
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          void performUndo();
          return;
        }
        if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          void performRedo();
          return;
        }
        if (key === 'l' && e.altKey) {
          e.preventDefault();
          void handleCopyBoardLink();
          return;
        }
        if (key === 'l' && !e.altKey) {
          e.preventDefault();
          toggleLockArtboards(selectedArtboardIdsRef.current);
          return;
        }
        if (key === 'd') {
          e.preventDefault();
          const selected = artboardsRef.current.filter((a) =>
            selectedArtboardIdsRef.current.includes(a.id),
          );
          if (selected.length > 0) {
            void duplicateSnapshots(selected.map(snapshotArtboard));
          }
          return;
        }
        if (key === 'c') {
          const selected = artboardsRef.current.filter((a) =>
            selectedArtboardIdsRef.current.includes(a.id),
          );
          if (selected.length > 0) {
            e.preventDefault();
            setClipboardSnapshots(selected.map(snapshotArtboard));
            showToast(`Copied ${selected.length} ${selected.length === 1 ? 'screen' : 'screens'}`);
          }
          return;
        }
        if (key === 'x') {
          const locked = new Set(boardMetaRef.current.lockedIds);
          const selected = artboardsRef.current.filter(
            (a) => selectedArtboardIdsRef.current.includes(a.id) && !locked.has(a.id),
          );
          if (selected.length > 0) {
            e.preventDefault();
            setClipboardSnapshots(selected.map(snapshotArtboard));
            void executeDeleteArtboards(selected);
          }
          return;
        }
        return;
      }

      if (e.shiftKey && e.code === 'Digit1') {
        e.preventDefault();
        fitArtboards(artboardsRef.current, true);
        return;
      }
      if (e.shiftKey && e.code === 'Digit2') {
        e.preventDefault();
        const selected = artboardsRef.current.filter((a) =>
          selectedArtboardIdsRef.current.includes(a.id),
        );
        fitArtboards(selected.length > 0 ? selected : artboardsRef.current, true);
        return;
      }

      if (!e.altKey) {
        if (e.key === '?' || (e.shiftKey && e.key === '/')) {
          e.preventDefault();
          setShowShortcutsModal((v) => !v);
          return;
        }
        if (!e.shiftKey) {
          switch (e.key.toLowerCase()) {
            case 'v':
              setToolMode('select');
              setInlineEditWarning(null);
              return;
            case 'h':
              setToolMode('hand');
              setInlineEditWarning(null);
              return;
            case 'a':
              setToolMode('artboard');
              setInlineEditWarning(null);
              return;
            case 's':
              setToolMode('section');
              setInlineEditWarning(null);
              return;
            case 'c':
              setToolMode('comment');
              setInlineEditWarning(null);
              return;
            case 't':
              setToolMode('edit');
              setInlineEditWarning(null);
              return;
            case 'i':
              setToolMode('interact');
              setInlineEditWarning(null);
              return;
          }
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          const selected = artboardsRef.current.filter((a) =>
            selectedArtboardIdsRef.current.includes(a.id),
          );
          if (selected.length > 0) {
            e.preventDefault();
            requestDeleteArtboards(selected);
          }
          return;
        }
        if (e.key === 'Escape') {
          setContextMenu(null);
          setShowPresetMenu(false);
          setActivePinCommentId(null);
          setHighlightedCommentId(null);
          if (toolModeRef.current !== 'select') {
            setToolMode('select');
          } else {
            setSelectedArtboardIds([]);
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
        document.body.classList.remove('oc-space-pan');
      }
    };

    const onWindowBlur = () => {
      setIsSpacePressed(false);
      document.body.classList.remove('oc-space-pan');
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    animateCameraTo,
    applyZoomAtClientPoint,
    confirmDelete,
    duplicateSnapshots,
    executeDeleteArtboards,
    fitArtboards,
    handleCopyBoardLink,
    performRedo,
    performUndo,
    requestDeleteArtboards,
    showCommandPalette,
    showCompareModal,
    showShortcutsModal,
    showToast,
    singleViewArtboardId,
    toggleLockArtboards,
  ]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableKeyboardTarget(document.activeElement)) {
        return;
      }
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              void createScreenshotArtboard(file);
              return;
            }
          }
        }
      }
      if (clipboardRef.current.length > 0) {
        e.preventDefault();
        void duplicateSnapshots(clipboardRef.current);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [createScreenshotArtboard, duplicateSnapshots]);

  const beginDrag = (
    initial: NonNullable<typeof dragState>,
    captureEl?: HTMLElement | null,
    pointerId?: number,
  ) => {
    dragCleanupRef.current?.();
    cancelCameraAnimationRef.current?.();
    let latest = initial;
    let currentGuides: SnapGuide[] = [];
    document.body.classList.add('oc-dragging');
    if (captureEl && pointerId !== undefined) {
      try {
        captureEl.setPointerCapture(pointerId);
      } catch {
        // Ignore if pointer capture is unavailable for synthetic events.
      }
    }
    setDragState(latest);

    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - latest.startClientX;
      const dy = e.clientY - latest.startClientY;

      if (latest.type === 'pan') {
        const nextPanX = latest.originX + dx;
        const nextPanY = latest.originY + dy;
        applyCameraToDom({ ...cameraRef.current, panX: nextPanX, panY: nextPanY });
      } else if (latest.type === 'artboard') {
        let worldDx = Math.round(dx / zoomRef.current);
        let worldDy = Math.round(dy / zoomRef.current);

        if (!e.metaKey && !e.ctrlKey) {
          const movingIds = new Set(Object.keys(latest.initialPositions));
          const others = artboardsRef.current
            .filter((a) => !movingIds.has(a.id))
            .map((a) => ({ id: a.id, x: a.x, y: a.y, width: a.width, height: a.height }));
          const candidateBox = {
            x: latest.groupOriginBox.x + worldDx,
            y: latest.groupOriginBox.y + worldDy,
            width: latest.groupOriginBox.width,
            height: latest.groupOriginBox.height,
          };
          const snapped = computeSnapPosition(
            candidateBox,
            others,
            8 / Math.max(zoomRef.current, 0.1),
            AUTO_STAGGER_GAP_PX,
          );
          worldDx = Math.round(snapped.x - latest.groupOriginBox.x);
          worldDy = Math.round(snapped.y - latest.groupOriginBox.y);
          currentGuides = snapped.guides;
          setSnapGuides(snapped.guides);
        } else if (currentGuides.length > 0) {
          currentGuides = [];
          setSnapGuides([]);
        }

        latest = { ...latest, dx: worldDx, dy: worldDy };
        setDragState(latest);
      } else if (latest.type === 'resize') {
        const worldDx = Math.round(dx / zoomRef.current);
        const worldDy = Math.round(dy / zoomRef.current);
        const width =
          latest.edge === 'e' || latest.edge === 'se'
            ? Math.max(240, Math.round(latest.origWidth + worldDx))
            : latest.origWidth;
        const height =
          latest.edge === 's' || latest.edge === 'se'
            ? Math.max(200, Math.round(latest.origHeight + worldDy))
            : latest.origHeight;
        latest = { ...latest, width, height };
        setDragState(latest);
      } else if (
        latest.type === 'marquee' ||
        latest.type === 'draw-artboard' ||
        latest.type === 'draw-section'
      ) {
        const viewportRect = canvasViewportRef.current?.getBoundingClientRect();
        if (!viewportRect) {
          return;
        }
        const cam = cameraRef.current;
        const currentWorldX = (e.clientX - viewportRect.left - cam.panX) / cam.zoom;
        const currentWorldY = (e.clientY - viewportRect.top - cam.panY) / cam.zoom;

        if (latest.type === 'marquee') {
          const moved = latest.moved || Math.hypot(dx, dy) >= 4;
          latest = { ...latest, currentWorldX, currentWorldY, moved };
          setDragState(latest);
          if (moved) {
            const minX = Math.min(latest.startWorldX, currentWorldX);
            const minY = Math.min(latest.startWorldY, currentWorldY);
            const maxX = Math.max(latest.startWorldX, currentWorldX);
            const maxY = Math.max(latest.startWorldY, currentWorldY);
            const hitIds = artboardsRef.current
              .filter(
                (a) =>
                  a.x <= maxX && a.x + a.width >= minX && a.y <= maxY && a.y + a.height >= minY,
              )
              .map((a) => a.id);
            if (latest.additive) {
              const merged = Array.from(new Set([...latest.initialSelected, ...hitIds]));
              setSelectedArtboardIds(merged);
            } else {
              setSelectedArtboardIds(hitIds);
            }
          }
        } else {
          latest = { ...latest, currentWorldX, currentWorldY };
          setDragState(latest);
        }
      } else if (latest.type === 'drag-section') {
        const worldDx = Math.round(dx / zoomRef.current);
        const worldDy = Math.round(dy / zoomRef.current);
        latest = { ...latest, dx: worldDx, dy: worldDy };
        setDragState(latest);
      } else if (latest.type === 'drag-text-note') {
        const worldDx = Math.round(dx / zoomRef.current);
        const worldDy = Math.round(dy / zoomRef.current);
        latest = { ...latest, dx: worldDx, dy: worldDy };
        setDragState(latest);
      }
    };

    const onPointerUp = () => {
      cleanup();
      setDragState(null);
      setSnapGuides([]);

      if (latest.type === 'pan') {
        setCamera({ ...cameraRef.current });
      } else if (latest.type === 'artboard' && (latest.dx !== 0 || latest.dy !== 0)) {
        const { initialPositions, dx: worldDx, dy: worldDy } = latest;
        const after: Record<string, { x: number; y: number }> = {};
        for (const [id, init] of Object.entries(initialPositions)) {
          after[id] = { x: init.x + worldDx, y: init.y + worldDy };
        }
        recordHistory({
          type: 'move',
          label: Object.keys(initialPositions).length === 1 ? 'Move screen' : 'Move screens',
          before: initialPositions,
          after,
        });
        setArtboards((prev) => prev.map((a) => (after[a.id] ? { ...a, ...after[a.id]! } : a)));
        void Promise.all(
          Object.entries(after).map(([id, pos]) => {
            markLocalMutation(id);
            return api.updateArtboardLayout(id, { x: pos.x, y: pos.y });
          }),
        );
      } else if (
        latest.type === 'resize' &&
        (latest.width !== latest.origWidth || latest.height !== latest.origHeight)
      ) {
        const { artboardId, width, height, origWidth, origHeight, origPreset } = latest;
        recordHistory({
          type: 'resize',
          label: 'Resize screen',
          artboardId,
          before: { width: origWidth, height: origHeight, viewportPreset: origPreset },
          after: { width, height, viewportPreset: origPreset },
        });
        markLocalMutation(artboardId);
        setArtboards((prev) =>
          prev.map((a) => (a.id === artboardId ? { ...a, width, height } : a)),
        );
        void api.updateArtboardLayout(artboardId, { width, height });
      } else if (latest.type === 'marquee' && !latest.moved && !latest.additive) {
        setSelectedArtboardIds([]);
      } else if (latest.type === 'draw-artboard') {
        const x = Math.round(Math.min(latest.startWorldX, latest.currentWorldX));
        const y = Math.round(Math.min(latest.startWorldY, latest.currentWorldY));
        const rawW = Math.round(Math.abs(latest.currentWorldX - latest.startWorldX));
        const rawH = Math.round(Math.abs(latest.currentWorldY - latest.startWorldY));
        const isClick = rawW < 24 && rawH < 24;
        const width = isClick ? VIEWPORT_WIDTHS.desktop : Math.max(240, rawW);
        const height = isClick ? 800 : Math.max(200, rawH);
        const preset: ViewportPreset =
          width <= 460 ? 'mobile' : width <= 900 ? 'tablet' : 'desktop';
        setToolMode('select');
        void createPresetArtboard(preset, { x, y, width, height });
      } else if (latest.type === 'draw-section') {
        const x = Math.round(Math.min(latest.startWorldX, latest.currentWorldX));
        const y = Math.round(Math.min(latest.startWorldY, latest.currentWorldY));
        const width = Math.max(
          240,
          Math.round(Math.abs(latest.currentWorldX - latest.startWorldX)),
        );
        const height = Math.max(
          200,
          Math.round(Math.abs(latest.currentWorldY - latest.startWorldY)),
        );
        const prevSections = boardMetaRef.current.sections;
        const nextSection: CanvasSection = {
          id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: `Section ${prevSections.length + 1}`,
          x,
          y,
          width,
          height,
          color: SECTION_COLORS[prevSections.length % SECTION_COLORS.length]!,
        };
        const nextSections = [...prevSections, nextSection];
        recordHistory({
          type: 'sections',
          label: `Create section "${nextSection.title}"`,
          before: prevSections,
          after: nextSections,
        });
        updateBoardMeta((prev) => ({ ...prev, sections: nextSections }));
        setToolMode('select');
      } else if (latest.type === 'drag-section' && (latest.dx !== 0 || latest.dy !== 0)) {
        const {
          sectionId,
          origSectionX,
          origSectionY,
          childOrigPositions,
          dx: worldDx,
          dy: worldDy,
        } = latest;
        const prevSections = boardMetaRef.current.sections;
        const nextSections = prevSections.map((s) =>
          s.id === sectionId ? { ...s, x: origSectionX + worldDx, y: origSectionY + worldDy } : s,
        );
        const afterChildren: Record<string, { x: number; y: number }> = {};
        for (const [id, init] of Object.entries(childOrigPositions)) {
          afterChildren[id] = { x: init.x + worldDx, y: init.y + worldDy };
        }
        recordHistory({
          type: 'move',
          label: 'Move section',
          before: childOrigPositions,
          after: afterChildren,
          sectionsBefore: prevSections,
          sectionsAfter: nextSections,
        });
        updateBoardMeta((prev) => ({ ...prev, sections: nextSections }));
        if (Object.keys(afterChildren).length > 0) {
          setArtboards((prev) =>
            prev.map((a) => (afterChildren[a.id] ? { ...a, ...afterChildren[a.id]! } : a)),
          );
          void Promise.all(
            Object.entries(afterChildren).map(([id, pos]) => {
              markLocalMutation(id);
              return api.updateArtboardLayout(id, pos);
            }),
          );
        }
      } else if (latest.type === 'drag-text-note' && (latest.dx !== 0 || latest.dy !== 0)) {
        const prevNotes = boardMetaRef.current.textNotes;
        const noteId = latest.noteId;
        const nextX = latest.origX + latest.dx;
        const nextY = latest.origY + latest.dy;
        const nextNotes = prevNotes.map((n) =>
          n.id === noteId ? { ...n, x: nextX, y: nextY } : n,
        );
        recordHistory({
          type: 'text-notes',
          label: 'Move text note',
          before: prevNotes,
          after: nextNotes,
        });
        updateBoardMeta((prev) => ({ ...prev, textNotes: nextNotes }));
      }
    };

    const cleanup = () => {
      document.body.classList.remove('oc-dragging');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setContextMenu(null);
    setShowPresetMenu(false);
    setActivePinCommentId(null);

    if (
      e.button === 1 ||
      (e.button === 0 && (isSpacePressedRef.current || toolModeRef.current === 'hand'))
    ) {
      e.preventDefault();
      beginDrag(
        {
          type: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          originX: cameraRef.current.panX,
          originY: cameraRef.current.panY,
          currentX: cameraRef.current.panX,
          currentY: cameraRef.current.panY,
        },
        e.currentTarget,
        e.pointerId,
      );
      return;
    }

    const target = e.target as HTMLElement;
    if (
      target.closest('[data-artboard-id]') ||
      target.closest('[data-section-id]') ||
      target.closest('[data-text-note-id]')
    ) {
      return;
    }

    setSelectedTextNoteId(null);
    setEditingTextNoteId(null);

    if (e.button !== 0 || !activeBoardIdRef.current) {
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const startWorldX = (e.clientX - rect.left - cameraRef.current.panX) / cameraRef.current.zoom;
    const startWorldY = (e.clientY - rect.top - cameraRef.current.panY) / cameraRef.current.zoom;

    if (toolModeRef.current === 'edit') {
      e.preventDefault();
      addTextNoteAt(startWorldX, startWorldY);
      setToolMode('select');
      return;
    }

    if (toolModeRef.current === 'artboard') {
      beginDrag(
        {
          type: 'draw-artboard',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWorldX,
          startWorldY,
          currentWorldX: startWorldX,
          currentWorldY: startWorldY,
        },
        e.currentTarget,
        e.pointerId,
      );
      return;
    }

    if (toolModeRef.current === 'section') {
      beginDrag(
        {
          type: 'draw-section',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWorldX,
          startWorldY,
          currentWorldX: startWorldX,
          currentWorldY: startWorldY,
        },
        e.currentTarget,
        e.pointerId,
      );
      return;
    }

    beginDrag(
      {
        type: 'marquee',
        additive: e.shiftKey,
        initialSelected: selectedArtboardIdsRef.current,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX,
        startWorldY,
        currentWorldX: startWorldX,
        currentWorldY: startWorldY,
        moved: false,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  const handleStartArtboardDrag = (artboard: Artboard, e: ReactPointerEvent<HTMLDivElement>) => {
    setContextMenu(null);
    setShowPresetMenu(false);
    setActivePinCommentId(null);

    if (
      e.button === 1 ||
      (e.button === 0 && (isSpacePressedRef.current || toolModeRef.current === 'hand'))
    ) {
      e.preventDefault();
      e.stopPropagation();
      beginDrag(
        {
          type: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          originX: cameraRef.current.panX,
          originY: cameraRef.current.panY,
          currentX: cameraRef.current.panX,
          currentY: cameraRef.current.panY,
        },
        e.currentTarget,
        e.pointerId,
      );
      return;
    }

    if (e.button !== 0) {
      return;
    }

    if (toolModeRef.current === 'artboard' || toolModeRef.current === 'section') {
      const viewportRect = canvasViewportRef.current?.getBoundingClientRect();
      if (!viewportRect) {
        return;
      }
      e.stopPropagation();
      const startWorldX =
        (e.clientX - viewportRect.left - cameraRef.current.panX) / cameraRef.current.zoom;
      const startWorldY =
        (e.clientY - viewportRect.top - cameraRef.current.panY) / cameraRef.current.zoom;
      beginDrag(
        {
          type: toolModeRef.current === 'artboard' ? 'draw-artboard' : 'draw-section',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWorldX,
          startWorldY,
          currentWorldX: startWorldX,
          currentWorldY: startWorldY,
        },
        e.currentTarget,
        e.pointerId,
      );
      return;
    }

    e.stopPropagation();

    const currentSelected = selectedArtboardIdsRef.current;
    let nextSelected: string[];
    if (e.shiftKey) {
      nextSelected = currentSelected.includes(artboard.id)
        ? currentSelected.filter((id) => id !== artboard.id)
        : [...currentSelected, artboard.id];
    } else if (currentSelected.includes(artboard.id)) {
      nextSelected = currentSelected;
    } else {
      nextSelected = [artboard.id];
    }
    setSelectedArtboardIds(nextSelected);

    if (!nextSelected.includes(artboard.id)) {
      return;
    }

    const locked = new Set(boardMetaRef.current.lockedIds);
    if (locked.has(artboard.id)) {
      return;
    }

    const initialPositions: Record<string, { x: number; y: number }> = {};
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const a of artboardsRef.current) {
      if (nextSelected.includes(a.id) && !locked.has(a.id)) {
        initialPositions[a.id] = { x: a.x, y: a.y };
        minX = Math.min(minX, a.x);
        minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x + a.width);
        maxY = Math.max(maxY, a.y + a.height);
      }
    }
    if (Object.keys(initialPositions).length === 0) {
      return;
    }

    beginDrag(
      {
        type: 'artboard',
        startClientX: e.clientX,
        startClientY: e.clientY,
        initialPositions,
        groupOriginBox: {
          x: minX,
          y: minY,
          width: Math.max(1, maxX - minX),
          height: Math.max(1, maxY - minY),
        },
        dx: 0,
        dy: 0,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  const handleStartResize = (
    artboard: Artboard,
    edge: 'e' | 's' | 'se',
    e: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (e.button !== 0 || boardMetaRef.current.lockedIds.includes(artboard.id)) {
      return;
    }
    e.stopPropagation();
    beginDrag(
      {
        type: 'resize',
        artboardId: artboard.id,
        edge,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origWidth: artboard.width,
        origHeight: artboard.height,
        origPreset: artboard.viewportPreset,
        width: artboard.width,
        height: artboard.height,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  const handleStartSectionDrag = (section: CanvasSection, e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isSpacePressedRef.current || toolModeRef.current === 'hand') {
      return;
    }
    e.stopPropagation();
    const locked = new Set(boardMetaRef.current.lockedIds);
    const childOrigPositions: Record<string, { x: number; y: number }> = {};
    for (const a of artboardsRef.current) {
      if (locked.has(a.id)) {
        continue;
      }
      const cx = a.x + a.width / 2;
      const cy = a.y + a.height / 2;
      if (
        cx >= section.x &&
        cx <= section.x + section.width &&
        cy >= section.y &&
        cy <= section.y + section.height
      ) {
        childOrigPositions[a.id] = { x: a.x, y: a.y };
      }
    }
    beginDrag(
      {
        type: 'drag-section',
        sectionId: section.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origSectionX: section.x,
        origSectionY: section.y,
        childOrigPositions,
        dx: 0,
        dy: 0,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  const handleRenameArtboardTitle = useCallback(
    async (artboardId: string, newTitle: string) => {
      const existing = artboardsRef.current.find((a) => a.id === artboardId);
      if (!existing || existing.title === newTitle) {
        return;
      }
      markLocalMutation(artboardId);
      const updated = await api.updateArtboard(artboardId, { title: newTitle });
      setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      recordHistory({
        type: 'rename',
        label: `Rename "${existing.title}"`,
        artboardId,
        beforeTitle: existing.title,
        afterTitle: newTitle,
      });
    },
    [markLocalMutation, recordHistory],
  );

  const openArtboardContextMenu = useCallback(
    (artboard: Artboard, e: ReactMouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const targetIds = selectedArtboardIdsRef.current.includes(artboard.id)
        ? selectedArtboardIdsRef.current
        : [artboard.id];
      if (!selectedArtboardIdsRef.current.includes(artboard.id)) {
        setSelectedArtboardIds([artboard.id]);
      }
      const targets = artboardsRef.current.filter((a) => targetIds.includes(a.id));
      const allLocked = targets.every((a) => boardMetaRef.current.lockedIds.includes(a.id));

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          {
            id: 'ctx-single',
            label: 'Open Single View',
            icon: <Maximize2 className="w-3.5 h-3.5" />,
            onSelect: () => setSingleViewArtboardId(artboard.id),
          },
          {
            id: 'ctx-anim',
            label: isArtboardAnimating(artboard.id) ? 'Pause animations' : 'Play animations',
            icon: isArtboardAnimating(artboard.id) ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            ),
            onSelect: () => {
              if (globalPlayAnimationsRef.current) {
                setGlobalPlayAnimations(false);
                setPlayingAnimationIds((prev) => prev.filter((id) => !targetIds.includes(id)));
                return;
              }
              const allPlaying = targetIds.every((id) =>
                playingAnimationIdsRef.current.includes(id),
              );
              setPlayingAnimationIds((prev) =>
                allPlaying
                  ? prev.filter((id) => !targetIds.includes(id))
                  : Array.from(new Set([...prev, ...targetIds])),
              );
            },
          },
          { type: 'separator', id: 'ctx-sep-1' },
          {
            id: 'ctx-cut',
            label: 'Cut',
            shortcut: '⌘X',
            icon: <Scissors className="w-3.5 h-3.5" />,
            disabled: allLocked,
            onSelect: () => {
              const locked = new Set(boardMetaRef.current.lockedIds);
              const unlocked = targets.filter((a) => !locked.has(a.id));
              if (unlocked.length > 0) {
                setClipboardSnapshots(unlocked.map(snapshotArtboard));
                void executeDeleteArtboards(unlocked);
              }
            },
          },
          {
            id: 'ctx-copy',
            label: 'Copy',
            shortcut: '⌘C',
            icon: <Copy className="w-3.5 h-3.5" />,
            onSelect: () => {
              setClipboardSnapshots(targets.map(snapshotArtboard));
              showToast(`Copied ${targets.length} ${targets.length === 1 ? 'screen' : 'screens'}`);
            },
          },
          {
            id: 'ctx-paste',
            label: 'Paste',
            shortcut: '⌘V',
            icon: <Clipboard className="w-3.5 h-3.5" />,
            disabled: clipboardRef.current.length === 0,
            onSelect: () => {
              void duplicateSnapshots(clipboardRef.current);
            },
          },
          {
            id: 'ctx-dup',
            label: 'Duplicate',
            shortcut: '⌘D',
            icon: <CopyPlus className="w-3.5 h-3.5" />,
            onSelect: () => {
              void duplicateSnapshots(targets.map(snapshotArtboard));
            },
          },
          {
            id: 'ctx-lock',
            label: allLocked ? 'Unlock' : 'Lock',
            shortcut: '⌘L',
            icon: allLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />,
            onSelect: () => toggleLockArtboards(targetIds),
          },
          { type: 'separator', id: 'ctx-sep-2' },
          {
            id: 'ctx-html',
            label: 'Download HTML',
            icon: <Download className="w-3.5 h-3.5" />,
            onSelect: () => {
              const a = document.createElement('a');
              a.href = `/api/artboards/${encodeURIComponent(artboard.id)}/export.html`;
              a.download = `${slugFileBase(artboard.title)}.html`;
              document.body.appendChild(a);
              a.click();
              a.remove();
            },
          },
          {
            id: 'ctx-png',
            label: 'Download PNG',
            icon: <ImageIcon className="w-3.5 h-3.5" />,
            onSelect: () => void exportArtboardPng(artboard, false),
          },
          {
            id: 'ctx-copy-png',
            label: 'Copy PNG',
            icon: <ClipboardCopy className="w-3.5 h-3.5" />,
            onSelect: () => void exportArtboardPng(artboard, true),
          },
          {
            id: 'ctx-prompt',
            label: 'Copy agent prompt',
            icon: <ClipboardCopy className="w-3.5 h-3.5" />,
            onSelect: () => void handleCopyFeedbackPrompt(targetIds),
          },
          {
            id: 'ctx-history',
            label: 'Version history',
            icon: <History className="w-3.5 h-3.5" />,
            onSelect: () => {
              setHistoryArtboardId(artboard.id);
              setRightDrawer('history');
              void loadVersions(artboard.id);
            },
          },
          { type: 'separator', id: 'ctx-sep-3' },
          {
            id: 'ctx-delete',
            label: 'Delete',
            shortcut: '⌫',
            icon: <Trash2 className="w-3.5 h-3.5" />,
            danger: true,
            disabled: allLocked,
            onSelect: () => requestDeleteArtboards(targets),
          },
        ],
      });
    },
    [
      duplicateSnapshots,
      executeDeleteArtboards,
      exportArtboardPng,
      handleCopyFeedbackPrompt,
      isArtboardAnimating,
      loadVersions,
      requestDeleteArtboards,
      showToast,
      toggleLockArtboards,
    ],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: cameraRef is a stable React ref returned by useCamera
  const handleCanvasContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!activeBoardIdRef.current) {
        return;
      }
      const target = e.target as HTMLElement;
      if (target.closest('[data-artboard-id]') || target.closest('[data-text-note-id]')) {
        return;
      }
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const worldX = Math.round(
        (e.clientX - rect.left - cameraRef.current.panX) / cameraRef.current.zoom,
      );
      const worldY = Math.round(
        (e.clientY - rect.top - cameraRef.current.panY) / cameraRef.current.zoom,
      );

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        entries: [
          {
            id: 'canvas-new-artboard',
            label: 'New blank artboard here',
            shortcut: 'A',
            icon: <SquarePlus className="w-3.5 h-3.5" />,
            onSelect: () => void createPresetArtboard('desktop', { x: worldX, y: worldY }),
          },
          {
            id: 'canvas-new-text',
            label: 'Add text label here',
            shortcut: 'T',
            icon: <Type className="w-3.5 h-3.5" />,
            onSelect: () => addTextNoteAt(worldX, worldY),
          },
          {
            id: 'canvas-paste',
            label: 'Paste',
            shortcut: '⌘V',
            icon: <Clipboard className="w-3.5 h-3.5" />,
            disabled: clipboardRef.current.length === 0,
            onSelect: () => void duplicateSnapshots(clipboardRef.current),
          },
          { type: 'separator', id: 'canvas-sep-1' },
          {
            id: 'canvas-link',
            label: 'Copy link to board',
            shortcut: '⌥⌘L',
            icon: <Link2 className="w-3.5 h-3.5" />,
            onSelect: () => void handleCopyBoardLink(),
          },
          {
            id: 'canvas-fit',
            label: 'Fit artboards',
            shortcut: '⇧1',
            icon: <Scan className="w-3.5 h-3.5" />,
            disabled: artboardsRef.current.length === 0,
            onSelect: () => fitArtboards(artboardsRef.current, true),
          },
          {
            id: 'canvas-reset-zoom',
            label: 'Reset zoom (100%)',
            shortcut: '⌘0',
            icon: <RotateCcw className="w-3.5 h-3.5" />,
            onSelect: () => animateCameraTo({ panX: 32, panY: 32, zoom: 1 }, 200),
          },
          { type: 'separator', id: 'canvas-sep-2' },
          {
            id: 'canvas-shortcuts',
            label: 'Keyboard shortcuts',
            shortcut: '?',
            icon: <Keyboard className="w-3.5 h-3.5" />,
            onSelect: () => setShowShortcutsModal(true),
          },
        ],
      });
    },
    [
      addTextNoteAt,
      animateCameraTo,
      createPresetArtboard,
      duplicateSnapshots,
      fitArtboards,
      handleCopyBoardLink,
    ],
  );

  const handleCreateBoard = async (name: string) => {
    const created = await api.createBoard({ name });
    await loadBoards(created.id);
  };

  const handleRenameBoard = async (boardId: string, name: string) => {
    await api.updateBoard(boardId, { name });
    await loadBoards(boardId);
  };

  const handleRequestDeleteBoard = async (boardId: string) => {
    const board = boards.find((b) => b.id === boardId);
    if (!board) {
      return;
    }
    setConfirmDelete({ type: 'board', board });
  };

  const handleChangeViewport = async (artboardId: string, preset: ViewportPreset) => {
    const existing = artboardsRef.current.find((a) => a.id === artboardId);
    markLocalMutation(artboardId);
    const updated = await api.updateArtboardLayout(artboardId, { viewportPreset: preset });
    setArtboards((prev) => prev.map((a) => (a.id === artboardId ? updated : a)));
    if (existing) {
      recordHistory({
        type: 'resize',
        label: `Viewport ${preset} on ${updated.title}`,
        artboardId,
        before: {
          width: existing.width,
          height: existing.height,
          viewportPreset: existing.viewportPreset,
        },
        after: {
          width: updated.width,
          height: updated.height,
          viewportPreset: updated.viewportPreset,
        },
      });
    }
  };

  const handleToggleCompare = (artboardId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(artboardId)) {
        return prev.filter((id) => id !== artboardId);
      }
      if (prev.length >= 2) {
        return [prev[1]!, artboardId];
      }
      return [...prev, artboardId];
    });
  };

  const handleOpenHistory = (artboard: Artboard) => {
    setHistoryArtboardId(artboard.id);
    setRightDrawer('history');
    void loadVersions(artboard.id);
  };

  const handlePreviewTokens = (artboardId: string, artboardTokensCss: string) => {
    const iframeEl = iframeRefs.current.get(artboardId);
    iframeEl?.contentWindow?.postMessage(
      { type: 'oc:preview-tokens', layer: 'artboard', css: artboardTokensCss },
      '*',
    );
  };

  const handleRevertVersion = async (artboardId: string, versionId: string) => {
    const existing = artboardsRef.current.find((a) => a.id === artboardId);
    markLocalMutation(artboardId);
    const reverted = await api.revertArtboardVersion(artboardId, versionId);
    setArtboards((prev) => prev.map((a) => (a.id === artboardId ? reverted : a)));
    if (existing && existing.currentVersionId !== reverted.currentVersionId) {
      recordHistory({
        type: 'version',
        label: `Revert ${reverted.title}`,
        artboardId,
        beforeVersionId: existing.currentVersionId,
        afterVersionId: reverted.currentVersionId,
      });
    }
    setRuntimeErrors((prev) => {
      const next = { ...prev };
      delete next[artboardId];
      return next;
    });
    if (historyArtboardId === artboardId) {
      await loadVersions(artboardId);
    }
  };

  const handleRevertPrevious = async (artboard: Artboard) => {
    const versions = await api.listArtboardVersions(artboard.id);
    const previous = [...versions].reverse().find((v) => v.id !== artboard.currentVersionId);
    if (!previous) {
      return;
    }
    await handleRevertVersion(artboard.id, previous.id);
  };

  const handleDeleteArtboardSingle = (artboardId: string) => {
    const target = artboardsRef.current.find((a) => a.id === artboardId);
    if (target) {
      requestDeleteArtboards([target]);
    }
  };

  const displayedArtboards = useMemo(() => {
    if (dragState?.type === 'artboard') {
      return artboards.map((a) => {
        const init = dragState.initialPositions[a.id];
        return init ? { ...a, x: init.x + dragState.dx, y: init.y + dragState.dy } : a;
      });
    }
    if (dragState?.type === 'resize') {
      return artboards.map((a) =>
        a.id === dragState.artboardId
          ? { ...a, width: dragState.width, height: dragState.height }
          : a,
      );
    }
    if (dragState?.type === 'drag-section') {
      return artboards.map((a) => {
        const init = dragState.childOrigPositions[a.id];
        return init ? { ...a, x: init.x + dragState.dx, y: init.y + dragState.dy } : a;
      });
    }
    return artboards;
  }, [artboards, dragState]);

  const displayedSections = useMemo(() => {
    if (dragState?.type === 'drag-section') {
      return boardMeta.sections.map((s) =>
        s.id === dragState.sectionId
          ? {
              ...s,
              x: dragState.origSectionX + dragState.dx,
              y: dragState.origSectionY + dragState.dy,
            }
          : s,
      );
    }
    return boardMeta.sections;
  }, [boardMeta.sections, dragState]);

  const displayedTextNotes = useMemo(() => {
    if (dragState?.type === 'drag-text-note') {
      return boardMeta.textNotes.map((n) =>
        n.id === dragState.noteId
          ? {
              ...n,
              x: dragState.origX + dragState.dx,
              y: dragState.origY + dragState.dy,
            }
          : n,
      );
    }
    return boardMeta.textNotes;
  }, [boardMeta.textNotes, dragState]);

  const selectedDisplayedArtboards = useMemo(
    () => displayedArtboards.filter((a) => selectedArtboardIds.includes(a.id)),
    [displayedArtboards, selectedArtboardIds],
  );

  const selectionGroupBox = useMemo(() => {
    if (selectedDisplayedArtboards.length === 0) {
      return null;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const a of selectedDisplayedArtboards) {
      minX = Math.min(minX, a.x);
      minY = Math.min(minY, a.y);
      maxX = Math.max(maxX, a.x + a.width);
      maxY = Math.max(maxY, a.y + a.height);
    }
    return {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }, [selectedDisplayedArtboards]);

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

  const commandPaletteActions = useMemo<CommandPaletteAction[]>(() => {
    const list: CommandPaletteAction[] = [];

    for (const a of artboards) {
      list.push({
        id: `art-${a.id}`,
        group: 'Jump to screen',
        label: a.title,
        hint: `${a.width}×${a.height}`,
        onRun: () => {
          setSelectedArtboardIds([a.id]);
          fitArtboards([a], true);
        },
      });
    }

    for (const b of boards) {
      list.push({
        id: `board-${b.id}`,
        group: 'Switch board',
        label: b.name,
        onRun: () => setActiveBoardId(b.id),
      });
    }

    list.push(
      {
        id: 'act-fit',
        group: 'View',
        label: 'Fit all artboards',
        shortcut: '⇧1',
        onRun: () => fitArtboards(artboards, true),
      },
      {
        id: 'act-reset',
        group: 'View',
        label: 'Reset zoom (100%)',
        shortcut: '⌘0',
        onRun: () => animateCameraTo({ panX: 32, panY: 32, zoom: 1 }, 200),
      },
      {
        id: 'act-new-desktop',
        group: 'Create',
        label: 'New blank Desktop artboard',
        shortcut: 'A',
        onRun: () => void createPresetArtboard('desktop'),
      },
      {
        id: 'act-new-mobile',
        group: 'Create',
        label: 'New blank Mobile artboard',
        onRun: () => void createPresetArtboard('mobile'),
      },
      {
        id: 'act-comments',
        group: 'Panels',
        label: 'Open All Comments',
        onRun: () => setRightDrawer('comments'),
      },
      {
        id: 'act-tweaks',
        group: 'Panels',
        label: 'Open Tweaks Panel',
        onRun: () => setRightDrawer('tweaks'),
      },
      {
        id: 'act-design-system',
        group: 'Panels',
        label: 'Open Design System',
        onRun: () => setRightDrawer('design-system'),
      },
      {
        id: 'act-connect',
        group: 'Panels',
        label: 'Connect Agent (MCP)',
        onRun: () => setRightDrawer('connect-agent'),
      },
      {
        id: 'act-shortcuts',
        group: 'Help',
        label: 'Keyboard shortcuts',
        shortcut: '?',
        onRun: () => setShowShortcutsModal(true),
      },
    );

    return list;
  }, [animateCameraTo, artboards, boards, createPresetArtboard, fitArtboards]);

  const vendorBaseUrl = window.location.origin;
  const dockShifted = rightDrawer !== null;
  const liveCam = cameraRef.current;
  const invZoom = 1 / Math.max(liveCam.zoom, 0.1);

  return (
    <div
      className="h-screen w-screen flex overflow-hidden"
      style={{ background: '#100e0c', color: 'var(--oc-ink)' }}
    >
      <Sidebar
        boards={boards}
        activeBoardId={activeBoardId}
        onSelectBoard={setActiveBoardId}
        onCreateBoard={handleCreateBoard}
        onRenameBoard={handleRenameBoard}
        onDeleteBoard={handleRequestDeleteBoard}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        <header
          className="h-10 px-3 flex items-center justify-between shrink-0 gap-2"
          style={{ borderBottom: '1px solid var(--oc-hair)' }}
        >
          <div className="flex items-center gap-2 min-w-0 text-[13px]">
            <h2 data-testid="active-board-title" className="font-medium truncate">
              {activeBoard ? activeBoard.name : 'No board selected'}
            </h2>
            {activeBoard && (
              <span className="text-[12px] shrink-0" style={{ color: 'var(--oc-mute)' }}>
                {artboards.length} {artboards.length === 1 ? 'artboard' : 'artboards'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] font-mono mr-1" style={{ color: 'var(--oc-mute)' }}>
              {window.location.host}
            </span>
            <button
              type="button"
              aria-label="Undo"
              title="Undo (⌘Z)"
              disabled={historyStack.past.length === 0}
              onClick={() => void performUndo()}
              className="w-7 h-7 rounded-md flex items-center justify-center disabled:opacity-30 cursor-pointer hover:bg-white/5"
              style={{ color: 'var(--oc-dock-mute)' }}
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Redo"
              title="Redo (⇧⌘Z)"
              disabled={historyStack.future.length === 0}
              onClick={() => void performRedo()}
              className="w-7 h-7 rounded-md flex items-center justify-center disabled:opacity-30 cursor-pointer hover:bg-white/5"
              style={{ color: 'var(--oc-dock-mute)' }}
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Command Palette"
              title="Command Palette (⌘K)"
              onClick={() => setShowCommandPalette(true)}
              className="h-7 px-2 rounded-md inline-flex items-center gap-1 text-[11px] border cursor-pointer hover:bg-white/5"
              style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
            >
              <Search className="w-3 h-3" />
              <span className="font-mono text-[10px]">⌘K</span>
            </button>
            <button
              type="button"
              aria-label="Keyboard Shortcuts"
              title="Keyboard Shortcuts (?)"
              onClick={() => setShowShortcutsModal(true)}
              className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer hover:bg-white/5"
              style={{ color: 'var(--oc-mute)' }}
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Connect Agent"
              onClick={() =>
                setRightDrawer((curr) => (curr === 'connect-agent' ? null : 'connect-agent'))
              }
              className="w-8 h-8 rounded-md flex items-center justify-center cursor-pointer"
              style={{
                color: rightDrawer === 'connect-agent' ? 'var(--oc-brand)' : 'var(--oc-mute)',
              }}
            >
              <Plug className="w-4 h-4" />
            </button>
            {activeBoard && (
              <button
                type="button"
                aria-label={copiedPrompt ? 'Copied!' : 'Copy Feedback Prompt'}
                onClick={() => void handleCopyFeedbackPrompt()}
                className="inline-flex items-center gap-1.5 h-8 rounded-md px-2.5 text-[12px] font-medium text-white cursor-pointer"
                style={{ background: 'var(--oc-brand)' }}
              >
                {copiedPrompt ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <ClipboardCopy className="w-3.5 h-3.5" />
                )}
                {copiedPrompt ? 'Copied!' : 'Copy feedback'}
              </button>
            )}
          </div>
        </header>

        <div className="flex-1 flex min-h-0 relative">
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
            {inlineEditWarning && (
              <div
                data-testid="inline-edit-warning"
                role="alert"
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-md border border-amber-500/50 bg-amber-950/95 px-3 py-2 text-xs text-amber-100 shadow-lg"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{inlineEditWarning}</span>
                <button
                  type="button"
                  aria-label="Dismiss warning"
                  onClick={() => setInlineEditWarning(null)}
                  className="p-0.5 text-amber-300 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {toastMessage && (
              <div
                data-testid="canvas-toast"
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute bottom-20 left-5 z-30 oc-dock px-3 py-2 flex items-center gap-2.5 text-xs"
                style={{ color: 'var(--oc-ink)' }}
              >
                <span>{toastMessage.text}</span>
                {toastMessage.actionLabel && toastMessage.artboardId && (
                  <button
                    type="button"
                    onClick={() => {
                      const target =
                        artboardsRef.current.find((a) => a.id === toastMessage.artboardId) ??
                        toastMessage.artboard;
                      if (target) {
                        setSelectedArtboardIds([target.id]);
                        fitArtboards([target], true);
                      }
                      setToastMessage(null);
                    }}
                    className="px-2 py-0.5 rounded font-medium text-white cursor-pointer"
                    style={{ background: 'var(--oc-brand)' }}
                  >
                    {toastMessage.actionLabel}
                  </button>
                )}
              </div>
            )}

            {!activeBoard ? (
              <div className="h-full w-full flex items-center justify-center text-sm text-slate-400">
                Create or select a board in the sidebar to begin.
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
                {displayedSections.map((section) => (
                  <div
                    key={section.id}
                    data-section-id={section.id}
                    data-testid={`canvas-section-${section.id}`}
                    style={{
                      left: `${section.x}px`,
                      top: `${section.y}px`,
                      width: `${section.width}px`,
                      height: `${section.height}px`,
                      borderColor: section.color,
                      background: `${section.color}10`,
                      borderWidth: `${Math.max(1, invZoom)}px`,
                    }}
                    className="group/sec absolute rounded-2xl border pointer-events-none"
                  >
                    <div
                      onPointerDown={(e) => handleStartSectionDrag(section, e)}
                      className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-tl-xl rounded-br-lg text-xs font-medium cursor-grab active:cursor-grabbing"
                      style={{
                        background: `${section.color}28`,
                        color: 'var(--oc-ink)',
                        transform: `scale(${liveCam.zoom < 0.65 ? Math.min(2.2, 0.65 / Math.max(liveCam.zoom, 0.1)) : 1})`,
                        transformOrigin: 'top left',
                      }}
                    >
                      {editingSectionId === section.id ? (
                        <input
                          type="text"
                          autoFocus
                          value={sectionDraftTitle}
                          onPointerDown={(e) => e.stopPropagation()}
                          onChange={(e) => setSectionDraftTitle(e.target.value)}
                          onBlur={() => {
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
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              (e.target as HTMLInputElement).blur();
                            } else if (e.key === 'Escape') {
                              setEditingSectionId(null);
                            }
                          }}
                          className="bg-black/40 border border-white/20 rounded px-1 text-xs focus:outline-none"
                        />
                      ) : (
                        <span
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setSectionDraftTitle(section.title);
                            setEditingSectionId(section.id);
                          }}
                        >
                          {section.title}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`Delete section ${section.title}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => {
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
                        className="opacity-0 group-hover/sec:opacity-100 p-0.5 rounded hover:bg-black/30 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}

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
                      openComments={openCommentsByArtboard[artboard.id] ?? EMPTY_COMMENTS}
                      pinPositions={pinPositionsByArtboard[artboard.id] ?? EMPTY_PIN_POSITIONS}
                      activePinCommentId={activePinCommentId}
                      highlightedCommentId={highlightedCommentId}
                      runtimeError={runtimeErrors[artboard.id]}
                      registerIframe={registerIframe}
                      onStartDrag={handleStartArtboardDrag}
                      onStartResize={handleStartResize}
                      onRenameTitle={handleRenameArtboardTitle}
                      onContextMenu={openArtboardContextMenu}
                      onOpenSingleView={handleOpenSingleView}
                      onToggleCompare={handleToggleCompare}
                      onOpenHistory={handleOpenHistory}
                      onRevertPrevious={handleRevertPrevious}
                      onDelete={handleDeleteArtboardSingle}
                      onSelectPin={handleSelectPin}
                    />
                  );
                })}

                {displayedTextNotes.map((note) => {
                  const isSelected = selectedTextNoteId === note.id;
                  const isEditing = editingTextNoteId === note.id;
                  const commitTextChange = (nextText: string) => {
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
                  };

                  return (
                    <div
                      key={note.id}
                      data-text-note-id={note.id}
                      data-testid={`canvas-text-note-${note.id}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedArtboardIds([]);
                        setSelectedTextNoteId(note.id);
                        if (isEditing || e.button !== 0) {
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
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setSelectedTextNoteId(note.id);
                        setEditingTextNoteId(note.id);
                      }}
                      style={{
                        left: `${note.x}px`,
                        top: `${note.y}px`,
                        minWidth: '90px',
                        maxWidth: '520px',
                      }}
                      className={`absolute rounded-lg px-2.5 py-1.5 select-none ${
                        isEditing ? 'cursor-text' : 'cursor-grab active:cursor-grabbing'
                      }`}
                    >
                      {isSelected && !isEditing && (
                        <div
                          onPointerDown={(e) => e.stopPropagation()}
                          style={{
                            transform: `scale(${invZoom})`,
                            transformOrigin: 'bottom left',
                            background: '#1c1916',
                            border: '1px solid var(--oc-dock-line)',
                          }}
                          className="absolute -top-9 left-0 flex items-center gap-1 rounded-lg px-1.5 py-1 shadow-xl z-20"
                        >
                          {([16, 24, 36] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              aria-label={`Text size ${sz}`}
                              onClick={() => {
                                const before = boardMetaRef.current.textNotes;
                                const after = before.map((n) =>
                                  n.id === note.id ? { ...n, fontSize: sz } : n,
                                );
                                recordHistory({
                                  type: 'text-notes',
                                  label: 'Resize text note',
                                  before,
                                  after,
                                });
                                updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                              }}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                                note.fontSize === sz
                                  ? 'bg-white/20 text-white'
                                  : 'text-stone-400 hover:text-white'
                              }`}
                            >
                              {sz === 16 ? 'S' : sz === 24 ? 'M' : 'L'}
                            </button>
                          ))}
                          <span className="w-px h-3.5 bg-white/15 mx-0.5" />
                          {TEXT_NOTE_COLORS.map((col) => (
                            <button
                              key={col}
                              type="button"
                              aria-label={`Text color ${col}`}
                              onClick={() => {
                                const before = boardMetaRef.current.textNotes;
                                const after = before.map((n) =>
                                  n.id === note.id ? { ...n, color: col } : n,
                                );
                                recordHistory({
                                  type: 'text-notes',
                                  label: 'Color text note',
                                  before,
                                  after,
                                });
                                updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                              }}
                              className="w-3.5 h-3.5 rounded-full cursor-pointer border border-white/25"
                              style={{
                                background: col,
                                outline: note.color === col ? '2px solid #fff' : 'none',
                              }}
                            />
                          ))}
                          <span className="w-px h-3.5 bg-white/15 mx-0.5" />
                          <button
                            type="button"
                            aria-label="Delete text note"
                            onClick={() => {
                              const before = boardMetaRef.current.textNotes;
                              const after = before.filter((n) => n.id !== note.id);
                              recordHistory({
                                type: 'text-notes',
                                label: 'Delete text note',
                                before,
                                after,
                              });
                              updateBoardMeta((prev) => ({ ...prev, textNotes: after }));
                              setSelectedTextNoteId(null);
                            }}
                            className="p-0.5 text-rose-400 hover:text-rose-200 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      {isEditing ? (
                        <textarea
                          autoFocus
                          defaultValue={note.text}
                          rows={Math.max(1, note.text.split('\n').length)}
                          onPointerDown={(e) => e.stopPropagation()}
                          onFocus={(e) => e.currentTarget.select()}
                          onBlur={(e) => commitTextChange(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              setEditingTextNoteId(null);
                            } else if (
                              e.key === 'Enter' &&
                              (e.metaKey || e.ctrlKey || !e.shiftKey)
                            ) {
                              e.preventDefault();
                              e.stopPropagation();
                              e.currentTarget.blur();
                            }
                          }}
                          style={{
                            fontSize: `${note.fontSize}px`,
                            lineHeight: 1.25,
                            color: note.color,
                            minWidth: '160px',
                          }}
                          className="bg-black/50 border border-[var(--oc-accent)] rounded-md px-2 py-1 font-medium focus:outline-none resize"
                        />
                      ) : (
                        <div
                          style={{
                            fontSize: `${note.fontSize}px`,
                            lineHeight: 1.25,
                            color: note.color,
                            outline: isSelected
                              ? `${Math.max(1.5, 1.5 * invZoom)}px solid var(--oc-accent)`
                              : 'none',
                            outlineOffset: '3px',
                          }}
                          className="whitespace-pre-wrap font-medium rounded-sm"
                        >
                          {note.text}
                        </div>
                      )}
                    </div>
                  );
                })}

                {selectedDisplayedArtboards.length > 1 && selectionGroupBox && (
                  <div
                    data-testid="multi-selection-box"
                    className="pointer-events-none absolute rounded-xl"
                    style={{
                      left: `${selectionGroupBox.x - 10}px`,
                      top: `${selectionGroupBox.y - 10}px`,
                      width: `${selectionGroupBox.width + 20}px`,
                      height: `${selectionGroupBox.height + 20}px`,
                      border: `${Math.max(1.5, 1.5 * invZoom)}px dashed var(--oc-accent)`,
                    }}
                  />
                )}

                {snapGuides.map((g) =>
                  g.axis === 'x' ? (
                    <div
                      key={`gx-${g.pos}-${g.start}-${g.end}`}
                      className="pointer-events-none absolute"
                      style={{
                        left: `${g.pos}px`,
                        top: `${g.start}px`,
                        width: `${Math.max(1, invZoom)}px`,
                        height: `${Math.max(1, g.end - g.start)}px`,
                        background: 'var(--oc-brand)',
                      }}
                    />
                  ) : (
                    <div
                      key={`gy-${g.pos}-${g.start}-${g.end}`}
                      className="pointer-events-none absolute"
                      style={{
                        left: `${g.start}px`,
                        top: `${g.pos}px`,
                        width: `${Math.max(1, g.end - g.start)}px`,
                        height: `${Math.max(1, invZoom)}px`,
                        background: 'var(--oc-brand)',
                      }}
                    />
                  ),
                )}

                {dragState?.type === 'marquee' && dragState.moved && (
                  <div
                    data-testid="marquee-selection-box"
                    className="pointer-events-none absolute border border-[var(--oc-accent)] bg-[var(--oc-accent)]/15 rounded-sm"
                    style={{
                      left: `${Math.min(dragState.startWorldX, dragState.currentWorldX)}px`,
                      top: `${Math.min(dragState.startWorldY, dragState.currentWorldY)}px`,
                      width: `${Math.abs(dragState.currentWorldX - dragState.startWorldX)}px`,
                      height: `${Math.abs(dragState.currentWorldY - dragState.startWorldY)}px`,
                      borderWidth: `${Math.max(1, invZoom)}px`,
                    }}
                  />
                )}

                {(dragState?.type === 'draw-artboard' || dragState?.type === 'draw-section') && (
                  <div
                    data-testid={
                      dragState.type === 'draw-artboard'
                        ? 'draw-artboard-preview'
                        : 'draw-section-preview'
                    }
                    className="pointer-events-none absolute rounded-xl"
                    style={{
                      left: `${Math.min(dragState.startWorldX, dragState.currentWorldX)}px`,
                      top: `${Math.min(dragState.startWorldY, dragState.currentWorldY)}px`,
                      width: `${Math.max(2, Math.abs(dragState.currentWorldX - dragState.startWorldX))}px`,
                      height: `${Math.max(2, Math.abs(dragState.currentWorldY - dragState.startWorldY))}px`,
                      border: `${Math.max(1.5, 2 * invZoom)}px dashed ${
                        dragState.type === 'draw-artboard' ? 'var(--oc-accent)' : '#10b981'
                      }`,
                      background:
                        dragState.type === 'draw-artboard'
                          ? 'rgba(255,255,255,0.08)'
                          : 'rgba(16,185,129,0.1)',
                    }}
                  >
                    <span
                      className="inline-block px-1.5 py-0.5 rounded text-[11px] font-mono text-white"
                      style={{
                        background: '#1c1916',
                        transform: `scale(${invZoom})`,
                        transformOrigin: 'top left',
                      }}
                    >
                      {Math.round(Math.abs(dragState.currentWorldX - dragState.startWorldX))} ×{' '}
                      {Math.round(Math.abs(dragState.currentWorldY - dragState.startWorldY))}
                    </span>
                  </div>
                )}

                {dragState?.type === 'resize' && (
                  <div
                    className="pointer-events-none absolute rounded px-2 py-0.5 text-[11px] font-mono text-white"
                    style={{
                      left: `${
                        (artboards.find((a) => a.id === dragState.artboardId)?.x ?? 0) +
                        dragState.width +
                        8
                      }px`,
                      top: `${
                        (artboards.find((a) => a.id === dragState.artboardId)?.y ?? 0) +
                        dragState.height +
                        8
                      }px`,
                      background: '#1c1916',
                      border: '1px solid var(--oc-accent)',
                      transform: `scale(${invZoom})`,
                      transformOrigin: 'top left',
                    }}
                  >
                    {dragState.width} × {dragState.height}
                  </div>
                )}
              </div>
            )}

            {activeBoard && selectionActionScreenPos && selectedDisplayedArtboards.length > 0 && (
              <SelectionActionBar
                boardId={activeBoard.id}
                selectedArtboards={selectedDisplayedArtboards}
                lockedIds={lockedSet}
                decidedArtboardId={activeBoard.decidedArtboardId}
                screenCenterX={selectionActionScreenPos.centerX}
                screenTopY={selectionActionScreenPos.topY}
                onOpenSingleView={(art) => setSingleViewArtboardId(art.id)}
                onToggleDecided={(art) => {
                  void (async () => {
                    if (activeBoard.decidedArtboardId === art.id) {
                      const res = await api.setDecidedArtboard(activeBoard.id, {
                        artboardId: null,
                      });
                      setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
                      return;
                    }
                    const isPopulated =
                      activeBoard.designMd.trim().length > 0 ||
                      activeBoard.tokensCss.trim().length > 0;
                    if (isPopulated) {
                      const previewRes = await api.setDecidedArtboard(activeBoard.id, {
                        artboardId: art.id,
                        promoteSystem: true,
                        dryRun: true,
                      });
                      setDecidedPromotePreview({
                        boardId: activeBoard.id,
                        artboard: art,
                        preview: previewRes.promotedPreview,
                      });
                    } else {
                      const res = await api.setDecidedArtboard(activeBoard.id, {
                        artboardId: art.id,
                        promoteSystem: true,
                        mode: 'replace',
                        dryRun: false,
                      });
                      setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
                    }
                  })();
                }}
                onDuplicate={(items) => void duplicateSnapshots(items.map(snapshotArtboard))}
                onToggleLock={toggleLockArtboards}
                onDownloadPng={(art) => void exportArtboardPng(art, false)}
                onCopyScopedPrompt={(items) =>
                  void handleCopyFeedbackPrompt(items.map((i) => i.id))
                }
                onCompare={(leftId, rightId) => {
                  setCompareIds([leftId, rightId]);
                  setShowCompareModal(true);
                }}
                onTidyRow={(items) => void handleTidyRow(items)}
                onGroupSection={handleGroupIntoSection}
                onRequestDelete={requestDeleteArtboards}
              />
            )}

            {activePinPopoverData && (
              <CommentPinPopover
                comment={activePinPopoverData.comment}
                artboardTitle={activePinPopoverData.artboardTitle}
                screenX={activePinPopoverData.screenX}
                screenY={activePinPopoverData.screenY}
                onResolve={async (commentId) => {
                  const resolved = await api.resolveComment(commentId);
                  setComments((prev) => prev.map((c) => (c.id === resolved.id ? resolved : c)));
                  setActivePinCommentId(null);
                }}
                onCopyPrompt={handleCopySingleCommentPrompt}
                onDelete={async (commentId) => {
                  await api.deleteComment(commentId);
                  setComments((prev) => prev.filter((c) => c.id !== commentId));
                  setActivePinCommentId(null);
                }}
                onClose={() => setActivePinCommentId(null)}
              />
            )}

            {activeBoard &&
              artboards.length === 0 &&
              activeBoard.designMd.trim().length === 0 &&
              activeBoard.tokensCss.trim().length === 0 &&
              !dismissedOnboardingIds[activeBoard.id] &&
              !rightDrawer && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
                  <div
                    data-testid="empty-board-onboarding"
                    onPointerDown={(e) => e.stopPropagation()}
                    className="pointer-events-auto max-w-md w-full rounded-xl border border-slate-700/80 bg-slate-950/95 p-5 shadow-2xl space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-100">
                          Start From Real Sources
                        </h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Ground this board in your codebase or references before generating
                          screens.
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="dismiss-onboarding-btn"
                        aria-label="Dismiss source onboarding"
                        onClick={() =>
                          setDismissedOnboardingIds((prev) => ({
                            ...prev,
                            [activeBoard.id]: true,
                          }))
                        }
                        className="p-1 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => setRightDrawer('design-system')}
                        className="text-left rounded-lg border border-slate-800 hover:border-slate-600 bg-slate-900/70 px-3 py-2 cursor-pointer"
                      >
                        <div className="text-xs font-medium text-slate-100">
                          Scan Local Codebase
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Import DESIGN.md, CSS :root/@theme, and token JSON from a repo folder.
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRightDrawer('design-system')}
                        className="text-left rounded-lg border border-slate-800 hover:border-slate-600 bg-slate-900/70 px-3 py-2 cursor-pointer"
                      >
                        <div className="text-xs font-medium text-slate-100">Attach References</div>
                        <div className="text-[11px] text-slate-400">
                          Upload brand screenshots, PDFs, or specs for AI extraction & diffing.
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRightDrawer('design-system')}
                        className="text-left rounded-lg border border-slate-800 hover:border-slate-600 bg-slate-900/70 px-3 py-2 cursor-pointer"
                      >
                        <div className="text-xs font-medium text-slate-100">Pick Output Type</div>
                        <div className="text-[11px] text-slate-400">
                          Start from scratch with a palette-free Web App, Mobile, Landing, or Slide
                          blueprint.
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
              )}

            {activeBoard && (
              <div
                className={`absolute bottom-5 z-20 flex items-center gap-2 ${
                  dockShifted ? 'left-6' : 'left-1/2 -translate-x-1/2'
                }`}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="oc-dock flex items-center h-11 pl-1.5 pr-1.5 gap-0.5 relative">
                  <div
                    role="group"
                    aria-label="Canvas tool mode"
                    className="flex items-center gap-0.5"
                  >
                    {(
                      [
                        { id: 'select', label: 'Select', title: 'Select (V)', icon: MousePointer2 },
                        { id: 'hand', label: 'Hand', title: 'Hand Pan (H)', icon: Hand },
                        {
                          id: 'artboard',
                          label: 'Draw Artboard',
                          title: 'Draw Artboard (A)',
                          icon: SquarePlus,
                        },
                        {
                          id: 'section',
                          label: 'Section',
                          title: 'Draw Section (S)',
                          icon: FolderPlus,
                        },
                        {
                          id: 'comment',
                          label: 'Comment',
                          title: 'Comment (C)',
                          icon: MessageSquare,
                        },
                        {
                          id: 'edit',
                          label: 'Edit Text',
                          title: 'Edit Text / Place Label (T)',
                          icon: Type,
                        },
                        {
                          id: 'interact',
                          label: 'Interact',
                          title: 'Live Interact (I)',
                          icon: MousePointerClick,
                        },
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.title}
                          aria-label={item.label}
                          onClick={() => {
                            setToolMode(item.id);
                            setInlineEditWarning(null);
                          }}
                          className="oc-dock-btn"
                          data-active={toolMode === item.id ? 'true' : 'false'}
                        >
                          <Icon className="w-4 h-4" />
                        </button>
                      );
                    })}
                  </div>
                  <span className="w-px h-4 mx-1" style={{ background: 'var(--oc-dock-line)' }} />
                  <button
                    type="button"
                    disabled={artboards.length === 0}
                    onClick={() => {
                      const targetId = selectedArtboardIds[0] ?? artboards[0]?.id ?? null;
                      if (targetId) {
                        setSingleViewArtboardId(targetId);
                      }
                    }}
                    className="oc-dock-btn disabled:opacity-40"
                    aria-label="Single View"
                    title="Single View"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setGlobalPlayAnimations((v) => !v)}
                    className="oc-dock-btn"
                    aria-label="Toggle animations"
                    title={
                      globalPlayAnimations
                        ? 'Pause all animations'
                        : 'Play all animations (paused by default)'
                    }
                    data-lit={globalPlayAnimations ? 'true' : 'false'}
                  >
                    {globalPlayAnimations ? (
                      <Pause className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={!comparePair}
                    onClick={() => setShowCompareModal(true)}
                    className="oc-dock-btn disabled:opacity-40"
                    aria-label={`Compare (${compareIds.length}/2)`}
                    title="2-Up Compare"
                  >
                    <Columns2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Tweaks"
                    title="Tweaks"
                    onClick={() => setRightDrawer((curr) => (curr === 'tweaks' ? null : 'tweaks'))}
                    className="oc-dock-btn"
                    data-lit={rightDrawer === 'tweaks' ? 'true' : 'false'}
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Comments (${openCommentCount})`}
                    title="All Comments"
                    onClick={() =>
                      setRightDrawer((curr) => (curr === 'comments' ? null : 'comments'))
                    }
                    className="oc-dock-btn relative"
                    data-lit={rightDrawer === 'comments' ? 'true' : 'false'}
                  >
                    <MessageSquare className="w-4 h-4" />
                    {openCommentCount > 0 && (
                      <span
                        className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full text-[9px] font-bold text-white flex items-center justify-center"
                        style={{ background: 'var(--oc-brand)' }}
                      >
                        {openCommentCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="Design System"
                    title="Design System"
                    onClick={() => {
                      setRightDrawer((curr) => (curr === 'design-system' ? null : 'design-system'));
                      setHistoryArtboardId(null);
                    }}
                    className="oc-dock-btn"
                    data-lit={rightDrawer === 'design-system' ? 'true' : 'false'}
                  >
                    <FileText className="w-4 h-4" />
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      aria-label="New Artboard"
                      title="Create Blank Artboard"
                      onClick={() => setShowPresetMenu((v) => !v)}
                      className="oc-dock-btn"
                      data-lit={showPresetMenu ? 'true' : 'false'}
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    {showPresetMenu && (
                      <div
                        data-testid="new-artboard-menu"
                        className="absolute bottom-12 right-0 w-48 rounded-xl py-1.5 shadow-2xl text-xs"
                        style={{
                          background: '#1c1916',
                          border: '1px solid var(--oc-dock-line)',
                          color: 'var(--oc-ink)',
                        }}
                      >
                        {(
                          [
                            ['desktop', 'Blank Desktop (1280×800)'],
                            ['tablet', 'Blank Tablet (768×800)'],
                            ['mobile', 'Blank Mobile (390×800)'],
                          ] as const
                        ).map(([preset, label]) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              setShowPresetMenu(false);
                              void createPresetArtboard(preset);
                            }}
                            className="w-full px-3 py-1.5 text-left hover:bg-white/10 cursor-pointer"
                          >
                            {label}
                          </button>
                        ))}
                        <div className="my-1 h-px mx-2" style={{ background: 'var(--oc-hair)' }} />
                        <button
                          type="button"
                          onClick={() => {
                            setShowPresetMenu(false);
                            setToolMode('artboard');
                          }}
                          className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-white/10 cursor-pointer"
                        >
                          <span>Draw custom box</span>
                          <span
                            className="font-mono text-[10px]"
                            style={{ color: 'var(--oc-mute)' }}
                          >
                            A
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                  <a
                    href={`/api/boards/${encodeURIComponent(activeBoard.id)}/handoff.zip`}
                    download
                    aria-label="Export Handoff"
                    title="Export Board Handoff (.zip)"
                    className="oc-dock-btn"
                  >
                    <Download className="w-4 h-4" />
                  </a>
                  <span className="w-px h-4 mx-1" style={{ background: 'var(--oc-dock-line)' }} />
                  <button
                    type="button"
                    onClick={() => void handleCopyFeedbackPrompt()}
                    className="h-8 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    style={{ background: 'var(--oc-cream)', color: '#1e1914' }}
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    Copy
                  </button>
                </div>
                <div
                  className="oc-dock h-11 px-1.5 flex items-center gap-0.5 font-mono text-[11px]"
                  style={{ color: 'var(--oc-dock-mute)' }}
                >
                  <button
                    type="button"
                    aria-label="Zoom out"
                    title="Zoom out"
                    onClick={() =>
                      commitCamera({
                        ...cameraRef.current,
                        zoom: clampZoom(cameraRef.current.zoom - 0.1, 2),
                      })
                    }
                    className="p-1 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span ref={zoomPercentRef} data-testid="zoom-percent" className="px-1">
                    {Math.round(liveCam.zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    aria-label="Zoom in"
                    title="Zoom in"
                    onClick={() =>
                      commitCamera({
                        ...cameraRef.current,
                        zoom: clampZoom(cameraRef.current.zoom + 0.1, 2),
                      })
                    }
                    className="p-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Fit artboards"
                    title="Fit all artboards (⇧1)"
                    onClick={() => fitArtboards(artboards, true)}
                    className="p-1 cursor-pointer"
                  >
                    <Scan className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Reset zoom"
                    title="Reset zoom (⌘0)"
                    onClick={() => commitCamera({ panX: 32, panY: 32, zoom: 1 })}
                    className="p-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </main>

          {rightDrawer === 'design-system' && activeBoard && (
            <DesignSystemPanel
              board={activeBoard}
              references={boardReferences}
              fonts={boardFonts}
              onSaveDesignSystem={async (input) => {
                const updated = await api.updateBoard(activeBoard.id, input);
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
              }}
              onRefreshFromDisk={async (path) => {
                const updated = await api.refreshBoardDesignMd(activeBoard.id, path);
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
              }}
              onUnlinkPath={async () => {
                const updated = await api.updateBoard(activeBoard.id, {
                  linkedDesignMdPath: null,
                });
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
              }}
              onScanCodebase={async (input) => {
                const res = await api.scanCodebaseDesignSystem(activeBoard.id, input);
                if (!input.dryRun) {
                  setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
                }
                return res.scan;
              }}
              onApplyPreset={async (presetId, mode) => {
                const updated = await api.applyDesignPreset(activeBoard.id, presetId, mode);
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
              }}
              onImportTokens={async (input) => {
                const res = await api.importDesignTokens(activeBoard.id, input);
                setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
                return res.importedCount;
              }}
              onUploadReference={async (input) => {
                const created = await api.uploadBoardReference(activeBoard.id, input);
                setBoardReferences((prev) => [...prev, created]);
              }}
              onDeleteReference={async (referenceId) => {
                await api.deleteBoardReference(referenceId);
                setBoardReferences((prev) => prev.filter((r) => r.id !== referenceId));
              }}
              onUploadFont={async (input) => {
                const created = await api.uploadBoardFont(activeBoard.id, input);
                setBoardFonts((prev) => [...prev, created]);
              }}
              onDeleteFont={async (fontId) => {
                await api.deleteBoardFont(fontId);
                setBoardFonts((prev) => prev.filter((f) => f.id !== fontId));
              }}
              onClose={() => setRightDrawer(null)}
            />
          )}

          {rightDrawer === 'history' && historyArtboard && (
            <VersionHistoryDrawer
              artboard={historyArtboard}
              versions={historyVersions}
              loading={historyLoading}
              onRevert={handleRevertVersion}
              onClose={() => {
                setHistoryArtboardId(null);
                setRightDrawer(null);
              }}
            />
          )}

          {rightDrawer === 'tweaks' && activeBoard && (
            <TweakPanel
              board={activeBoard}
              artboards={artboards}
              selectedArtboardId={tweakArtboardId}
              onSelectArtboard={setTweakArtboardId}
              onPreviewTokens={handlePreviewTokens}
              onSaveArtboardTokens={async (artboardId, tokensCss) => {
                const existing = artboardsRef.current.find((a) => a.id === artboardId);
                markLocalMutation(artboardId);
                const updated = await api.updateArtboard(artboardId, { tokensCss });
                setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
                if (existing) {
                  recordHistory({
                    type: 'tokens',
                    label: `Update tokens on ${updated.title}`,
                    scope: 'artboard',
                    targetId: artboardId,
                    beforeCss: existing.tokensCss ?? '',
                    afterCss: tokensCss,
                  });
                }
              }}
              onSaveBoardTokens={async (tokensCss) => {
                const beforeCss = activeBoard.tokensCss;
                const updated = await api.updateBoard(activeBoard.id, { tokensCss });
                setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
                recordHistory({
                  type: 'tokens',
                  label: 'Update board tokens',
                  scope: 'board',
                  targetId: activeBoard.id,
                  beforeCss,
                  afterCss: tokensCss,
                });
              }}
              onClose={() => setRightDrawer(null)}
            />
          )}

          {rightDrawer === 'comments' && activeBoard && (
            <CommentsPanel
              pendingPick={pendingCommentPick}
              comments={comments}
              artboardTitles={artboardTitles}
              activeCommentId={activePinCommentId ?? highlightedCommentId}
              onSelectComment={navigateToComment}
              onSubmitComment={async (body) => {
                if (!pendingCommentPick) {
                  return;
                }
                const created = await api.createComment(pendingCommentPick.artboardId, {
                  selector: pendingCommentPick.selector,
                  elementSnippet: pendingCommentPick.elementSnippet,
                  xPct: pendingCommentPick.xPct,
                  yPct: pendingCommentPick.yPct,
                  body,
                });
                setComments((prev) => [...prev, created]);
                setPendingCommentPick(null);
              }}
              onCancelPending={() => setPendingCommentPick(null)}
              onResolveComment={async (commentId) => {
                const resolved = await api.resolveComment(commentId);
                setComments((prev) => prev.map((c) => (c.id === resolved.id ? resolved : c)));
              }}
              onResolveAll={async () => {
                const openList = commentsRef.current.filter((c) => c.status === 'open');
                await Promise.all(openList.map((c) => api.resolveComment(c.id)));
                if (activeBoardIdRef.current) {
                  await loadComments(activeBoardIdRef.current);
                }
              }}
              onCopyCommentPrompt={handleCopySingleCommentPrompt}
              onDeleteComment={async (commentId) => {
                await api.deleteComment(commentId);
                setComments((prev) => prev.filter((c) => c.id !== commentId));
              }}
              onClose={() => setRightDrawer(null)}
            />
          )}

          {rightDrawer === 'connect-agent' && (
            <ConnectAgentDrawer serverOrigin={vendorBaseUrl} onClose={() => setRightDrawer(null)} />
          )}
        </div>
      </div>

      {showCompareModal && comparePair && activeBoard && (
        <CompareModal
          left={comparePair.left}
          right={comparePair.right}
          boardTokensCss={activeBoard.tokensCss}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          onClose={() => setShowCompareModal(false)}
        />
      )}

      {singleViewArtboardId && activeBoard && artboards.length > 0 && (
        <SingleViewModal
          artboards={artboards}
          activeArtboardId={singleViewArtboardId}
          boardTokensCss={activeBoard.tokensCss}
          boardFonts={boardFonts}
          vendorBaseUrl={vendorBaseUrl}
          onSelectArtboard={setSingleViewArtboardId}
          onChangeViewport={handleChangeViewport}
          onExportPng={(art) => void exportArtboardPng(art, false)}
          onClose={() => setSingleViewArtboardId(null)}
        />
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entries={contextMenu.entries}
          onClose={() => setContextMenu(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={
            confirmDelete.type === 'board'
              ? `Delete board "${confirmDelete.board.name}"?`
              : confirmDelete.artboards.length === 1
                ? `Delete "${confirmDelete.artboards[0]!.title}"?`
                : `Delete ${confirmDelete.artboards.length} screens?`
          }
          description={
            confirmDelete.type === 'board'
              ? 'This permanently removes the board, its screens, version history, and comments.'
              : 'You can restore deleted screens afterward with Undo (⌘Z).'
          }
          confirmLabel={
            confirmDelete.type === 'board'
              ? 'Delete Board'
              : confirmDelete.artboards.length === 1
                ? 'Delete Screen'
                : `Delete ${confirmDelete.artboards.length} Screens`
          }
          onCancel={() => setConfirmDelete(null)}
          onConfirm={async () => {
            const target = confirmDelete;
            setConfirmDelete(null);
            if (target.type === 'board') {
              await api.deleteBoard(target.board.id);
              await loadBoards(activeBoardId === target.board.id ? null : activeBoardId);
            } else {
              await executeDeleteArtboards(target.artboards);
            }
          }}
        />
      )}

      {showCommandPalette && (
        <CommandPalette
          actions={commandPaletteActions}
          onClose={() => setShowCommandPalette(false)}
        />
      )}

      {showShortcutsModal && <ShortcutsModal onClose={() => setShowShortcutsModal(false)} />}

      {decidedPromotePreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div
            data-testid="decided-promote-preview"
            className="max-w-md w-full rounded-xl border border-slate-700 bg-slate-950 p-5 shadow-2xl space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold text-slate-100">
              Set &ldquo;{decidedPromotePreview.artboard.title}&rdquo; as Decided
            </h3>
            <p className="text-slate-300">
              This board already has a design system. Merge extracted tokens (
              {decidedPromotePreview.preview?.tokenCount ?? 0} found) and anchor summary into the
              board, or replace the existing system?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                data-testid="decided-promote-cancel"
                onClick={() => setDecidedPromotePreview(null)}
                className="rounded-md border border-slate-700 hover:bg-slate-800 px-3 py-1.5 text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="decided-promote-merge"
                onClick={() => {
                  const target = decidedPromotePreview;
                  setDecidedPromotePreview(null);
                  void api
                    .setDecidedArtboard(target.boardId, {
                      artboardId: target.artboard.id,
                      promoteSystem: true,
                      mode: 'merge',
                      dryRun: false,
                    })
                    .then((res) => {
                      setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
                    });
                }}
                className="rounded-md bg-emerald-700 hover:bg-emerald-600 px-3 py-1.5 font-medium text-white cursor-pointer"
              >
                Merge &amp; Set Decided
              </button>
              <button
                type="button"
                data-testid="decided-promote-replace"
                onClick={() => {
                  const target = decidedPromotePreview;
                  setDecidedPromotePreview(null);
                  void api
                    .setDecidedArtboard(target.boardId, {
                      artboardId: target.artboard.id,
                      promoteSystem: true,
                      mode: 'replace',
                      dryRun: false,
                    })
                    .then((res) => {
                      setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
                    });
                }}
                className="rounded-md bg-amber-700 hover:bg-amber-600 px-3 py-1.5 font-medium text-white cursor-pointer"
              >
                Replace &amp; Set Decided
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
