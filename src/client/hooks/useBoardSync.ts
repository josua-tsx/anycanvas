import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type {
  AgentActivitySnapshot,
  Artboard,
  ArtboardVersion,
  Board,
  BoardFlowStart,
  BoardFont,
  BoardNote,
  BoardPage,
  BoardPresenceUser,
  BoardReference,
  BoardSection,
  Comment,
  Flow,
  StoreChangeEvent,
  StoreWsArtboardPayload,
  ThumbnailReadyWsMessage,
  WorkspaceKind,
  WorkspaceRole,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import {
  type ArtboardUpdateCoalescer,
  applyArtboardBatch,
  type CoalescedArtboardUpdate,
  createArtboardUpdateCoalescer,
  mergeArtboardWithLayoutFreshness,
} from '../lib/board-sync-batch.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import { connectCanvasWs, type WsConnectionStatus } from '../lib/ws.js';
import {
  clearSeededCompiledArtboardCss,
  seedCompiledArtboardCss,
} from './useCompiledArtboardCss.js';

function isAbortOrUnauthorized(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof api.ApiError && err.status === 401) {
    return true;
  }
  return false;
}

export const INITIAL_AGENT_ACTIVITY: AgentActivitySnapshot = {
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

export interface UseBoardSyncOptions {
  activeBoardId: string | null;
  artboards: Artboard[];
  activeBoardIdRef: MutableRefObject<string | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  historyArtboardIdRef: MutableRefObject<string | null>;
  recentLocalMutationRef: MutableRefObject<Map<string, number>>;
  pendingLocalCreateCountRef: MutableRefObject<number>;
  canvasViewportRef: MutableRefObject<HTMLElement | null>;
  viewportSizeRef: MutableRefObject<{ width: number; height: number }>;
  autoFittedBoardsRef: MutableRefObject<Set<string>>;
  fitArtboards: (list: Artboard[], animate?: boolean) => void;
  markLocalMutation: (artboardId: string) => void;
  showToast: (
    text: string,
    opts?: { actionLabel?: string; artboardId?: string; artboard?: Artboard },
  ) => void;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setActiveBoardId: Dispatch<SetStateAction<string | null>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setComments: Dispatch<SetStateAction<Comment[]>>;
  setFlows: Dispatch<SetStateAction<Flow[]>>;
  setFlowStarts?: Dispatch<SetStateAction<BoardFlowStart[]>>;
  setNotes: Dispatch<SetStateAction<BoardNote[]>>;
  setSections: Dispatch<SetStateAction<BoardSection[]>>;
  setPages?: Dispatch<SetStateAction<BoardPage[]>>;
  setLoadedBoardId: Dispatch<SetStateAction<string | null>>;
  setAgentActivity: Dispatch<SetStateAction<AgentActivitySnapshot>>;
  setBoardReferences: Dispatch<SetStateAction<BoardReference[]>>;
  setBoardFonts: Dispatch<SetStateAction<BoardFont[]>>;
  setHistoryLoading: Dispatch<SetStateAction<boolean>>;
  setHistoryVersions: Dispatch<SetStateAction<ArtboardVersion[]>>;
  setHistoryArtboardId: Dispatch<SetStateAction<string | null>>;
  setRightDrawer: Dispatch<SetStateAction<RightDrawerKind>>;
  setCompareIds: Dispatch<SetStateAction<string[]>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setSingleViewArtboardId: Dispatch<SetStateAction<string | null>>;
  setTweakArtboardId: Dispatch<SetStateAction<string | null>>;
  setRuntimeErrors: Dispatch<SetStateAction<Record<string, string>>>;
  setMcpHighlightedArtboardId: Dispatch<SetStateAction<string | null>>;
  onBoardChanged: (boardId: string | null) => void;
  onArtboardChangedEvent?: (
    event: import('../../shared/types.js').StoreChangeEvent,
    meta?: { isLocal?: boolean },
  ) => void;
  onThumbnailReady?: (msg: ThumbnailReadyWsMessage) => void;
  cloudMode?: boolean;
  onUnauthorized?: () => void;
  onWorkspaceChanged?: () => void;
  onMembershipRevoked?: (workspaceName: string) => void;
  workspaceId?: string | null;
  workspaceKind?: WorkspaceKind | null;
  workspaceRole?: WorkspaceRole | null;
}

export function useBoardSync(options: UseBoardSyncOptions) {
  const {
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
    setPages,
    setLoadedBoardId,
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
    onBoardChanged,
    onArtboardChangedEvent,
    cloudMode = false,
    onUnauthorized,
    onWorkspaceChanged,
    onMembershipRevoked,
    workspaceId = null,
    workspaceKind = null,
    workspaceRole = null,
  } = options;
  const [presenceUsers, setPresenceUsers] = useState<BoardPresenceUser[]>([]);
  const [boardsLoaded, setBoardsLoaded] = useState(false);
  const [boardLoadError, setBoardLoadError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const retryInFlightRef = useRef(false);
  const workspaceAbortRef = useRef<AbortController | null>(null);
  const boardAbortRef = useRef<AbortController | null>(null);
  const presenceSendRef = useRef<(payload: unknown) => void>(() => {});
  const wsReconnectRef = useRef<() => void>(() => {});
  const editingArtboardIdRef = useRef<string | null>(null);
  const agentActivityRef = useRef<AgentActivitySnapshot>(INITIAL_AGENT_ACTIVITY);
  const workspaceKindRef = useRef(workspaceKind);
  const workspaceRoleRef = useRef(workspaceRole);
  workspaceKindRef.current = workspaceKind;
  workspaceRoleRef.current = workspaceRole;

  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const onWorkspaceChangedRef = useRef(onWorkspaceChanged);
  onWorkspaceChangedRef.current = onWorkspaceChanged;
  const onMembershipRevokedRef = useRef(onMembershipRevoked);
  onMembershipRevokedRef.current = onMembershipRevoked;
  const onArtboardChangedEventRef = useRef(onArtboardChangedEvent);
  onArtboardChangedEventRef.current = onArtboardChangedEvent;

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadBoards = useCallback(
    async (preferredBoardId?: string | null, signal?: AbortSignal): Promise<boolean> => {
      const effectiveSignal = signal ?? workspaceAbortRef.current?.signal;
      let shouldMarkLoaded = true;
      try {
        const nextBoards = await api.listBoards(
          effectiveSignal ? { signal: effectiveSignal } : undefined,
        );
        if (effectiveSignal?.aborted) {
          shouldMarkLoaded = false;
          return false;
        }
        setBoardLoadError(null);
        setBoards(nextBoards);
        setActiveBoardId((prev) => {
          const target = preferredBoardId !== undefined ? preferredBoardId : prev;
          if (target && nextBoards.some((b) => b.id === target)) {
            return target;
          }
          return null;
        });
        return true;
      } catch (err) {
        if (isAbortOrUnauthorized(err, effectiveSignal)) {
          shouldMarkLoaded = false;
          return false;
        }
        setBoardLoadError(err instanceof Error ? err.message : 'Failed to load boards.');
        return false;
      } finally {
        if (shouldMarkLoaded && !effectiveSignal?.aborted) {
          setBoardsLoaded(true);
        }
      }
    },
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const loadArtboards = useCallback(
    async (boardId: string | null, signal?: AbortSignal): Promise<boolean> => {
      if (!boardId) {
        setArtboards([]);
        return true;
      }
      const effectiveSignal = signal ?? boardAbortRef.current?.signal;
      try {
        const next = await api.listArtboards(
          boardId,
          effectiveSignal ? { signal: effectiveSignal } : undefined,
        );
        if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
          return false;
        }
        setBoardLoadError(null);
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
        return true;
      } catch (err) {
        if (isAbortOrUnauthorized(err, effectiveSignal)) {
          return false;
        }
        if (activeBoardIdRef.current === boardId) {
          setBoardLoadError(err instanceof Error ? err.message : 'Failed to load screens.');
        }
        return false;
      }
    },
    [fitArtboards],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadComments = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setComments([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listComments(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setComments(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setComments([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadFlows = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setFlows([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listFlows(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setFlows(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setFlows([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadFlowStarts = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setFlowStarts?.([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listBoardFlowStarts(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setFlowStarts?.(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setFlowStarts?.([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadNotes = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setNotes([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listBoardNotes(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setNotes(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setNotes([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadSections = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setSections([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listBoardSections(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setSections(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setSections([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadPages = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setPages?.([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listBoardPages(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setPages?.(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setPages?.([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadBoardReferences = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setBoardReferences([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listBoardReferences(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setBoardReferences(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setBoardReferences([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadBoardFonts = useCallback(async (boardId: string | null, signal?: AbortSignal) => {
    if (!boardId) {
      setBoardFonts([]);
      return;
    }
    const effectiveSignal = signal ?? boardAbortRef.current?.signal;
    try {
      const next = await api.listBoardFonts(
        boardId,
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted || activeBoardIdRef.current !== boardId) {
        return;
      }
      setBoardFonts(next);
    } catch (err) {
      if (isAbortOrUnauthorized(err, effectiveSignal)) {
        return;
      }
      if (activeBoardIdRef.current === boardId) {
        setBoardFonts([]);
      }
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const loadAgentActivity = useCallback(async (signal?: AbortSignal) => {
    const effectiveSignal = signal ?? workspaceAbortRef.current?.signal;
    try {
      const next = await api.getAgentActivity(
        effectiveSignal ? { signal: effectiveSignal } : undefined,
      );
      if (effectiveSignal?.aborted) {
        return;
      }
      agentActivityRef.current = next;
      setAgentActivity(next);
    } catch {
      // Ignore transient/aborted polling failure on startup/reconnect.
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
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
    if (workspaceId === undefined) {
      return;
    }
    workspaceAbortRef.current?.abort();
    const controller = new AbortController();
    workspaceAbortRef.current = controller;
    clearSeededCompiledArtboardCss();
    setBoardsLoaded(false);
    void loadBoards(undefined, controller.signal);
    void loadAgentActivity(controller.signal);
    return () => {
      controller.abort();
      if (workspaceAbortRef.current === controller) {
        workspaceAbortRef.current = null;
      }
    };
  }, [loadBoards, loadAgentActivity, workspaceId]);

  const onBoardChangedRef = useRef(onBoardChanged);
  onBoardChangedRef.current = onBoardChanged;
  const mcpHighlightTimerRef = useRef<number | null>(null);
  const artboardFetchSeqRef = useRef<Map<string, number>>(new Map());
  const artboardCoalescerRef = useRef<ArtboardUpdateCoalescer | null>(null);

  const bumpArtboardFetchSeq = useCallback((artboardId: string): number => {
    const next = (artboardFetchSeqRef.current.get(artboardId) ?? 0) + 1;
    artboardFetchSeqRef.current.set(artboardId, next);
    return next;
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const pruneArtboardState = useCallback((artboardId: string) => {
    setArtboards((prev) => prev.filter((a) => a.id !== artboardId));
    setCompareIds((prev) => prev.filter((id) => id !== artboardId));
    setSelectedArtboardIds((prev) => prev.filter((id) => id !== artboardId));
    setSingleViewArtboardId((prev) => (prev === artboardId ? null : prev));
    setTweakArtboardId((prev) => {
      if (prev !== artboardId) {
        return prev;
      }
      const fallback = artboardsRef.current.find((a) => a.id !== artboardId);
      return fallback?.id ?? null;
    });
    if (historyArtboardIdRef.current === artboardId) {
      setHistoryArtboardId(null);
      setRightDrawer((curr) => (curr === 'artboard-inspect' ? null : curr));
    }
  }, []);

  const reloadBoardEntities = useCallback(
    (boardId: string) => {
      void loadPages(boardId);
      void loadArtboards(boardId);
      void loadFlows(boardId);
      void loadFlowStarts(boardId);
      void loadNotes(boardId);
      void loadSections(boardId);
      void loadComments(boardId);
      void loadBoardReferences(boardId);
      void loadBoardFonts(boardId);
    },
    [
      loadPages,
      loadArtboards,
      loadFlows,
      loadFlowStarts,
      loadNotes,
      loadSections,
      loadComments,
      loadBoardReferences,
      loadBoardFonts,
    ],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  useEffect(() => {
    artboardFetchSeqRef.current.clear();
    artboardCoalescerRef.current?.clear();
    if (mcpHighlightTimerRef.current !== null) {
      window.clearTimeout(mcpHighlightTimerRef.current);
      mcpHighlightTimerRef.current = null;
    }
    setMcpHighlightedArtboardId(null);
    onBoardChangedRef.current(activeBoardId);
    setBoardLoadError(null);
    setLoadedBoardId(null);
    boardAbortRef.current?.abort();
    const controller = new AbortController();
    boardAbortRef.current = controller;
    void Promise.all([
      loadArtboards(activeBoardId, controller.signal),
      loadPages(activeBoardId, controller.signal),
      loadFlows(activeBoardId, controller.signal),
      loadFlowStarts(activeBoardId, controller.signal),
      loadNotes(activeBoardId, controller.signal),
      loadSections(activeBoardId, controller.signal),
    ]).then(([artboardsOk]) => {
      if (artboardsOk && !controller.signal.aborted && activeBoardIdRef.current === activeBoardId) {
        setLoadedBoardId(activeBoardId);
      }
    });
    void loadComments(activeBoardId, controller.signal);
    void loadBoardReferences(activeBoardId, controller.signal);
    void loadBoardFonts(activeBoardId, controller.signal);
    return () => {
      controller.abort();
      if (boardAbortRef.current === controller) {
        boardAbortRef.current = null;
      }
    };
  }, [
    activeBoardId,
    loadArtboards,
    loadPages,
    loadFlows,
    loadFlowStarts,
    loadNotes,
    loadSections,
    loadComments,
    loadBoardReferences,
    loadBoardFonts,
    setMcpHighlightedArtboardId,
  ]);

  // Clear runtime errors when an artboard advances to a new version (e.g. after revert or fix).
  const prevVersionMapRef = useRef<Map<string, string>>(new Map());
  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setter is stable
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  useEffect(() => {
    const commitArtboardUpdates = (entries: readonly CoalescedArtboardUpdate[]) => {
      const valid = entries.filter(
        (entry) =>
          activeBoardIdRef.current === entry.boardId &&
          artboardFetchSeqRef.current.get(entry.artboard.id) === entry.seq,
      );
      if (valid.length === 0) {
        return;
      }

      const validArtboards = valid.map((entry) => entry.artboard);
      const remoteEntries = valid.filter((entry) => !entry.isLocal);
      let mergedForToast: Artboard | null = null;
      if (remoteEntries.length > 0) {
        const lastRemote = remoteEntries[remoteEntries.length - 1]!.artboard;
        const currentExisting = artboardsRef.current.find((a) => a.id === lastRemote.id);
        mergedForToast = mergeArtboardWithLayoutFreshness(currentExisting, lastRemote);
      }
      const hadExistingArtboards = artboardsRef.current.length > 0;

      setArtboards((prev) => applyArtboardBatch(prev, validArtboards));
      setTweakArtboardId((prev) => prev ?? validArtboards[0]!.id);

      if (remoteEntries.length > 0 && mergedForToast) {
        const target = mergedForToast;
        setMcpHighlightedArtboardId(target.id);
        if (mcpHighlightTimerRef.current !== null) {
          window.clearTimeout(mcpHighlightTimerRef.current);
        }
        mcpHighlightTimerRef.current = window.setTimeout(() => {
          setMcpHighlightedArtboardId((curr) => (curr === target.id ? null : curr));
          mcpHighlightTimerRef.current = null;
        }, 2200);
        const nowMs = Date.now();
        const hasRecentMcpWrite = agentActivityRef.current.recentEvents.some((ev) => {
          if (ev.status === 'error') {
            return false;
          }
          const matchesTarget = remoteEntries.some(
            (entry) =>
              (ev.toolName === 'create_artboards' && ev.boardId === entry.boardId) ||
              (ev.toolName === 'update_artboard' && ev.artboardId === entry.artboard.id),
          );
          if (!matchesTarget) {
            return false;
          }
          if (ev.status === 'running') {
            return true;
          }
          const finishedMs = Date.parse(ev.finishedAt ?? ev.startedAt);
          return Number.isFinite(finishedMs) && nowMs - finishedMs <= 5_000;
        });
        if (hadExistingArtboards && !hasRecentMcpWrite) {
          const agentTag = target.source.agent ? ` via ${target.source.agent}` : '';
          const toastMessage =
            remoteEntries.length === 1
              ? `Updated "${target.title}"${agentTag}`
              : `Updated ${remoteEntries.length} screens${agentTag}`;
          showToast(toastMessage, {
            actionLabel: 'Jump',
            artboardId: target.id,
            artboard: target,
          });
        }
      }
    };

    const coalescer = createArtboardUpdateCoalescer(commitArtboardUpdates);
    artboardCoalescerRef.current = coalescer;

    const processArtboardPayloads = (
      items: readonly StoreWsArtboardPayload[],
      flushImmediately: boolean,
    ) => {
      const pushed: CoalescedArtboardUpdate[] = [];
      const missing: Array<{ event: StoreChangeEvent; isLocal: boolean; seq: number }> = [];

      for (const item of items) {
        const { event } = item;
        if (event.boardId !== activeBoardIdRef.current) {
          continue;
        }
        const localAt = recentLocalMutationRef.current.get(event.entityId);
        let isLocal = localAt !== undefined && Date.now() - localAt < 2500;
        if (!isLocal && pendingLocalCreateCountRef.current > 0) {
          pendingLocalCreateCountRef.current -= 1;
          markLocalMutation(event.entityId);
          isLocal = true;
        }
        onArtboardChangedEventRef.current?.(event, { isLocal });

        const seq = bumpArtboardFetchSeq(event.entityId);
        if (item.artboard) {
          if (typeof item.compiledCss === 'string' && item.compiledCss.length > 0) {
            seedCompiledArtboardCss(
              item.artboard.id,
              item.artboard.currentVersionId,
              item.compiledCss,
            );
          }
          pushed.push({ boardId: event.boardId, artboard: item.artboard, isLocal, seq });
        } else {
          missing.push({ event, isLocal, seq });
        }

        if (historyArtboardIdRef.current === event.entityId) {
          void loadVersions(event.entityId);
        }
      }

      if (pushed.length > 0) {
        coalescer.enqueueMany(pushed);
        if (flushImmediately) {
          coalescer.flushNow();
        }
      }

      if (missing.length === 1) {
        const only = missing[0]!;
        void api
          .getArtboard(only.event.entityId)
          .then((fetched) => {
            commitArtboardUpdates([
              {
                boardId: only.event.boardId,
                artboard: fetched,
                isLocal: only.isLocal,
                seq: only.seq,
              },
            ]);
          })
          .catch((err) => {
            if (
              err instanceof api.ApiError &&
              (err.status === 404 || err.code === 'NOT_FOUND') &&
              activeBoardIdRef.current === only.event.boardId &&
              artboardFetchSeqRef.current.get(only.event.entityId) === only.seq
            ) {
              pruneArtboardState(only.event.entityId);
            }
          });
      } else if (missing.length > 1) {
        const targetBoardId = missing[0]!.event.boardId;
        const missingIds = missing.map((entry) => entry.event.entityId);
        void api
          .getArtboardsByIds(targetBoardId, missingIds)
          .then((fetchedList) => {
            const byId = new Map(fetchedList.map((a) => [a.id, a]));
            const resolved: CoalescedArtboardUpdate[] = [];
            for (const entry of missing) {
              if (
                activeBoardIdRef.current !== entry.event.boardId ||
                artboardFetchSeqRef.current.get(entry.event.entityId) !== entry.seq
              ) {
                continue;
              }
              const fetched = byId.get(entry.event.entityId);
              if (fetched) {
                resolved.push({
                  boardId: entry.event.boardId,
                  artboard: fetched,
                  isLocal: entry.isLocal,
                  seq: entry.seq,
                });
              } else {
                pruneArtboardState(entry.event.entityId);
              }
            }
            if (resolved.length > 0) {
              commitArtboardUpdates(resolved);
            }
          })
          .catch(() => {
            // Leave existing state intact on transient batch fallback errors; reconnect resyncs.
          });
      }
    };

    const socket = connectCanvasWs({
      cloudMode,
      onUnauthorized: () => onUnauthorizedRef.current?.(),
      onWorkspaceChanged: () => onWorkspaceChangedRef.current?.(),
      onStatusChange: (status) => setWsStatus(status),
      onMembershipRevoked: (workspaceName) => {
        setBoards([]);
        setArtboards([]);
        setPages?.([]);
        setFlowStarts?.([]);
        setActiveBoardId(null);
        onMembershipRevokedRef.current?.(workspaceName);
        onWorkspaceChangedRef.current?.();
      },
      onMessage: (message) => {
        if (message.type === 'presence:state') {
          if (message.boardId === activeBoardIdRef.current) {
            setPresenceUsers(message.users);
          }
          return;
        }
        if (message.type === 'agent:activity') {
          agentActivityRef.current = message.activity;
          setAgentActivity(message.activity);
          return;
        }
        if (message.type === 'thumbnail:ready') {
          if (message.isBoardCover) {
            setBoards((prev) =>
              prev.map((b) =>
                b.id === message.boardId
                  ? {
                      ...b,
                      previewThumbnailUrl: message.thumbnailUrl,
                      previewArtboardId: message.artboardId,
                      previewStale: false,
                    }
                  : b,
              ),
            );
          }
          if (message.boardId === activeBoardIdRef.current) {
            setArtboards((prev) =>
              prev.map((a) =>
                a.id === message.artboardId
                  ? {
                      ...a,
                      thumbnailUrl: message.thumbnailUrl,
                      thumbnailRenderHash: message.renderHash,
                      thumbnailStale: false,
                    }
                  : a,
              ),
            );
          }
          options.onThumbnailReady?.(message);
          return;
        }
        if (message.type === 'artboards:batch') {
          if (message.boardId === activeBoardIdRef.current && message.items.length > 0) {
            processArtboardPayloads(message.items, true);
          }
          return;
        }
        if (message.type !== 'store:event') {
          return;
        }
        const { event } = message;
        if (event.type === 'board:changed' || event.type === 'board:deleted') {
          void loadBoards();
        }
        if (
          event.type === 'artboard:layout' &&
          event.boardId === activeBoardIdRef.current &&
          event.layout
        ) {
          coalescer.flushNow();
          const delta = event.layout;
          setArtboards((prev) =>
            prev.map((a) => {
              if (a.id !== event.entityId || delta.updatedAt < a.updatedAt) {
                return a;
              }
              return {
                ...a,
                x: delta.x,
                y: delta.y,
                width: delta.width,
                height: delta.height,
                viewportPreset: delta.viewportPreset,
                updatedAt: delta.updatedAt,
              };
            }),
          );
        }
        if (event.type === 'artboard:deleted' && event.boardId === activeBoardIdRef.current) {
          coalescer.cancel(event.entityId);
          bumpArtboardFetchSeq(event.entityId);
          pruneArtboardState(event.entityId);
        }
        if (event.type === 'artboard:changed' && event.boardId === activeBoardIdRef.current) {
          processArtboardPayloads(
            [{ event, artboard: message.artboard, compiledCss: message.compiledCss }],
            false,
          );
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
        if (
          (event.type === 'flow:changed' || event.type === 'flow:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadFlows(event.boardId);
        }
        if (
          (event.type === 'flow-start:changed' || event.type === 'flow-start:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadFlowStarts(event.boardId);
        }
        if (
          (event.type === 'note:created' ||
            event.type === 'note:updated' ||
            event.type === 'note:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadNotes(event.boardId);
        }
        if (
          (event.type === 'section:created' ||
            event.type === 'section:updated' ||
            event.type === 'section:deleted') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadSections(event.boardId);
        }
        if (
          (event.type === 'page:created' || event.type === 'page:updated') &&
          event.boardId === activeBoardIdRef.current
        ) {
          void loadPages(event.boardId);
        }
        if (event.type === 'page:deleted' && event.boardId === activeBoardIdRef.current) {
          artboardFetchSeqRef.current.clear();
          coalescer.clear();
          reloadBoardEntities(event.boardId);
        }
      },
      onOpen: (isReconnect) => {
        if (!isReconnect && activeBoardIdRef.current) {
          reloadBoardEntities(activeBoardIdRef.current);
        }
      },
      onReconnect: () => {
        onWorkspaceChangedRef.current?.();
        artboardFetchSeqRef.current.clear();
        coalescer.clear();
        void loadBoards();
        void loadAgentActivity();
        if (activeBoardIdRef.current) {
          reloadBoardEntities(activeBoardIdRef.current);
        }
      },
    });
    wsReconnectRef.current = socket.reconnect;
    presenceSendRef.current = socket.send;
    return () => {
      artboardCoalescerRef.current = null;
      coalescer.clear();
      socket.close();
      if (mcpHighlightTimerRef.current !== null) {
        window.clearTimeout(mcpHighlightTimerRef.current);
        mcpHighlightTimerRef.current = null;
      }
    };
  }, [
    loadBoards,
    loadPages,
    loadArtboards,
    loadFlows,
    loadFlowStarts,
    loadNotes,
    loadSections,
    loadComments,
    loadVersions,
    loadBoardReferences,
    loadBoardFonts,
    reloadBoardEntities,
    markLocalMutation,
    showToast,
    cloudMode,
    workspaceId,
  ]);

  useEffect(() => {
    if (workspaceKind !== 'team') {
      setPresenceUsers([]);
      return;
    }
    const send = () => {
      presenceSendRef.current({
        type: 'presence:update',
        boardId: activeBoardId,
        editingArtboardId:
          workspaceRoleRef.current === 'viewer' ? null : editingArtboardIdRef.current,
      });
    };
    send();
    const timer = window.setInterval(send, 20_000);
    return () => window.clearInterval(timer);
  }, [workspaceKind, activeBoardId]);

  const setPresenceEditing = useCallback(
    (artboardId: string | null) => {
      editingArtboardIdRef.current = artboardId;
      if (workspaceKindRef.current !== 'team') {
        return;
      }
      presenceSendRef.current({
        type: 'presence:update',
        boardId: activeBoardIdRef.current,
        editingArtboardId: workspaceRoleRef.current === 'viewer' ? null : artboardId,
      });
    },
    [activeBoardIdRef],
  );

  const reconnectWs = useCallback(() => {
    wsReconnectRef.current();
  }, []);

  const retryBoardLoad = useCallback(() => {
    if (retryInFlightRef.current) {
      return;
    }
    retryInFlightRef.current = true;
    setBoardLoadError(null);
    const targetBoardId = activeBoardIdRef.current;
    void (async () => {
      try {
        if (!boardsLoaded || targetBoardId === null) {
          await loadBoards(targetBoardId ?? undefined);
          return;
        }
        const ok = await loadArtboards(targetBoardId);
        if (ok && activeBoardIdRef.current === targetBoardId) {
          setLoadedBoardId(targetBoardId);
          void Promise.all([
            loadPages(targetBoardId),
            loadFlows(targetBoardId),
            loadFlowStarts(targetBoardId),
            loadNotes(targetBoardId),
            loadSections(targetBoardId),
          ]);
        }
      } finally {
        retryInFlightRef.current = false;
      }
    })();
  }, [
    activeBoardIdRef,
    boardsLoaded,
    loadArtboards,
    loadBoards,
    loadPages,
    loadFlows,
    loadFlowStarts,
    loadNotes,
    loadSections,
    setLoadedBoardId,
  ]);

  return {
    boardsLoaded,
    boardLoadError,
    retryBoardLoad,
    wsStatus,
    reconnectWs,
    loadBoards,
    loadPages,
    loadArtboards,
    loadFlows,
    loadFlowStarts,
    loadNotes,
    loadSections,
    loadComments,
    loadAgentActivity,
    loadBoardReferences,
    loadBoardFonts,
    loadVersions,
    reloadBoardEntities,
    presenceUsers,
    setPresenceEditing,
  };
}
