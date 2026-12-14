import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MAX_LIVE_IFRAMES,
  MAX_MOUNTS_PER_FRAME,
  selectLiveArtboardIds,
  stepMountQueue,
  type VirtualizableRect,
  type VisibleBounds,
} from '../lib/canvas-virtualization.js';

export interface UseCanvasVirtualizationOptions {
  artboards: readonly VirtualizableRect[];
  visibleBounds: VisibleBounds;
  viewportCenter: { x: number; y: number };
  editingIds?: Iterable<string>;
  agentWorkingIds?: Iterable<string>;
  selectedIds?: Iterable<string>;
  hardPinnedIds?: Iterable<string>;
  suspended?: boolean;
  maxLive?: number;
}

export function useCanvasVirtualization(options: UseCanvasVirtualizationOptions) {
  const {
    artboards,
    visibleBounds,
    viewportCenter,
    editingIds,
    agentWorkingIds,
    selectedIds,
    hardPinnedIds,
    suspended = false,
    maxLive = MAX_LIVE_IFRAMES,
  } = options;

  const [promoteVersion, setPromoteVersion] = useState(0);
  const promotedOrderRef = useRef<string[]>([]);
  const lruTimestampsRef = useRef<Map<string, number>>(new Map());
  const lruCounterRef = useRef(0);

  const promoteArtboard = useCallback((artboardId: string) => {
    promotedOrderRef.current = [
      artboardId,
      ...promotedOrderRef.current.filter((id) => id !== artboardId),
    ].slice(0, MAX_LIVE_IFRAMES * 2);
    lruCounterRef.current += 1;
    lruTimestampsRef.current.set(artboardId, lruCounterRef.current);
    setPromoteVersion((v) => v + 1);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: promoteVersion triggers recomputation on explicit promotion
  const liveArtboardIds = useMemo(() => {
    if (suspended) {
      return new Set<string>();
    }
    const selected = selectLiveArtboardIds({
      artboards,
      visibleBounds,
      viewportCenter,
      editingIds,
      agentWorkingIds,
      selectedIds,
      hardPinnedIds,
      promotedOrder: promotedOrderRef.current,
      lruTimestamps: lruTimestampsRef.current,
      maxLive,
    });
    for (const id of selected) {
      lruCounterRef.current += 1;
      lruTimestampsRef.current.set(id, lruCounterRef.current);
    }
    return selected;
  }, [
    suspended,
    artboards,
    visibleBounds,
    viewportCenter,
    editingIds,
    agentWorkingIds,
    selectedIds,
    hardPinnedIds,
    maxLive,
    promoteVersion,
  ]);

  const [mountedArtboardIds, setMountedArtboardIds] = useState<Set<string>>(() => new Set());
  const mountedRef = useRef<Set<string>>(mountedArtboardIds);
  mountedRef.current = mountedArtboardIds;
  const queueRef = useRef<string[]>([]);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (suspended || liveArtboardIds.size === 0) {
      queueRef.current = [];
      if (mountedRef.current.size > 0) {
        const empty = new Set<string>();
        mountedRef.current = empty;
        setMountedArtboardIds(empty);
      }
      return;
    }

    const runStep = () => {
      rafRef.current = null;
      const step = stepMountQueue({
        liveIds: liveArtboardIds,
        mountedIds: mountedRef.current,
        queue: queueRef.current,
        maxMountsPerFrame: MAX_MOUNTS_PER_FRAME,
      });
      queueRef.current = step.queue;
      if (step.changed) {
        mountedRef.current = step.mountedIds;
        setMountedArtboardIds(step.mountedIds);
      }
      if (step.queue.length > 0) {
        rafRef.current = window.requestAnimationFrame(runStep);
      }
    };

    runStep();

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [liveArtboardIds, suspended]);

  return {
    liveArtboardIds,
    mountedArtboardIds,
    promoteArtboard,
  };
}
