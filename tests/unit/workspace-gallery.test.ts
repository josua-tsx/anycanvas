import { describe, expect, it } from 'vitest';
import {
  filterAndSortBoards,
  formatRelativeBoardTime,
  getStarredIds,
  toggleStarredBoard,
  workspaceInitials,
} from '../../src/client/lib/workspace-gallery.js';
import type { Board } from '../../src/shared/types.js';

function makeBoard(overrides: Partial<Board> & { id: string; name: string }): Board {
  return {
    id: overrides.id,
    name: overrides.name,
    designMd: '',
    linkedDesignMdPath: null,
    tokensCss: '',
    designSkillId: 'neutral',
    decidedArtboardId: null,
    prototypeStartArtboardId: null,
    artboardCount: overrides.artboardCount ?? 0,
    createdAt: overrides.createdAt ?? '2026-12-10T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-10T00:00:00.000Z',
  };
}

describe('workspace-gallery pure helpers', () => {
  const boards: Board[] = [
    makeBoard({
      id: 'b1',
      name: 'Fieldnotes',
      artboardCount: 8,
      updatedAt: '2026-12-12T10:00:00.000Z',
    }),
    makeBoard({
      id: 'b2',
      name: 'Alpha Spec',
      artboardCount: 2,
      updatedAt: '2026-12-13T10:00:00.000Z',
    }),
    makeBoard({
      id: 'b3',
      name: 'Mobile Banking',
      artboardCount: 12,
      updatedAt: '2026-12-11T10:00:00.000Z',
    }),
  ];

  it('toggles starred boards per workspace without mutating input', () => {
    const initial: Record<string, string[]> = { ws1: ['b1'] };
    const added = toggleStarredBoard(initial, 'ws1', 'b2');
    expect(initial.ws1).toEqual(['b1']);
    expect(added.ws1).toEqual(['b1', 'b2']);

    const removed = toggleStarredBoard(added, 'ws1', 'b1');
    expect(removed.ws1).toEqual(['b2']);

    const emptied = toggleStarredBoard(removed, 'ws1', 'b2');
    expect(emptied.ws1).toBeUndefined();
    expect(getStarredIds(emptied, 'ws1').size).toBe(0);
  });

  it('filters by starred and search query and sorts by last-edited, name, and most-screens', () => {
    const starred = new Set(['b1', 'b3']);

    expect(
      filterAndSortBoards(boards, {
        filter: 'all',
        query: '',
        sort: 'last-edited',
        starredIds: starred,
      }).map((b) => b.id),
    ).toEqual(['b2', 'b1', 'b3']);

    expect(
      filterAndSortBoards(boards, {
        filter: 'all',
        query: '',
        sort: 'name',
        starredIds: starred,
      }).map((b) => b.id),
    ).toEqual(['b2', 'b1', 'b3']);

    expect(
      filterAndSortBoards(boards, {
        filter: 'all',
        query: '',
        sort: 'most-screens',
        starredIds: starred,
      }).map((b) => b.id),
    ).toEqual(['b3', 'b1', 'b2']);

    expect(
      filterAndSortBoards(boards, {
        filter: 'starred',
        query: 'field',
        sort: 'last-edited',
        starredIds: starred,
      }).map((b) => b.id),
    ).toEqual(['b1']);
  });

  it('formats relative board timestamps and workspace initials', () => {
    const now = Date.parse('2026-12-13T12:00:00.000Z');
    expect(formatRelativeBoardTime('2026-12-13T11:59:30.000Z', now)).toBe('Just now');
    expect(formatRelativeBoardTime('2026-12-13T11:55:00.000Z', now)).toBe('5 min ago');
    expect(formatRelativeBoardTime('2026-12-13T11:00:00.000Z', now)).toBe('1 hour ago');
    expect(formatRelativeBoardTime('2026-12-12T12:00:00.000Z', now)).toBe('Yesterday');
    expect(formatRelativeBoardTime('2026-12-01T12:00:00.000Z', now)).toBe('Dec 1');

    expect(workspaceInitials('Studio North')).toBe('SN');
    expect(workspaceInitials('Personal')).toBe('PE');
    expect(workspaceInitials('')).toBe('OC');
  });
});
