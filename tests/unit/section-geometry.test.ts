import { describe, expect, it } from 'vitest';
import type { CanvasSection } from '../../src/client/lib/section-geometry.js';
import {
  computeResizedSectionRect,
  findSharedSectionForSelection,
  isArtboardInSection,
} from '../../src/client/lib/section-geometry.js';
import type { Artboard } from '../../src/shared/types.js';

function makeArtboard(id: string, x: number, y: number, width = 390, height = 800): Artboard {
  return {
    id,
    boardId: 'b1',
    idempotencyKey: null,
    title: id,
    html: '<div></div>',
    tokensCss: null,
    tweakControls: [],
    x,
    y,
    width,
    height,
    viewportPreset: 'mobile',
    status: 'draft',
    source: {},
    currentVersionId: 'v1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('section-geometry (Spec B: AC-1, AC-2)', () => {
  const sec1: CanvasSection = {
    id: 'sec-1',
    title: 'Auth',
    x: 0,
    y: 0,
    width: 1000,
    height: 1000,
    color: '#0ea5e9',
  };
  const sec2: CanvasSection = {
    id: 'sec-2',
    title: 'Checkout',
    x: 1200,
    y: 0,
    width: 1000,
    height: 1000,
    color: '#0369a1',
  };

  it('determines artboard membership by center point', () => {
    expect(isArtboardInSection(makeArtboard('a1', 100, 100), sec1)).toBe(true);
    expect(isArtboardInSection(makeArtboard('a2', 900, 100, 390, 800), sec1)).toBe(false);
  });

  it('requires matching pageId whenever both artboard and section carry pageId', () => {
    const aPage1 = { ...makeArtboard('a1', 100, 100), pageId: 'page-1' };
    const aPage2 = { ...makeArtboard('a2', 100, 100), pageId: 'page-2' };
    const aNoPage = makeArtboard('a3', 100, 100);
    const secPage1: CanvasSection = { ...sec1, pageId: 'page-1' };
    const secPage2: CanvasSection = { ...sec1, id: 'sec-1-p2', pageId: 'page-2' };

    expect(isArtboardInSection(aPage1, secPage1)).toBe(true);
    expect(isArtboardInSection(aPage2, secPage1)).toBe(false);
    expect(isArtboardInSection(aPage1, secPage2)).toBe(false);
    expect(isArtboardInSection(aNoPage, secPage1)).toBe(true);
    expect(isArtboardInSection(aPage1, sec1)).toBe(true);

    expect(findSharedSectionForSelection(['a1'], [aPage1, aPage2], [secPage2, secPage1])?.id).toBe(
      'sec-1',
    );
    expect(findSharedSectionForSelection(['a1', 'a2'], [aPage1, aPage2], [secPage1])).toBeNull();
  });

  it('finds shared section only when all selected artboards belong to the same section', () => {
    const a1 = makeArtboard('a1', 50, 50);
    const a2 = makeArtboard('a2', 500, 50);
    const a3 = makeArtboard('a3', 1300, 50);
    const a4 = makeArtboard('a4', 2500, 50);
    const all = [a1, a2, a3, a4];
    const sections = [sec1, sec2];

    expect(findSharedSectionForSelection(['a1', 'a2'], all, sections)?.id).toBe('sec-1');
    expect(findSharedSectionForSelection(['a1', 'a3'], all, sections)).toBeNull();
    expect(findSharedSectionForSelection(['a1', 'a4'], all, sections)).toBeNull();
    expect(findSharedSectionForSelection([], all, sections)).toBeNull();
  });

  it('computes corner resize rects across nw/ne/sw/se with min-size clamping and anchor stability', () => {
    const base: CanvasSection = {
      id: 's',
      title: 'S',
      x: 100,
      y: 100,
      width: 400,
      height: 300,
      color: '#0ea5e9',
    };

    expect(computeResizedSectionRect(base, 'se', 50, 40, 240, 200)).toEqual({
      x: 100,
      y: 100,
      width: 450,
      height: 340,
    });

    // Clamp nw without shifting the bottom-right anchor (500, 400)
    expect(computeResizedSectionRect(base, 'nw', 300, 250, 240, 200)).toEqual({
      x: 260,
      y: 200,
      width: 240,
      height: 200,
    });

    // Clamp ne without shifting bottom-left anchor (100, 400)
    expect(computeResizedSectionRect(base, 'ne', -300, 250, 240, 200)).toEqual({
      x: 100,
      y: 200,
      width: 240,
      height: 200,
    });

    // Clamp sw without shifting top-right anchor (500, 100)
    expect(computeResizedSectionRect(base, 'sw', 300, -250, 240, 200)).toEqual({
      x: 260,
      y: 100,
      width: 240,
      height: 200,
    });
  });
});
