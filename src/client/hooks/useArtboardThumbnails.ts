import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Artboard,
  BoardFont,
  PublicRuntimeConfig,
  ThumbnailReadyWsMessage,
  WorkspacePlan,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import {
  MAX_LIVE_IFRAMES,
  VIRTUALIZATION_OVERSCAN_PX,
  type VisibleBounds,
} from '../lib/canvas-virtualization.js';
import { computeVisibleBounds } from './useAppStageHelpers.js';
import type { CameraState } from './useCamera.js';

const MAX_ENSURE_BATCH = 24;

export function isThumbnailWarmingEligible(
  runtimeConfig: PublicRuntimeConfig,
  workspacePlan?: WorkspacePlan | null,
): boolean {
  if (!runtimeConfig.capabilities.chromiumVision) {
    return false;
  }
  if (runtimeConfig.mode === 'cloud') {
    return workspacePlan === 'pro';
  }
  return true;
}

function isRectVisible(
  artboard: Pick<Artboard, 'x' | 'y' | 'width' | 'height'>,
  bounds: VisibleBounds,
): boolean {
  return (
    artboard.x + artboard.width >= bounds.minX &&
    artboard.x <= bounds.maxX &&
    artboard.y + artboard.height >= bounds.minY &&
    artboard.y <= bounds.maxY
  );
}

export interface UseArtboardThumbnailsOptions {
  boardId: string | null;
  artboards: readonly Artboard[];
  boardTokensCss: string;
  boardFonts: readonly BoardFont[];
  camera: CameraState;
  viewportSize: { width: number; height: number };
  runtimeConfig: PublicRuntimeConfig;
  workspacePlan?: WorkspacePlan | null;
  rasterLodActive?: boolean;
  suspended?: boolean;
}

export function useArtboardThumbnails({
  boardId,
  artboards,
  boardTokensCss,
  boardFonts,
  camera,
  viewportSize,
  runtimeConfig,
  workspacePlan,
  rasterLodActive = false,
  suspended = false,
}: UseArtboardThumbnailsOptions) {
  const [cachedUrlsByArtboardId, setCachedUrlsByArtboardId] = useState<Record<string, string>>({});
  const [serverUnavailable, setServerUnavailable] = useState(false);
  const [batchTick, setBatchTick] = useState(0);

  const eligible = !serverUnavailable && isThumbnailWarmingEligible(runtimeConfig, workspacePlan);

  const lastRequestedSigRef = useRef<Map<string, string>>(new Map());
  const lastSeenVisualSigRef = useRef<Map<string, string>>(new Map());
  const inFlightIdsRef = useRef<Set<string>>(new Set());

  const fontSig = useMemo(
    () =>
      boardFonts
        .map((f) => f.assetKey)
        .sort()
        .join(','),
    [boardFonts],
  );

  // Preserve last-known thumbnailUrl across artboard state updates (preventing blank flashes)
  useEffect(() => {
    setCachedUrlsByArtboardId((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const artboard of artboards) {
        if (artboard.thumbnailUrl && next[artboard.id] !== artboard.thumbnailUrl) {
          next[artboard.id] = artboard.thumbnailUrl;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [artboards]);

  const applyThumbnailReady = useCallback((msg: ThumbnailReadyWsMessage) => {
    setCachedUrlsByArtboardId((prev) => {
      if (prev[msg.artboardId] === msg.thumbnailUrl) {
        return prev;
      }
      return { ...prev, [msg.artboardId]: msg.thumbnailUrl };
    });
    inFlightIdsRef.current.delete(msg.artboardId);
  }, []);

  const visibleBounds = useMemo(
    () => computeVisibleBounds(camera, viewportSize, VIRTUALIZATION_OVERSCAN_PX),
    [camera, viewportSize],
  );

  useEffect(() => {
    const needsCanvasThumbnails = rasterLodActive || artboards.length > MAX_LIVE_IFRAMES;
    if (!boardId || !eligible || suspended || !needsCanvasThumbnails) {
      return;
    }

    void batchTick;
    const toEnsure: Array<{ id: string; sig: string }> = [];
    let hasMore = false;
    for (const artboard of artboards) {
      if (!isRectVisible(artboard, visibleBounds)) {
        continue;
      }
      const resolvedUrl = artboard.thumbnailUrl ?? cachedUrlsByArtboardId[artboard.id] ?? null;
      const sig = `${artboard.currentVersionId}:${Math.round(artboard.width)}x${Math.round(artboard.height)}:${boardTokensCss}:${fontSig}`;
      const prevSeenSig = lastSeenVisualSigRef.current.get(artboard.id);
      lastSeenVisualSigRef.current.set(artboard.id, sig);
      const visualChanged = prevSeenSig !== undefined && prevSeenSig !== sig;
      const needsWarm = !resolvedUrl || artboard.thumbnailStale === true || visualChanged;
      if (!needsWarm) {
        continue;
      }
      if (inFlightIdsRef.current.has(artboard.id)) {
        continue;
      }
      if (lastRequestedSigRef.current.get(artboard.id) === sig) {
        continue;
      }
      if (toEnsure.length >= MAX_ENSURE_BATCH) {
        hasMore = true;
        break;
      }
      toEnsure.push({ id: artboard.id, sig });
    }

    if (toEnsure.length === 0) {
      return;
    }

    const ids = toEnsure.map((item) => item.id);
    for (const item of toEnsure) {
      inFlightIdsRef.current.add(item.id);
      lastRequestedSigRef.current.set(item.id, item.sig);
    }

    let cancelled = false;
    void api
      .ensureBoardThumbnails(boardId, { artboardIds: ids, priority: 'normal' })
      .then((res) => {
        if (cancelled) {
          return;
        }
        if (!res.available) {
          setServerUnavailable(true);
          return;
        }
        const readyEntries = Object.entries(res.ready);
        if (readyEntries.length > 0) {
          setCachedUrlsByArtboardId((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const [id, url] of readyEntries) {
              if (next[id] !== url) {
                next[id] = url;
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
        if (hasMore) {
          setBatchTick((prev) => prev + 1);
        }
      })
      .catch(() => {
        // Best-effort warming; allow retry on next state change
        for (const item of toEnsure) {
          lastRequestedSigRef.current.delete(item.id);
        }
      })
      .finally(() => {
        for (const id of ids) {
          inFlightIdsRef.current.delete(id);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    boardId,
    eligible,
    suspended,
    rasterLodActive,
    artboards,
    visibleBounds,
    cachedUrlsByArtboardId,
    boardTokensCss,
    fontSig,
    batchTick,
  ]);

  const thumbnailUrlByArtboardId = useMemo(() => {
    const map: Record<string, string> = { ...cachedUrlsByArtboardId };
    for (const artboard of artboards) {
      if (artboard.thumbnailUrl && !map[artboard.id]) {
        map[artboard.id] = artboard.thumbnailUrl;
      }
    }
    return map;
  }, [artboards, cachedUrlsByArtboardId]);

  const thumbnailAvailableIds = useMemo(() => {
    const set = new Set<string>();
    for (const [id, url] of Object.entries(thumbnailUrlByArtboardId)) {
      if (url) {
        set.add(id);
      }
    }
    return set;
  }, [thumbnailUrlByArtboardId]);

  return {
    eligible,
    thumbnailUrlByArtboardId,
    thumbnailAvailableIds,
    applyThumbnailReady,
  };
}
