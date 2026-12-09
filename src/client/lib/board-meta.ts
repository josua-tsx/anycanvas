export interface CanvasSection {
  id: string;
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

export interface BoardLiveCompareMeta {
  baseUrl: string;
  routesByArtboardId: Record<string, string>;
}

export interface BoardMeta {
  lockedIds: string[];
  sections: CanvasSection[];
  textNotes: CanvasTextNote[];
  liveCompare?: BoardLiveCompareMeta;
}

const STORAGE_PREFIX = 'open-canvas:board-meta:';

const DEFAULT_META: BoardMeta = {
  lockedIds: [],
  sections: [],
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
    return { lockedIds: [], sections: [], textNotes: [] };
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${boardId}`);
    if (!raw) {
      return { lockedIds: [], sections: [], textNotes: [] };
    }
    const parsed = JSON.parse(raw) as Partial<BoardMeta> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { lockedIds: [], sections: [], textNotes: [] };
    }
    const lockedIds = Array.isArray(parsed.lockedIds)
      ? parsed.lockedIds.filter((id): id is string => typeof id === 'string')
      : [];
    const sections = Array.isArray(parsed.sections)
      ? parsed.sections.filter(
          (s): s is CanvasSection =>
            Boolean(s) &&
            typeof s === 'object' &&
            typeof s.id === 'string' &&
            typeof s.title === 'string' &&
            typeof s.x === 'number' &&
            typeof s.y === 'number' &&
            typeof s.width === 'number' &&
            typeof s.height === 'number' &&
            typeof s.color === 'string',
        )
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
    const rawLive = parsed.liveCompare;
    let liveCompare: BoardLiveCompareMeta | undefined;
    if (
      rawLive &&
      typeof rawLive === 'object' &&
      !Array.isArray(rawLive) &&
      typeof rawLive.baseUrl === 'string'
    ) {
      const routesByArtboardId: Record<string, string> = {};
      if (
        rawLive.routesByArtboardId &&
        typeof rawLive.routesByArtboardId === 'object' &&
        !Array.isArray(rawLive.routesByArtboardId)
      ) {
        for (const [key, value] of Object.entries(rawLive.routesByArtboardId)) {
          if (typeof value === 'string') {
            routesByArtboardId[key] = value;
          }
        }
      }
      liveCompare = {
        baseUrl: rawLive.baseUrl,
        routesByArtboardId,
      };
    }
    return liveCompare
      ? { lockedIds, sections, textNotes, liveCompare }
      : { lockedIds, sections, textNotes };
  } catch {
    return { ...DEFAULT_META, lockedIds: [], sections: [], textNotes: [] };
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
