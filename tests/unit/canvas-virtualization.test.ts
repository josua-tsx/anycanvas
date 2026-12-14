import { describe, expect, it } from 'vitest';
import {
  computeCanvasSuspended,
  MAX_LIVE_IFRAMES,
  MAX_MOUNTS_PER_FRAME,
  selectLiveArtboardIds,
  stepMountQueue,
  VIRTUALIZATION_OVERSCAN_PX,
} from '../../src/client/lib/canvas-virtualization.js';

function makeRect(id: string, x: number, y: number, width = 375, height = 812) {
  return { id, x, y, width, height };
}

describe('canvas-virtualization selector (AC-1, AC-2, AC-3)', () => {
  it('exports expected constants', () => {
    expect(MAX_LIVE_IFRAMES).toBe(12);
    expect(VIRTUALIZATION_OVERSCAN_PX).toBe(200);
    expect(MAX_MOUNTS_PER_FRAME).toBe(2);
  });

  it('enforces strict maxLive ceiling of 12 even when hard-pinned IDs exceed 12 (marquee select all)', () => {
    const artboards = Array.from({ length: 20 }, (_, i) => makeRect(`a-${i}`, i * 420, 0));
    const selectedIds = artboards.map((a) => a.id);
    const editingIds = ['a-19'];
    const agentWorkingIds = ['a-18'];

    const live = selectLiveArtboardIds({
      artboards,
      visibleBounds: { minX: -200, minY: -200, maxX: 10000, maxY: 1200 },
      viewportCenter: { x: 200, y: 400 },
      editingIds,
      agentWorkingIds,
      selectedIds,
      maxLive: MAX_LIVE_IFRAMES,
    });

    expect(live.size).toBe(12);
    expect(live.has('a-19')).toBe(true); // editing/inspecting highest tier
    expect(live.has('a-18')).toBe(true); // agent-working second tier
  });

  it('prioritizes hardPinned > promotedOrder (outranking distance) > viewportCenter proximity > LRU', () => {
    const artboards = [
      makeRect('near-1', 0, 0),
      makeRect('near-2', 400, 0),
      makeRect('far-promoted', 5000, 0),
      makeRect('offscreen', 20000, 20000),
      makeRect('pinned-offscreen', 30000, 30000),
      makeRect('tie-a', 1000, 0),
      makeRect('tie-b', -1000, 0),
    ];

    const live = selectLiveArtboardIds({
      artboards,
      visibleBounds: { minX: -2000, minY: -500, maxX: 6000, maxY: 1500 },
      viewportCenter: { x: 187.5, y: 406 },
      hardPinnedIds: ['pinned-offscreen'],
      promotedOrder: ['far-promoted'],
      lruTimestamps: new Map([
        ['tie-b', 200],
        ['tie-a', 100],
      ]),
      maxLive: 4,
    });

    expect(live.size).toBe(4);
    expect(live.has('pinned-offscreen')).toBe(true);
    expect(live.has('far-promoted')).toBe(true); // promoted outranks distance
    expect(live.has('near-1')).toBe(true);
    expect(live.has('near-2')).toBe(true);
    expect(live.has('offscreen')).toBe(false);
  });

  it('admits <= MAX_MOUNTS_PER_FRAME per tick and cancels queued mounts that leave liveIds', () => {
    let state = stepMountQueue({
      liveIds: new Set(['a1', 'a2', 'a3', 'a4', 'a5']),
      mountedIds: new Set(),
      queue: [],
      maxMountsPerFrame: MAX_MOUNTS_PER_FRAME,
    });
    expect(state.mountedIds.size).toBe(2);
    expect(state.queue).toEqual(['a3', 'a4', 'a5']);

    // a3 and a4 leave liveIds before next tick -> cancelled cleanly
    state = stepMountQueue({
      liveIds: new Set(['a1', 'a2', 'a5']),
      mountedIds: state.mountedIds,
      queue: state.queue,
      maxMountsPerFrame: MAX_MOUNTS_PER_FRAME,
    });
    expect(Array.from(state.mountedIds).sort()).toEqual(['a1', 'a2', 'a5']);
    expect(state.queue).toEqual([]);
  });

  it('computes canvasSuspended = homeOpen && !openingOut', () => {
    expect(computeCanvasSuspended(false, false)).toBe(false);
    expect(computeCanvasSuspended(true, false)).toBe(true);
    expect(computeCanvasSuspended(true, true)).toBe(false);
    expect(computeCanvasSuspended(false, true)).toBe(false);
  });
});
