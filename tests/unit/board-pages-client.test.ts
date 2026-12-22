import { describe, expect, it } from 'vitest';
import {
  buildPageDeleteConfirmTitle,
  filterEntitiesByPage,
  nextDefaultPageName,
  resolveFallbackPageId,
} from '../../src/client/hooks/useBoardPages.js';
import type { BoardPage } from '../../src/shared/types.js';

function makePage(id: string, name: string, position: number): BoardPage {
  return {
    id,
    boardId: 'b1',
    name,
    position,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('useBoardPages pure helpers (AC-1, AC-2)', () => {
  const p1 = makePage('p1', 'Page 1', 0);
  const p2 = makePage('p2', 'Page 2', 1);

  it('picks next unused default Page N name', () => {
    expect(nextDefaultPageName([p1])).toBe('Page 2');
    expect(nextDefaultPageName([p1, p2])).toBe('Page 3');
    expect(nextDefaultPageName([p1, makePage('p3', 'Page 3', 1)])).toBe('Page 4');
  });

  it('falls back to the first remaining page when activePageId is deleted or null', () => {
    expect(resolveFallbackPageId([p1, p2], null)).toBe('p1');
    expect(resolveFallbackPageId([p1, p2], 'p2')).toBe('p2');
    expect(resolveFallbackPageId([p1], 'p2')).toBe('p1');
    expect(resolveFallbackPageId([], 'p1')).toBeNull();
  });

  it('filters artboards/sections/notes strictly to the active page', () => {
    const items = [{ id: 'a1', pageId: 'p1' }, { id: 'a2', pageId: 'p2' }, { id: 'a3' }];
    expect(filterEntitiesByPage(items, [p1, p2], 'p1').map((i) => i.id)).toEqual(['a1', 'a3']);
    expect(filterEntitiesByPage(items, [p1, p2], 'p2').map((i) => i.id)).toEqual(['a2']);
  });

  it('formats page delete confirmation titles accurately', () => {
    expect(buildPageDeleteConfirmTitle('Checkout', 3)).toBe("Delete 'Checkout' and its 3 screens?");
    expect(buildPageDeleteConfirmTitle('Checkout', 1)).toBe("Delete 'Checkout' and its 1 screen?");
    expect(buildPageDeleteConfirmTitle('Notes Only', 0)).toBe("Delete 'Notes Only'?");
  });
});
