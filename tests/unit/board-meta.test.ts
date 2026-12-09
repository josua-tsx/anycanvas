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

describe('board-meta liveCompare persistence and validation (AC-2)', () => {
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

  it('returns default BoardMeta with undefined liveCompare when window is absent or storage is empty', () => {
    expect(loadBoardMeta('board-1')).toEqual({
      lockedIds: [],
      sections: [],
      textNotes: [],
    });

    Reflect.deleteProperty(globalThis, 'window');
    expect(loadBoardMeta('board-1')).toEqual({
      lockedIds: [],
      sections: [],
      textNotes: [],
    });
  });

  it('persists and reloads liveCompare alongside lockedIds, sections, and textNotes', () => {
    const meta: BoardMeta = {
      lockedIds: ['art-1'],
      sections: [
        {
          id: 'sec-1',
          title: 'Auth',
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          color: '#0ea5e9',
        },
      ],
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
      liveCompare: {
        baseUrl: 'http://localhost:3000',
        routesByArtboardId: {
          a1: '/pricing',
          a2: '/settings?tab=1',
        },
      },
    };

    saveBoardMeta('board-1', meta);
    expect(window.localStorage.getItem('open-canvas:board-meta:board-1')).not.toBeNull();
    expect(loadBoardMeta('board-1')).toEqual(meta);
  });

  it('sanitizes corrupt liveCompare payloads', () => {
    window.localStorage.setItem(
      'open-canvas:board-meta:board-routes',
      JSON.stringify({
        lockedIds: [],
        sections: [],
        textNotes: [],
        liveCompare: {
          baseUrl: 'http://localhost:5173',
          routesByArtboardId: {
            a1: '/home',
            a2: 42,
            a3: null,
            a4: '/about',
          },
        },
      }),
    );

    expect(loadBoardMeta('board-routes').liveCompare).toEqual({
      baseUrl: 'http://localhost:5173',
      routesByArtboardId: {
        a1: '/home',
        a4: '/about',
      },
    });

    window.localStorage.setItem(
      'open-canvas:board-meta:board-missing-routes',
      JSON.stringify({
        liveCompare: {
          baseUrl: 'http://localhost:5173',
          routesByArtboardId: ['invalid'],
        },
      }),
    );

    expect(loadBoardMeta('board-missing-routes').liveCompare).toEqual({
      baseUrl: 'http://localhost:5173',
      routesByArtboardId: {},
    });

    window.localStorage.setItem(
      'open-canvas:board-meta:board-invalid-obj',
      JSON.stringify({
        liveCompare: {
          baseUrl: 123,
          routesByArtboardId: { a1: '/home' },
        },
      }),
    );

    expect(loadBoardMeta('board-invalid-obj').liveCompare).toBeUndefined();

    window.localStorage.setItem(
      'open-canvas:board-meta:board-array',
      JSON.stringify({
        liveCompare: ['invalid'],
      }),
    );

    expect(loadBoardMeta('board-array').liveCompare).toBeUndefined();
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
        sections: [],
        textNotes: [],
        liveCompare: {
          baseUrl: 'http://localhost:3000',
          routesByArtboardId: {},
        },
      }),
    ).not.toThrow();
  });
});
