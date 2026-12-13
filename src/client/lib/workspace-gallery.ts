import type { Board } from '../../shared/types.js';

export type GalleryFilter = 'all' | 'starred';
export type GallerySort = 'last-edited' | 'name' | 'most-screens';
export type GalleryViewMode = 'grid' | 'list';

export interface FilterAndSortBoardsInput {
  filter: GalleryFilter;
  query: string;
  sort: GallerySort;
  starredIds: ReadonlySet<string>;
}

/**
 * Return the list of starred board IDs for a workspace key.
 */
export function getStarredIds(map: Record<string, string[]>, workspaceKey: string): Set<string> {
  return new Set(map[workspaceKey] ?? []);
}

/**
 * Toggle a board ID in the per-workspace starred board map without mutating the input.
 */
export function toggleStarredBoard(
  map: Record<string, string[]>,
  workspaceKey: string,
  boardId: string,
): Record<string, string[]> {
  const current = new Set(map[workspaceKey] ?? []);
  if (current.has(boardId)) {
    current.delete(boardId);
  } else {
    current.add(boardId);
  }
  const next = { ...map };
  if (current.size === 0) {
    delete next[workspaceKey];
  } else {
    next[workspaceKey] = Array.from(current);
  }
  return next;
}

/**
 * Filter and sort boards for the Workspace Gallery view.
 */
export function filterAndSortBoards(
  boards: readonly Board[],
  input: FilterAndSortBoardsInput,
): Board[] {
  const normalizedQuery = input.query.trim().toLowerCase();
  const filtered = boards.filter((board) => {
    if (input.filter === 'starred' && !input.starredIds.has(board.id)) {
      return false;
    }
    if (normalizedQuery.length > 0 && !board.name.toLowerCase().includes(normalizedQuery)) {
      return false;
    }
    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (input.sort === 'name') {
      return a.name.localeCompare(b.name);
    }
    if (input.sort === 'most-screens') {
      const diff = (b.artboardCount ?? 0) - (a.artboardCount ?? 0);
      if (diff !== 0) {
        return diff;
      }
    }
    const timeDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    return a.name.localeCompare(b.name);
  });
  return sorted;
}

/**
 * Format an ISO timestamp into a concise relative or calendar label for board cards.
 */
export function formatRelativeBoardTime(iso: string, nowMs: number = Date.now()): string {
  const targetMs = Date.parse(iso);
  if (Number.isNaN(targetMs)) {
    return '';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - targetMs) / 1000));
  if (diffSec < 60) {
    return 'Just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin} min ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return diffHours === 1 ? '1 hour ago' : `${diffHours} hours ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays < 7) {
    return `${diffDays} days ago`;
  }
  return new Date(targetMs).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Derive up to two uppercase initials for a workspace or member avatar badge.
 */
export function workspaceInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return 'OC';
  }
  if (words.length === 1) {
    return words[0]!.slice(0, 2).toUpperCase();
  }
  return `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase();
}
