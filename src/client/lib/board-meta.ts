export interface CanvasSection {
  id: string;
  pageId?: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

export interface CanvasTextNote {
  id: string;
  x: number;
  y: number;
  text: string;
  fontSize: number;
  color: string;
}

export interface BoardMeta {
  lockedIds: string[];
  textNotes: CanvasTextNote[];
}

const STORAGE_PREFIX = 'open-canvas:board-meta:';

const DEFAULT_META: BoardMeta = {
  lockedIds: [],
  textNotes: [],
};

export const SECTION_COLORS = ['#0ea5e9', '#0369a1', '#10b981', '#a855f7', '#f59e0b'] as const;

export const TEXT_NOTE_COLORS = [
  'var(--oc-text)',
  '#6ea8ff',
  '#f59e0b',
  '#10b981',
  '#f43f5e',
] as const;

export function loadBoardMeta(boardId: string): BoardMeta {
  if (!boardId || typeof window === 'undefined' || !window.localStorage) {
    return { lockedIds: [], textNotes: [] };
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${boardId}`);
    if (!raw) {
      return { lockedIds: [], textNotes: [] };
    }
    const parsed = JSON.parse(raw) as Partial<BoardMeta> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { lockedIds: [], textNotes: [] };
    }
    const lockedIds = Array.isArray(parsed.lockedIds)
      ? parsed.lockedIds.filter((id): id is string => typeof id === 'string')
      : [];
    const textNotes = Array.isArray(parsed.textNotes)
      ? parsed.textNotes.filter(
          (t): t is CanvasTextNote =>
            Boolean(t) &&
            typeof t === 'object' &&
            typeof t.id === 'string' &&
            typeof t.text === 'string' &&
            typeof t.x === 'number' &&
            typeof t.y === 'number' &&
            typeof t.fontSize === 'number' &&
            typeof t.color === 'string',
        )
      : [];
    return { lockedIds, textNotes };
  } catch {
    return { ...DEFAULT_META, lockedIds: [], textNotes: [] };
  }
}

export function saveBoardMeta(boardId: string, meta: BoardMeta): void {
  if (!boardId || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${boardId}`, JSON.stringify(meta));
  } catch {
    // Ignore quota / private mode storage errors.
  }
}
