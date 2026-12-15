import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeAgentClientName } from '../../shared/agent-name.js';
import type { AgentActivitySnapshot, Artboard, StoreChangeEvent } from '../../shared/types.js';
import {
  deriveLiveCursorTargets,
  LIVE_CURSOR_FLOURISH_MS,
  type LiveCursorMotionMode,
  type LiveCursorTargets,
  type LiveEditCursorTarget,
  type LiveFlourishEntry,
  resolveLiveCursorMotionMode,
} from '../lib/live-cursor-state.js';

export interface UseLiveAgentCursorsOptions {
  agentActivity: AgentActivitySnapshot;
  activeBoardId: string | null;
  artboards: readonly Artboard[];
  reduceMotion: boolean;
  cloudMotion: boolean;
}

export interface ArtboardChangedMeta {
  isLocal?: boolean;
}

export interface UseLiveAgentCursorsResult {
  liveCursorTargets: LiveCursorTargets;
  editTargetByArtboardId: ReadonlyMap<string, LiveEditCursorTarget>;
  activeWorkingArtboardIds: ReadonlySet<string>;
  cursorMotionMode: LiveCursorMotionMode;
  handleArtboardChangedEvent: (event: StoreChangeEvent, meta?: ArtboardChangedMeta) => void;
  handleArtboardChangedEventRef: MutableRefObject<
    (event: StoreChangeEvent, meta?: ArtboardChangedMeta) => void
  >;
}

function usePrefersReducedMotion(): boolean {
  const [prefers, setPrefers] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setPrefers(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return prefers;
}

export function useLiveAgentCursors({
  agentActivity,
  activeBoardId,
  artboards,
  reduceMotion,
  cloudMotion,
}: UseLiveAgentCursorsOptions): UseLiveAgentCursorsResult {
  const prefersReducedMotion = usePrefersReducedMotion();
  const [clearedArtboardIds, setClearedArtboardIds] = useState<Set<string>>(() => new Set());
  const [clearedBuildCount, setClearedBuildCount] = useState(0);
  const [flourishes, setFlourishes] = useState<Map<string, LiveFlourishEntry>>(() => new Map());
  const flourishTimersRef = useRef<Map<string, number>>(new Map());

  // Reset per-event cleared state when no tools are in-flight or board switches.
  useEffect(() => {
    if (agentActivity.activeCount <= 0 || !activeBoardId) {
      setClearedArtboardIds((prev) => (prev.size === 0 ? prev : new Set()));
      setClearedBuildCount((prev) => (prev === 0 ? prev : 0));
    }
  }, [agentActivity.activeCount, activeBoardId]);

  // Cancel all active flourishes on board switch or unmount.
  useEffect(() => {
    void activeBoardId;
    for (const timer of flourishTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    flourishTimersRef.current.clear();
    setFlourishes((prev) => (prev.size === 0 ? prev : new Map()));
  }, [activeBoardId]);

  useEffect(() => {
    return () => {
      for (const timer of flourishTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      flourishTimersRef.current.clear();
    };
  }, []);

  const liveCursorTargets = useMemo(
    () =>
      deriveLiveCursorTargets(agentActivity, activeBoardId, artboards, {
        clearedArtboardIds,
        clearedBuildCount,
        flourishes,
      }),
    [agentActivity, activeBoardId, artboards, clearedArtboardIds, clearedBuildCount, flourishes],
  );

  const editTargetByArtboardId = useMemo(() => {
    const map = new Map<string, LiveEditCursorTarget>();
    for (const target of liveCursorTargets.editTargets) {
      map.set(target.artboardId, target);
    }
    return map;
  }, [liveCursorTargets.editTargets]);

  const activeWorkingArtboardIds = useMemo(() => {
    const ids = new Set<string>();
    for (const target of liveCursorTargets.editTargets) {
      if (target.phase === 'active') {
        ids.add(target.artboardId);
      }
    }
    return ids;
  }, [liveCursorTargets.editTargets]);

  const cursorMotionMode = useMemo(
    () =>
      resolveLiveCursorMotionMode({
        reduceMotion,
        prefersReducedMotion,
        cloudMotion,
      }),
    [reduceMotion, prefersReducedMotion, cloudMotion],
  );

  const handleArtboardChangedEvent = useCallback(
    (event: StoreChangeEvent, meta?: ArtboardChangedMeta) => {
      if (event.type !== 'artboard:changed' || !activeBoardId || event.boardId !== activeBoardId) {
        return;
      }

      const nowMs = Date.now();
      const matchingMcpEvent = agentActivity.recentEvents.find((e) => {
        if (e.toolName !== 'create_artboards' && e.toolName !== 'update_artboard') {
          return false;
        }
        if (e.boardId && e.boardId !== activeBoardId) {
          return false;
        }
        if (e.toolName === 'update_artboard' && e.artboardId && e.artboardId !== event.entityId) {
          return false;
        }
        if (e.status === 'running') {
          return true;
        }
        if (e.status === 'ok' && e.finishedAt) {
          const finishedMs = Date.parse(e.finishedAt);
          return !Number.isNaN(finishedMs) && nowMs - finishedMs <= 5_000;
        }
        return false;
      });

      const hasRunningEdit = agentActivity.recentEvents.some(
        (e) =>
          e.status === 'running' &&
          e.toolName === 'update_artboard' &&
          e.artboardId === event.entityId,
      );
      if (hasRunningEdit) {
        setClearedArtboardIds((prev) => {
          if (prev.has(event.entityId)) {
            return prev;
          }
          const next = new Set(prev);
          next.add(event.entityId);
          return next;
        });
      }

      const hasRunningCreate = agentActivity.recentEvents.some(
        (e) =>
          e.status === 'running' &&
          e.toolName === 'create_artboards' &&
          e.boardId === activeBoardId,
      );
      if (hasRunningCreate) {
        setClearedBuildCount((prev) => prev + 1);
      }

      // Only spawn arrival flourish for non-local writes backed by active/just-completed MCP write activity.
      if (meta?.isLocal || !matchingMcpEvent) {
        return;
      }

      const existingTimer = flourishTimersRef.current.get(event.entityId);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }

      const entry: LiveFlourishEntry = {
        artboardId: event.entityId,
        agentName:
          normalizeAgentClientName(matchingMcpEvent.agentName) ??
          normalizeAgentClientName(agentActivity.agentName) ??
          'MCP Agent',
        kind: matchingMcpEvent.toolName === 'create_artboards' ? 'create' : 'update',
        expiresAt: nowMs + LIVE_CURSOR_FLOURISH_MS,
      };
      setFlourishes((prev) => {
        const next = new Map(prev);
        next.set(event.entityId, entry);
        return next;
      });

      const timer = window.setTimeout(() => {
        flourishTimersRef.current.delete(event.entityId);
        setFlourishes((prev) => {
          if (!prev.has(event.entityId)) {
            return prev;
          }
          const next = new Map(prev);
          next.delete(event.entityId);
          return next;
        });
      }, LIVE_CURSOR_FLOURISH_MS);
      flourishTimersRef.current.set(event.entityId, timer);
    },
    [activeBoardId, agentActivity],
  );

  const handleArtboardChangedEventRef = useRef(handleArtboardChangedEvent);
  handleArtboardChangedEventRef.current = handleArtboardChangedEvent;

  return {
    liveCursorTargets,
    editTargetByArtboardId,
    activeWorkingArtboardIds,
    cursorMotionMode,
    handleArtboardChangedEvent,
    handleArtboardChangedEventRef,
  };
}
