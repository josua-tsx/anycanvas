import { describe, expect, it, vi } from 'vitest';
import {
  clearSeededCompiledArtboardCss,
  getSeededCompiledArtboardCss,
  seedCompiledArtboardCss,
} from '../../src/client/hooks/useCompiledArtboardCss.js';
import {
  applyArtboardBatch,
  type CoalescedArtboardUpdate,
  createArtboardUpdateCoalescer,
  mergeArtboardWithLayoutFreshness,
} from '../../src/client/lib/board-sync-batch.js';
import type { Artboard } from '../../src/shared/types.js';

function makeArtboard(overrides: Partial<Artboard> = {}): Artboard {
  return {
    id: overrides.id ?? 'a1',
    boardId: overrides.boardId ?? 'b1',
    idempotencyKey: null,
    title: overrides.title ?? 'Screen',
    html: overrides.html ?? '<div>hi</div>',
    tokensCss: '',
    tweakControls: [],
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
    viewportPreset: 'desktop',
    status: 'draft',
    source: {},
    currentVersionId: overrides.currentVersionId ?? 'v1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('board-sync-batch helpers', () => {
  it('preserves newer local layout geometry when merging older incoming snapshots', () => {
    const existing = makeArtboard({
      id: 'a1',
      title: 'Old Title',
      x: 500,
      y: 300,
      width: 768,
      viewportPreset: 'tablet',
      updatedAt: '2026-01-01T00:00:10.000Z',
    });
    const staleIncoming = makeArtboard({
      id: 'a1',
      title: 'New Title',
      x: 0,
      y: 0,
      width: 1280,
      viewportPreset: 'desktop',
      updatedAt: '2026-01-01T00:00:05.000Z',
    });

    const merged = mergeArtboardWithLayoutFreshness(existing, staleIncoming);
    expect(merged.title).toBe('New Title');
    expect(merged.x).toBe(500);
    expect(merged.y).toBe(300);
    expect(merged.width).toBe(768);
    expect(merged.viewportPreset).toBe('tablet');
    expect(merged.updatedAt).toBe('2026-01-01T00:00:10.000Z');
  });

  it('applies batch updates and inserts in a single pass', () => {
    const prev = [makeArtboard({ id: 'a1', title: 'v1' }), makeArtboard({ id: 'a2', title: 'A2' })];
    const next = applyArtboardBatch(prev, [
      makeArtboard({ id: 'a1', title: 'v2' }),
      makeArtboard({ id: 'a3', title: 'A3' }),
      makeArtboard({ id: 'a4', title: 'A4' }),
    ]);
    expect(next.map((a) => `${a.id}:${a.title}`)).toEqual(['a1:v2', 'a2:A2', 'a3:A3', 'a4:A4']);
    expect(applyArtboardBatch(prev, [])).toBe(prev);
  });

  it('coalesces bursts of 12 updates into 1 flush, dedupes IDs, and cancels deleted items', () => {
    const flushed: CoalescedArtboardUpdate[][] = [];
    const scheduled: Array<() => void> = [];
    const coalescer = createArtboardUpdateCoalescer(
      (batch) => flushed.push(batch),
      (cb) => scheduled.push(cb),
    );

    for (let i = 1; i <= 12; i += 1) {
      coalescer.enqueue({
        boardId: 'b1',
        artboard: makeArtboard({ id: `s${i}`, title: `Screen ${i}` }),
        isLocal: false,
        seq: 1,
      });
    }
    // Duplicate update on s1 with local=true should keep isLocal=false (remote wins)
    coalescer.enqueue({
      boardId: 'b1',
      artboard: makeArtboard({ id: 's1', title: 'Screen 1 updated' }),
      isLocal: true,
      seq: 2,
    });
    // Cancel deleted s3 before flush
    coalescer.cancel('s3');

    expect(scheduled).toHaveLength(1);
    expect(flushed).toHaveLength(0);
    expect(coalescer.pendingCount()).toBe(11);

    scheduled.shift()?.();
    expect(flushed).toHaveLength(1);
    expect(flushed[0]).toHaveLength(11);
    expect(flushed[0]?.find((e) => e.artboard.id === 's1')?.artboard.title).toBe(
      'Screen 1 updated',
    );
    expect(flushed[0]?.find((e) => e.artboard.id === 's1')?.isLocal).toBe(false);
    expect(flushed[0]?.some((e) => e.artboard.id === 's3')).toBe(false);
  });

  it('seeds and clears compiled CSS entries keyed by artboardId:versionId', () => {
    clearSeededCompiledArtboardCss();
    seedCompiledArtboardCss('a1', 'v1', '.p-4{padding:1rem}');
    expect(getSeededCompiledArtboardCss('a1', 'v1')).toEqual({
      status: 'ready',
      css: '.p-4{padding:1rem}',
    });
    expect(getSeededCompiledArtboardCss('a1', 'v2')).toBeUndefined();
    clearSeededCompiledArtboardCss();
    expect(getSeededCompiledArtboardCss('a1', 'v1')).toBeUndefined();
    vi.restoreAllMocks();
  });
});
