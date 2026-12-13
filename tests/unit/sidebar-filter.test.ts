import { describe, expect, it } from 'vitest';
import type { CanvasSection } from '../../src/client/lib/board-meta.js';
import { filterSidebarItems } from '../../src/client/lib/sidebar-filter.js';
import type { Artboard, BoardNote } from '../../src/shared/types.js';

function makeArtboard(id: string, title: string): Artboard {
  return {
    id,
    boardId: 'b1',
    idempotencyKey: null,
    currentVersionId: 'v1',
    title,
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
    viewportPreset: 'desktop',
    html: '<div></div>',
    tokensCss: '',
    tweakControls: [],
    status: 'draft',
    source: { kind: 'user' } as Artboard['source'],
    createdAt: '',
    updatedAt: '',
  };
}

const section: CanvasSection = {
  id: 'sec-1',
  title: 'Checkout Flow',
  x: 0,
  y: 0,
  width: 600,
  height: 500,
  color: '#0ea5e9',
};

describe('filterSidebarItems', () => {
  const groups = [
    {
      section,
      items: [makeArtboard('a1', 'Cart Summary'), makeArtboard('a2', 'Payment Form')],
    },
  ];
  const ungrouped = [makeArtboard('a3', 'Settings Page')];
  const notes: BoardNote[] = [
    {
      id: 'n1',
      boardId: 'b1',
      title: 'Payment Note',
      body: 'Check Apple Pay',
      x: 0,
      y: 0,
      width: 220,
      height: 140,
      color: 'paper',
      fontSize: 'md',
      createdAt: '',
      updatedAt: '',
    },
  ];

  it('returns all items when query is empty or whitespace', () => {
    const res = filterSidebarItems(groups, ungrouped, notes, '   ');
    expect(res.totalMatches).toBe(4);
    expect(res.forceExpandSectionIds.size).toBe(0);
  });

  it('filters screens and notes case-insensitively and force-expands matching sections', () => {
    const res = filterSidebarItems(groups, ungrouped, notes, 'payment');
    expect(res.sectionGroups).toHaveLength(1);
    expect(res.sectionGroups[0]?.items.map((a) => a.id)).toEqual(['a2']);
    expect(res.ungrouped).toHaveLength(0);
    expect(res.notes.map((n) => n.id)).toEqual(['n1']);
    expect(res.forceExpandSectionIds.has('sec-1')).toBe(true);
  });

  it('shows all children when a section title matches', () => {
    const res = filterSidebarItems(groups, ungrouped, notes, 'checkout');
    expect(res.sectionGroups[0]?.items.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(res.forceExpandSectionIds.has('sec-1')).toBe(true);
  });
});
