export const MAX_LIVE_IFRAMES = 12;
export const VIRTUALIZATION_OVERSCAN_PX = 200;
export const MAX_MOUNTS_PER_FRAME = 2;
export const LOD_ENTER_ZOOM = 0.35;
export const LOD_EXIT_ZOOM = 0.4;

export function resolveRasterLodActive(zoom: number, prevActive: boolean): boolean {
  if (zoom < LOD_ENTER_ZOOM) {
    return true;
  }
  if (zoom >= LOD_EXIT_ZOOM) {
    return false;
  }
  return prevActive;
}

export interface VirtualizableRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisibleBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SelectLiveArtboardIdsOptions {
  artboards: readonly VirtualizableRect[];
  visibleBounds: VisibleBounds;
  viewportCenter: { x: number; y: number };
  hardPinnedIds?: Iterable<string>;
  editingIds?: Iterable<string>;
  agentWorkingIds?: Iterable<string>;
  selectedIds?: Iterable<string>;
  promotedOrder?: readonly string[];
  lruTimestamps?: ReadonlyMap<string, number>;
  maxLive?: number;
  thumbnailAvailableIds?: ReadonlySet<string>;
  rasterLodActive?: boolean;
}

function isRectVisible(rect: VirtualizableRect, bounds: VisibleBounds): boolean {
  return (
    rect.x + rect.width >= bounds.minX &&
    rect.x <= bounds.maxX &&
    rect.y + rect.height >= bounds.minY &&
    rect.y <= bounds.maxY
  );
}

function distSqToCenter(rect: VirtualizableRect, center: { x: number; y: number }): number {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = cx - center.x;
  const dy = cy - center.y;
  return dx * dx + dy * dy;
}

/**
 * Selects up to `maxLive` artboard IDs to keep mounted as live iframes using
 * 3-tier priority:
 * 1) Hard-pinned (`editing/inspecting > agent-working > selected > hardPinnedIds`), capped at `maxLive`.
 * 2) Explicitly promoted visible IDs (`promotedOrder`, most recent first), outranking distance.
 * 3) Remaining visible IDs closest to `viewportCenter`, tie-broken by most-recent LRU timestamp.
 */
export function selectLiveArtboardIds(options: SelectLiveArtboardIdsOptions): Set<string> {
  const {
    artboards,
    visibleBounds,
    viewportCenter,
    hardPinnedIds,
    editingIds,
    agentWorkingIds,
    selectedIds,
    promotedOrder = [],
    lruTimestamps,
    maxLive = MAX_LIVE_IFRAMES,
    thumbnailAvailableIds,
    rasterLodActive = false,
  } = options;

  const limit = Math.max(0, maxLive);
  if (limit === 0 || artboards.length === 0) {
    return new Set();
  }

  const byId = new Map<string, VirtualizableRect>();
  for (const rect of artboards) {
    byId.set(rect.id, rect);
  }

  const result = new Set<string>();

  // Tier 1: Hard-pinned (editing/inspecting > agent-working > selected > generic hardPinnedIds)
  const addHardPinnedBucket = (ids: Iterable<string> | undefined) => {
    if (!ids || result.size >= limit) {
      return;
    }
    const candidates: VirtualizableRect[] = [];
    for (const id of ids) {
      if (result.has(id)) {
        continue;
      }
      const rect = byId.get(id);
      if (rect) {
        candidates.push(rect);
      }
    }
    candidates.sort((a, b) => {
      const lruA = lruTimestamps?.get(a.id) ?? 0;
      const lruB = lruTimestamps?.get(b.id) ?? 0;
      if (lruA !== lruB) {
        return lruB - lruA;
      }
      return distSqToCenter(a, viewportCenter) - distSqToCenter(b, viewportCenter);
    });
    for (const rect of candidates) {
      if (result.size >= limit) {
        break;
      }
      result.add(rect.id);
    }
  };

  addHardPinnedBucket(editingIds);
  addHardPinnedBucket(agentWorkingIds);
  addHardPinnedBucket(selectedIds);
  addHardPinnedBucket(hardPinnedIds);

  if (result.size >= limit) {
    return result;
  }

  // Tier 2: Explicitly promoted visible IDs (recency outranks distance)
  const visibleSet = new Set<string>();
  const visibleRects: VirtualizableRect[] = [];
  for (const rect of artboards) {
    if (isRectVisible(rect, visibleBounds)) {
      visibleSet.add(rect.id);
      visibleRects.push(rect);
    }
  }

  for (const id of promotedOrder) {
    if (result.size >= limit) {
      break;
    }
    if (!result.has(id) && visibleSet.has(id)) {
      result.add(id);
    }
  }

  if (result.size >= limit) {
    return result;
  }

  // Tier 3: Remaining visible artboards closest to viewport center, tie-broken by LRU
  const remaining = visibleRects.filter((r) => !result.has(r.id));
  remaining.sort((a, b) => {
    const distDiff = distSqToCenter(a, viewportCenter) - distSqToCenter(b, viewportCenter);
    if (distDiff !== 0) {
      return distDiff;
    }
    return (lruTimestamps?.get(b.id) ?? 0) - (lruTimestamps?.get(a.id) ?? 0);
  });

  const tier3Window = remaining.slice(0, Math.max(0, limit - result.size));
  for (const rect of tier3Window) {
    if (rasterLodActive && thumbnailAvailableIds?.has(rect.id)) {
      continue;
    }
    result.add(rect.id);
  }

  return result;
}

export function computeCanvasSuspended(homeOpen: boolean, openingOut: boolean): boolean {
  return homeOpen && !openingOut;
}

export interface StepMountQueueOptions {
  liveIds: ReadonlySet<string>;
  mountedIds: ReadonlySet<string>;
  queue: readonly string[];
  maxMountsPerFrame?: number;
}

export interface StepMountQueueResult {
  mountedIds: Set<string>;
  queue: string[];
  changed: boolean;
}

export function stepMountQueue(options: StepMountQueueOptions): StepMountQueueResult {
  const { liveIds, mountedIds, queue, maxMountsPerFrame = MAX_MOUNTS_PER_FRAME } = options;
  let changed = false;

  const nextMounted = new Set<string>();
  for (const id of mountedIds) {
    if (liveIds.has(id)) {
      nextMounted.add(id);
    } else {
      changed = true;
    }
  }

  const nextQueue: string[] = [];
  const inQueue = new Set<string>();
  for (const id of queue) {
    if (liveIds.has(id) && !nextMounted.has(id) && !inQueue.has(id)) {
      nextQueue.push(id);
      inQueue.add(id);
    } else {
      changed = true;
    }
  }

  for (const id of liveIds) {
    if (!nextMounted.has(id) && !inQueue.has(id)) {
      nextQueue.push(id);
      inQueue.add(id);
      changed = true;
    }
  }

  const budget = Math.max(1, maxMountsPerFrame);
  for (let i = 0; i < budget && nextQueue.length > 0; i += 1) {
    const id = nextQueue.shift()!;
    nextMounted.add(id);
    changed = true;
  }

  return {
    mountedIds: nextMounted,
    queue: nextQueue,
    changed,
  };
}
