import { describe, expect, it } from 'vitest';
import { DEFAULT_UI_PREFS, loadUiPrefs, resolveUiTheme } from '../../src/client/lib/ui-prefs.js';

describe('ui-prefs theme resolution (Spec A: AC-1)', () => {
  it('resolves dark, light, and system preferences cleanly', () => {
    expect(resolveUiTheme('dark', false)).toBe('dark');
    expect(resolveUiTheme('dark', true)).toBe('dark');
    expect(resolveUiTheme('light', false)).toBe('light');
    expect(resolveUiTheme('light', true)).toBe('light');
    expect(resolveUiTheme('system', true)).toBe('dark');
    expect(resolveUiTheme('system', false)).toBe('light');
  });

  it('defaults to dark when system preference is unavailable', () => {
    expect(resolveUiTheme('system')).toBe('dark');
  });

  it('falls back to DEFAULT_UI_PREFS in non-browser environments', () => {
    expect(loadUiPrefs()).toEqual(DEFAULT_UI_PREFS);
    expect(DEFAULT_UI_PREFS.cloudMotion).toBe(true);
    expect(DEFAULT_UI_PREFS.reduceMotion).toBe(false);
    expect(DEFAULT_UI_PREFS.localDisplayName).toBe('');
    expect(DEFAULT_UI_PREFS.hasCompletedFirstVisit).toBe(false);
  });

  it('migrates legacy hasSeenQuickTour to hasCompletedFirstVisit and persists motion/displayName fields', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    };
    try {
      store.set('open-canvas:ui-prefs', JSON.stringify({ theme: 'light', hasSeenQuickTour: true }));
      const migrated = loadUiPrefs();
      expect(migrated.theme).toBe('light');
      expect(migrated.hasCompletedFirstVisit).toBe(true);
      expect(migrated.cloudMotion).toBe(true);
      expect(migrated.reduceMotion).toBe(false);

      store.set(
        'open-canvas:ui-prefs',
        JSON.stringify({
          theme: 'system',
          cloudMotion: false,
          reduceMotion: true,
          localDisplayName: 'Ada',
          hasCompletedFirstVisit: false,
        }),
      );
      const custom = loadUiPrefs();
      expect(custom.cloudMotion).toBe(false);
      expect(custom.reduceMotion).toBe(true);
      expect(custom.localDisplayName).toBe('Ada');
      expect(custom.hasCompletedFirstVisit).toBe(false);
      expect(custom.starredBoardIdsByWorkspace).toEqual({});

      store.set(
        'open-canvas:ui-prefs',
        JSON.stringify({
          starredBoardIdsByWorkspace: {
            local: ['b1', 'b1', 42, ''],
            ws_1: ['b2'],
            bad: 'not-an-array',
          },
        }),
      );
      const starred = loadUiPrefs();
      expect(starred.starredBoardIdsByWorkspace).toEqual({
        local: ['b1'],
        ws_1: ['b2'],
      });
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
