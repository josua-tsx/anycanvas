import type { Artboard } from '../../shared/types.js';

export interface CoalescedArtboardUpdate {
  boardId: string;
  artboard: Artboard;
  isLocal: boolean;
  seq: number;
}

export interface ArtboardUpdateCoalescer {
  enqueue: (entry: CoalescedArtboardUpdate) => void;
  enqueueMany: (entries: readonly CoalescedArtboardUpdate[]) => void;
  flushNow: () => void;
  cancel: (artboardId: string) => void;
  clear: () => void;
  pendingCount: () => number;
}

/**
 * Merges an incoming artboard snapshot with an existing record while preserving
 * newer local layout geometry (drag/resize/preset updates).
 */
export function mergeArtboardWithLayoutFreshness(
  existing: Artboard | undefined,
  incoming: Artboard,
): Artboard {
  if (existing && existing.updatedAt > incoming.updatedAt) {
    return {
      ...incoming,
      x: existing.x,
      y: existing.y,
      width: existing.width,
      height: existing.height,
      viewportPreset: existing.viewportPreset,
      updatedAt: existing.updatedAt,
    };
  }
  return incoming;
}

/**
 * Applies a batch of committed artboard snapshots in a single array update.
 * Preserves insertion order for new artboards and layout freshness for existing ones.
 */
export function applyArtboardBatch(
  prev: readonly Artboard[],
  incomingList: readonly Artboard[],
): Artboard[] {
  if (incomingList.length === 0) {
    return prev as Artboard[];
  }
  const indexById = new Map<string, number>();
  for (let i = 0; i < prev.length; i += 1) {
    indexById.set(prev[i]!.id, i);
  }

  const next = prev.slice();
  for (const incoming of incomingList) {
    const existingIdx = indexById.get(incoming.id);
    if (existingIdx === undefined) {
      indexById.set(incoming.id, next.length);
      next.push(incoming);
      continue;
    }
    next[existingIdx] = mergeArtboardWithLayoutFreshness(next[existingIdx], incoming);
  }
  return next;
}

/**
 * Coalesces rapid bursts of artboard updates within a single tick (microtask by default)
 * into one batched commit callback. Deduplicates by `artboard.id`, preserving arrival
 * order and keeping `isLocal = false` if any coalesced update for that artboard was remote.
 */
export function createArtboardUpdateCoalescer(
  onFlush: (entries: CoalescedArtboardUpdate[]) => void,
  schedule: (cb: () => void) => void = (cb) => queueMicrotask(cb),
): ArtboardUpdateCoalescer {
  const pending = new Map<string, CoalescedArtboardUpdate>();
  let scheduled = false;

  const flushNow = () => {
    scheduled = false;
    if (pending.size === 0) {
      return;
    }
    const batch = Array.from(pending.values());
    pending.clear();
    onFlush(batch);
  };

  const scheduleFlush = () => {
    if (!scheduled) {
      scheduled = true;
      schedule(flushNow);
    }
  };

  const put = (entry: CoalescedArtboardUpdate) => {
    const existing = pending.get(entry.artboard.id);
    if (existing) {
      pending.set(entry.artboard.id, {
        ...entry,
        isLocal: existing.isLocal && entry.isLocal,
      });
      return;
    }
    pending.set(entry.artboard.id, entry);
  };

  return {
    enqueue: (entry) => {
      put(entry);
      scheduleFlush();
    },
    enqueueMany: (entries) => {
      if (entries.length === 0) {
        return;
      }
      for (const entry of entries) {
        put(entry);
      }
      scheduleFlush();
    },
    flushNow,
    cancel: (artboardId) => {
      pending.delete(artboardId);
    },
    clear: () => {
      pending.clear();
    },
    pendingCount: () => pending.size,
  };
}
