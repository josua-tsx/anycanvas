import { describe, expect, it } from 'vitest';
import { buildWatchItinerary } from '../../src/client/lib/watch-itinerary.js';
import type { Flow } from '../../src/shared/types.js';

function makeFlow(
  id: string,
  fromArtboardId: string,
  toArtboardId: string,
  overrides: Partial<Flow> = {},
): Flow {
  return {
    id,
    boardId: 'board-1',
    fromArtboardId,
    toArtboardId,
    triggerSelector: `#btn-${id}`,
    triggerSnippet: `Go ${toArtboardId}`,
    label: `To ${toArtboardId}`,
    transition: 'fade',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

describe('watch-itinerary (AC-7)', () => {
  it('returns empty itinerary with calm reason when flows are empty or origin has 0 outgoing flows', () => {
    expect(
      buildWatchItinerary({
        flows: [],
        startArtboardId: 'a1',
        mode: 'all-paths',
      }),
    ).toEqual({
      mode: 'all-paths',
      startArtboardId: 'a1',
      steps: [],
      visitedArtboardIds: ['a1'],
      isEmpty: true,
      emptyReason: 'No outgoing prototype flows from this screen.',
    });

    expect(
      buildWatchItinerary({
        flows: [makeFlow('f1', 'a2', 'a3')],
        startArtboardId: 'a1',
        mode: 'this-path',
      }).isEmpty,
    ).toBe(true);
  });

  it('performs cycle-safe DFS in all-paths mode for self-loops, 2-cycles, and diamonds', () => {
    const flows = [
      makeFlow('f1', 'A', 'B'),
      makeFlow('f2', 'B', 'A'), // 2-cycle back to A
      makeFlow('f3', 'B', 'D'),
      makeFlow('f4', 'A', 'C'),
      makeFlow('f5', 'C', 'D'),
      makeFlow('f6', 'D', 'D'), // self-loop on D
    ];

    const res = buildWatchItinerary({
      flows,
      startArtboardId: 'A',
      mode: 'all-paths',
    });

    expect(res.isEmpty).toBe(false);
    expect(res.steps.map((s) => s.flowId)).toEqual(['f1', 'f2', 'f3', 'f6', 'f4', 'f5']);
    expect(res.visitedArtboardIds).toEqual(['A', 'B', 'D', 'C']);
  });

  it('follows a single linear path in this-path mode, preferring activeFlowId on first hop and stopping on cycles', () => {
    const flows = [
      makeFlow('f1', 'A', 'B'),
      makeFlow('f2', 'A', 'C'),
      makeFlow('f3', 'C', 'D'),
      makeFlow('f4', 'D', 'A'),
    ];

    const res = buildWatchItinerary({
      flows,
      startArtboardId: 'A',
      activeFlowId: 'f2',
      mode: 'this-path',
    });

    expect(res.isEmpty).toBe(false);
    expect(res.steps.map((s) => s.flowId)).toEqual(['f2', 'f3', 'f4']);
    expect(res.visitedArtboardIds).toEqual(['A', 'C', 'D']);
  });

  it('falls back to first artboard with outgoing flows when startArtboardId is null', () => {
    const flows = [makeFlow('f1', 'B', 'C')];
    const res = buildWatchItinerary({
      flows,
      startArtboardId: null,
      artboardIds: ['A', 'B', 'C'],
      mode: 'this-path',
    });

    expect(res.startArtboardId).toBe('B');
    expect(res.isEmpty).toBe(false);
    expect(res.steps.map((s) => s.flowId)).toEqual(['f1']);
  });
});
