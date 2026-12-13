import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentActivitySnapshot, Artboard, StoreChangeEvent } from '../../shared/types.js';
import {
  deriveLiveCursorTargets,
  type LiveCursorMotionMode,
  type LiveCursorTargets,
  type LiveEditCursorTarget,
  resolveLiveCursorMotionMode,
} from '../lib/live-cursor-state.js';

export interface UseLiveAgentCursorsOptions {
  agentActivity: AgentActivitySnapshot;
  activeBoardId: string | null;
  artboards: readonly Artboard[];
  reduceMotion: boolean;
  cloudMotion: boolean;
}

export interface UseLiveAgentCursorsResult {
  liveCursorTargets: LiveCursorTargets;
  editTargetByArtboardId: ReadonlyMap<string, LiveEditCursorTarget>;
  cursorMotionMode: LiveCursorMotionMode;
  handleArtboardChangedEvent: (event: StoreChangeEvent) => void;
  handleArtboardChangedEventRef: MutableRefObject<(event: StoreChangeEvent) => void>;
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

  // Reset per-event cleared state when no tools are in-flight or board switches.
  useEffect(() => {
    if (agentActivity.activeCount <= 0 || !activeBoardId) {
      setClearedArtboardIds((prev) => (prev.size === 0 ? prev : new Set()));
      setClearedBuildCount((prev) => (prev === 0 ? prev : 0));
    }
  }, [agentActivity.activeCount, activeBoardId]);

  const liveCursorTargets = useMemo(
    () =>
      deriveLiveCursorTargets(agentActivity, activeBoardId, artboards, {
        clearedArtboardIds,
        clearedBuildCount,
      }),
    [agentActivity, activeBoardId, artboards, clearedArtboardIds, clearedBuildCount],
  );

  const editTargetByArtboardId = useMemo(() => {
    const map = new Map<string, LiveEditCursorTarget>();
    for (const target of liveCursorTargets.editTargets) {
      map.set(target.artboardId, target);
    }
    return map;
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
    (event: StoreChangeEvent) => {
      if (event.type !== 'artboard:changed' || !activeBoardId || event.boardId !== activeBoardId) {
        return;
      }
      const isEditMatch = agentActivity.recentEvents.some(
        (e) =>
          e.status === 'running' &&
          e.toolName === 'update_artboard' &&
          e.artboardId === event.entityId,
      );
      if (isEditMatch) {
        setClearedArtboardIds((prev) => {
          if (prev.has(event.entityId)) {
            return prev;
          }
          const next = new Set(prev);
          next.add(event.entityId);
          return next;
        });
        return;
      }
      const hasRunningCreate = agentActivity.recentEvents.some(
        (e) =>
          e.status === 'running' && e.toolName === 'create_artboard' && e.boardId === activeBoardId,
      );
      if (hasRunningCreate) {
        setClearedBuildCount((prev) => prev + 1);
      }
    },
    [activeBoardId, agentActivity.recentEvents],
  );

  const handleArtboardChangedEventRef = useRef<(event: StoreChangeEvent) => void>(() => {});
  handleArtboardChangedEventRef.current = handleArtboardChangedEvent;

  return {
    liveCursorTargets,
    editTargetByArtboardId,
    cursorMotionMode,
    handleArtboardChangedEvent,
    handleArtboardChangedEventRef,
  };
}
