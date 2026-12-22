import { describe, expect, it } from 'vitest';
import {
  clusterPrototypeFlows,
  resolveInitialPrototypeScreen,
} from '../../src/client/lib/prototype-flows.js';
import type { Artboard, BoardFlowStart, Flow } from '../../src/shared/types.js';

function makeArtboard(id: string, title: string, pageId = 'p1'): Artboard {
  return {
    id,
    boardId: 'b1',
    pageId,
    idempotencyKey: null,
    title,
    html: '<div></div>',
    tokensCss: null,
    tweakControls: [],
    x: 0,
    y: 0,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
    status: 'draft',
    source: {},
    currentVersionId: 'v1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeFlow(id: string, fromArtboardId: string, toArtboardId: string): Flow {
  return {
    id,
    boardId: 'b1',
    fromArtboardId,
    toArtboardId,
    triggerSelector: '#btn',
    triggerSnippet: '<button id="btn">Tap</button>',
    label: 'Tap',
    transition: 'instant',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeFlowStart(
  id: string,
  artboardId: string,
  name: string,
  position: number,
  pageId = 'p1',
): BoardFlowStart {
  return {
    id,
    boardId: 'b1',
    artboardId,
    pageId,
    name,
    position,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('clusterPrototypeFlows', () => {
  it('clusters explicit pinned flow starts first (BFS order) then auto-derives remaining connected components and separates unlinked screens', () => {
    const a = makeArtboard('a', 'Welcome');
    const b = makeArtboard('b', 'Home');
    const c = makeArtboard('c', 'Detail');
    const d = makeArtboard('d', 'Sandbox');
    const e = makeArtboard('e', 'Cart');
    const f = makeArtboard('f', 'Confirm');

    const flows = [makeFlow('f1', 'a', 'c'), makeFlow('f2', 'c', 'b'), makeFlow('f3', 'e', 'f')];
    const flowStarts = [makeFlowStart('fs1', 'a', 'Onboarding', 0)];

    const result = clusterPrototypeFlows({
      pageArtboards: [a, b, c, d, e, f],
      flows,
      flowStarts,
    });

    expect(result.namedFlows).toHaveLength(2);
    expect(result.namedFlows[0]).toMatchObject({
      id: 'fs1',
      flowStartId: 'fs1',
      name: 'Onboarding',
      startArtboardId: 'a',
      isPinned: true,
    });
    expect(result.namedFlows[0]!.screens.map((s) => s.id)).toEqual(['a', 'c', 'b']);

    expect(result.namedFlows[1]).toMatchObject({
      id: 'auto:e',
      flowStartId: null,
      name: 'Cart',
      startArtboardId: 'e',
      isPinned: false,
    });
    expect(result.namedFlows[1]!.screens.map((s) => s.id)).toEqual(['e', 'f']);

    expect(result.unlinked.map((s) => s.id)).toEqual(['d']);
  });

  it('auto-derives natural roots from multiple disconnected chains when no flow starts are pinned', () => {
    const a = makeArtboard('a', 'Step 2');
    const b = makeArtboard('b', 'Step 1');
    const c = makeArtboard('c', 'Cycle A');
    const d = makeArtboard('d', 'Cycle B');
    const u = makeArtboard('u', 'Empty State');

    const flows = [makeFlow('f1', 'b', 'a'), makeFlow('f2', 'c', 'd'), makeFlow('f3', 'd', 'c')];

    const result = clusterPrototypeFlows({
      pageArtboards: [a, b, c, d, u],
      flows,
      flowStarts: [],
    });

    expect(result.namedFlows).toHaveLength(2);
    expect(result.namedFlows[0]!.startArtboardId).toBe('b');
    expect(result.namedFlows[0]!.screens.map((s) => s.id)).toEqual(['b', 'a']);
    expect(result.namedFlows[1]!.startArtboardId).toBe('c');
    expect(result.namedFlows[1]!.screens.map((s) => s.id)).toEqual(['c', 'd']);
    expect(result.unlinked.map((s) => s.id)).toEqual(['u']);
  });

  it('keeps an explicitly pinned screen with zero flows in namedFlows rather than unlinked', () => {
    const a = makeArtboard('a', 'Solo Start');
    const b = makeArtboard('b', 'Other');

    const result = clusterPrototypeFlows({
      pageArtboards: [a, b],
      flows: [],
      flowStarts: [makeFlowStart('fs1', 'a', 'Main', 0)],
    });

    expect(result.namedFlows).toHaveLength(1);
    expect(result.namedFlows[0]!.screens.map((s) => s.id)).toEqual(['a']);
    expect(result.unlinked.map((s) => s.id)).toEqual(['b']);
  });

  it('supports legacyStartArtboardId fallback when flowStarts is empty and handles empty pages cleanly', () => {
    const a = makeArtboard('a', 'Home');
    const b = makeArtboard('b', 'Next');

    const fallback = clusterPrototypeFlows({
      pageArtboards: [a, b],
      flows: [makeFlow('f1', 'a', 'b')],
      flowStarts: [],
      legacyStartArtboardId: 'a',
    });
    expect(fallback.namedFlows).toHaveLength(1);
    expect(fallback.namedFlows[0]!.startArtboardId).toBe('a');
    expect(fallback.namedFlows[0]!.isPinned).toBe(true);

    const empty = clusterPrototypeFlows({
      pageArtboards: [],
      flows: [],
      flowStarts: [],
    });
    expect(empty.namedFlows).toEqual([]);
    expect(empty.unlinked).toEqual([]);
    expect(resolveInitialPrototypeScreen({ clustered: empty, selectedArtboardIds: [] })).toBeNull();
  });

  it('resolves initial screen in order: pinned flow start -> selected page screen -> auto flow root -> first unlinked', () => {
    const a = makeArtboard('a', 'A');
    const b = makeArtboard('b', 'B');
    const c = makeArtboard('c', 'C');

    const clusteredPinned = clusterPrototypeFlows({
      pageArtboards: [a, b, c],
      flows: [makeFlow('f1', 'b', 'c')],
      flowStarts: [makeFlowStart('fs1', 'b', 'Flow B', 0)],
    });
    expect(
      resolveInitialPrototypeScreen({ clustered: clusteredPinned, selectedArtboardIds: ['a'] }),
    ).toBe('b');

    const clusteredUnpinned = clusterPrototypeFlows({
      pageArtboards: [a, b, c],
      flows: [makeFlow('f1', 'b', 'c')],
      flowStarts: [],
    });
    expect(
      resolveInitialPrototypeScreen({ clustered: clusteredUnpinned, selectedArtboardIds: ['a'] }),
    ).toBe('a');
    expect(
      resolveInitialPrototypeScreen({ clustered: clusteredUnpinned, selectedArtboardIds: [] }),
    ).toBe('b');
  });
});
