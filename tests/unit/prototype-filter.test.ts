import { describe, expect, it } from 'vitest';
import {
  classifyPrototypeScreens,
  resolveDefaultPrototypeTab,
} from '../../src/client/lib/prototype-filter.js';
import type { Artboard, Flow } from '../../src/shared/types.js';

function makeArtboard(id: string, title: string): Artboard {
  return {
    id,
    boardId: 'b1',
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

describe('classifyPrototypeScreens', () => {
  it('orders connected screens via BFS from startArtboardId and preserves board order for disconnected flows', () => {
    const a = makeArtboard('a', 'Start');
    const b = makeArtboard('b', 'Home');
    const c = makeArtboard('c', 'Detail');
    const d = makeArtboard('d', 'Explore 1');
    const e = makeArtboard('e', 'Disconnected Flow A');
    const f = makeArtboard('f', 'Disconnected Flow B');

    const flows = [makeFlow('f1', 'a', 'c'), makeFlow('f2', 'c', 'b'), makeFlow('f3', 'e', 'f')];

    const result = classifyPrototypeScreens([a, b, c, d, e, f], flows, 'a');

    expect(result.connected.map((item) => item.id)).toEqual(['a', 'c', 'b', 'e', 'f']);
    expect(result.explorations.map((item) => item.id)).toEqual(['d']);
    expect(result.all.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('handles zero flows by returning empty connected and all screens in explorations', () => {
    const a = makeArtboard('a', 'Screen A');
    const b = makeArtboard('b', 'Screen B');

    const result = classifyPrototypeScreens([a, b], [], 'a');

    expect(result.connected).toEqual([]);
    expect(result.explorations.map((item) => item.id)).toEqual(['a', 'b']);
    expect(result.all.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('orders connected screens in board order when startArtboardId is null or not in connected set', () => {
    const a = makeArtboard('a', 'Alpha');
    const b = makeArtboard('b', 'Beta');
    const c = makeArtboard('c', 'Gamma');

    const flows = [makeFlow('f1', 'b', 'c')];

    const result = classifyPrototypeScreens([a, b, c], flows, 'a');
    expect(result.connected.map((item) => item.id)).toEqual(['b', 'c']);
    expect(result.explorations.map((item) => item.id)).toEqual(['a']);
  });
});

describe('resolveDefaultPrototypeTab', () => {
  it('defaults to connected when at least one flow exists, otherwise all', () => {
    expect(resolveDefaultPrototypeTab([])).toBe('all');
    expect(resolveDefaultPrototypeTab([makeFlow('f1', 'a', 'b')])).toBe('connected');
  });
});
