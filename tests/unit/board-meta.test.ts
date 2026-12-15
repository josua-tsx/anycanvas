import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type BoardMeta, loadBoardMeta, saveBoardMeta } from '../../src/client/lib/board-meta.js';

interface MemoryStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
}

function createMemoryStorage(options?: { throwOnSet?: boolean }): MemoryStorage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      if (options?.throwOnSet) {
        throw new Error('QuotaExceededError');
      }
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('board-meta persistence and legacy key cleanup', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: { localStorage: storage },
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: originalWindow,
      });
    }
  });

  it('returns default BoardMeta when window is absent or storage is empty', () => {
    expect(loadBoardMeta('board-1')).toEqual({
      lockedIds: [],
      textNotes: [],
    });

    Reflect.deleteProperty(globalThis, 'window');
    expect(loadBoardMeta('board-1')).toEqual({
      lockedIds: [],
      textNotes: [],
    });
  });

  it('persists and reloads lockedIds and textNotes while silently ignoring legacy sections and liveCompare', () => {
    const meta: BoardMeta = {
      lockedIds: ['art-1'],
      textNotes: [
        {
          id: 'note-1',
          x: 20,
          y: 20,
          text: 'Check spacing',
          fontSize: 14,
          color: '#6ea8ff',
        },
      ],
    };

    saveBoardMeta('board-1', meta);
    expect(loadBoardMeta('board-1')).toEqual(meta);

    window.localStorage.setItem(
      'open-canvas:board-meta:board-legacy',
      JSON.stringify({
        lockedIds: ['art-2'],
        sections: [
          { id: 'sec-1', title: 'Auth', x: 0, y: 0, width: 400, height: 300, color: '#0ea5e9' },
        ],
        textNotes: [],
        liveCompare: { baseUrl: 'http://localhost:3000', routesByArtboardId: { a1: '/home' } },
      }),
    );

    const loaded = loadBoardMeta('board-legacy');
    expect(loaded).toEqual({
      lockedIds: ['art-2'],
      textNotes: [],
    });
    expect('sections' in loaded).toBe(false);
    expect('liveCompare' in loaded).toBe(false);
  });

  it('ignores localStorage.setItem errors gracefully', () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: { localStorage: createMemoryStorage({ throwOnSet: true }) },
    });

    expect(() =>
      saveBoardMeta('board-1', {
        lockedIds: [],
        textNotes: [],
      }),
    ).not.toThrow();
  });
});
