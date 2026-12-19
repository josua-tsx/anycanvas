import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Artboard,
  Board,
  BoardFont,
  PublicRuntimeConfig,
  WorkspacePlan,
} from '../../shared/types.js';
import {
  MAX_LIVE_IFRAMES,
  MAX_MOUNTS_PER_FRAME,
  resolveRasterLodActive,
  selectLiveArtboardIds,
  stepMountQueue,
  VIRTUALIZATION_OVERSCAN_PX,
  type VirtualizableRect,
  type VisibleBounds,
} from '../lib/canvas-virtualization.js';
import type { ToolMode } from '../lib/iframe-bridge.js';
import { computeVisibleBounds } from './useAppStageHelpers.js';
import { useArtboardThumbnails } from './useArtboardThumbnails.js';
import type { CameraState } from './useCamera.js';
import { useCompiledArtboardCss } from './useCompiledArtboardCss.js';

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
  zoom?: number;
  thumbnailAvailableIds?: ReadonlySet<string>;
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
    zoom = 1,
    thumbnailAvailableIds,
  } = options;

  const [rasterLodActive, setRasterLodActive] = useState<boolean>(() =>
    resolveRasterLodActive(zoom, false),
  );
  useEffect(() => {
    setRasterLodActive((prev) => {
      const next = resolveRasterLodActive(zoom, prev);
      return next === prev ? prev : next;
    });
  }, [zoom]);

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
      thumbnailAvailableIds,
      rasterLodActive,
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
    thumbnailAvailableIds,
    rasterLodActive,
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
    rasterLodActive,
  };
}

export function useBoardVirtualizationAndCss(options: {
  activeBoard: Board | null;
  artboards: readonly Artboard[];
  boardFonts: readonly BoardFont[];
  camera: CameraState;
  viewportSize: { width: number; height: number };
  runtimeConfig: PublicRuntimeConfig;
  workspacePlan?: WorkspacePlan | null;
  renamingArtboardId?: string | null;
  tweakArtboardId?: string | null;
  rightDrawer?: string | null;
  agentWorkingIds?: Iterable<string>;
  selectedIds?: Iterable<string>;
  suspended: boolean;
  toolMode: ToolMode;
  previewHtmlByArtboardId: Record<string, string>;
}) {
  const {
    activeBoard,
    artboards,
    boardFonts,
    camera,
    viewportSize,
    runtimeConfig,
    workspacePlan,
    renamingArtboardId,
    tweakArtboardId,
    rightDrawer,
    agentWorkingIds,
    selectedIds,
    suspended,
    toolMode,
    previewHtmlByArtboardId,
  } = options;

  const [boardRasterLodActive, setBoardRasterLodActive] = useState<boolean>(() =>
    resolveRasterLodActive(camera.zoom, false),
  );
  useEffect(() => {
    setBoardRasterLodActive((prev) => {
      const next = resolveRasterLodActive(camera.zoom, prev);
      return next === prev ? prev : next;
    });
  }, [camera.zoom]);

  const { thumbnailUrlByArtboardId, thumbnailAvailableIds } = useArtboardThumbnails({
    boardId: activeBoard?.id ?? null,
    artboards,
    boardTokensCss: activeBoard?.tokensCss ?? '',
    boardFonts,
    camera,
    viewportSize,
    runtimeConfig,
    workspacePlan,
    rasterLodActive: boardRasterLodActive,
    suspended,
  });

  const visibleBounds = useMemo(
    () => computeVisibleBounds(camera, viewportSize, VIRTUALIZATION_OVERSCAN_PX),
    [camera, viewportSize],
  );
  const viewportCenter = useMemo(
    () => ({
      x: (viewportSize.width / 2 - camera.panX) / Math.max(camera.zoom, 0.1),
      y: (viewportSize.height / 2 - camera.panY) / Math.max(camera.zoom, 0.1),
    }),
    [camera, viewportSize],
  );
  const editingIds = useMemo(() => {
    const ids: string[] = [];
    if (renamingArtboardId) ids.push(renamingArtboardId);
    if (tweakArtboardId && rightDrawer === 'artboard-inspect') ids.push(tweakArtboardId);
    return ids;
  }, [renamingArtboardId, tweakArtboardId, rightDrawer]);

  const { liveArtboardIds, mountedArtboardIds, promoteArtboard, rasterLodActive } =
    useCanvasVirtualization({
      artboards,
      visibleBounds,
      viewportCenter,
      editingIds,
      agentWorkingIds,
      selectedIds,
      suspended,
      zoom: camera.zoom,
      thumbnailAvailableIds,
    });

  const buildUrl = useCallback(
    (artboardId: string, versionId: string) =>
      `/api/artboards/${encodeURIComponent(artboardId)}/compiled-css?v=${encodeURIComponent(versionId)}&cv=1`,
    [],
  );

  const boardId = activeBoard?.id ?? null;
  const buildBatchUrl = useMemo(() => {
    if (!boardId) {
      return undefined;
    }
    return (items: ReadonlyArray<{ artboardId: string; versionId: string }>) => {
      const encoded = items
        .map(
          ({ artboardId, versionId }) =>
            `${encodeURIComponent(artboardId)}:${encodeURIComponent(versionId)}`,
        )
        .join(',');
      return `/api/boards/${encodeURIComponent(boardId)}/compiled-css?items=${encodeURIComponent(encoded)}&cv=1`;
    };
  }, [boardId]);

  const { hydratedArtboardIds, pendingCssArtboardIds, precompiledCssByArtboardId } =
    useCompiledArtboardCss({
      artboards,
      liveArtboardIds,
      mountedArtboardIds,
      toolMode,
      previewHtmlByArtboardId,
      buildUrl,
      buildBatchUrl,
    });

  return {
    hydratedArtboardIds,
    pendingCssArtboardIds,
    precompiledCssByArtboardId,
    promoteArtboard,
    rasterLodActive,
    thumbnailUrlByArtboardId,
  };
}
