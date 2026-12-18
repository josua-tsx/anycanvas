import { describe, expect, it } from 'vitest';
import { DEFAULT_UI_PREFS, loadUiPrefs, resolveUiTheme } from '../../src/client/lib/ui-prefs.js';

describe('ui-prefs theme resolution and legacy key cleanup', () => {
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

  it('falls back to DEFAULT_UI_PREFS in non-browser environments without retired tour/tip keys', () => {
    expect(loadUiPrefs()).toEqual(DEFAULT_UI_PREFS);
    expect(DEFAULT_UI_PREFS.prefsVersion).toBe(2);
    expect(DEFAULT_UI_PREFS.showFlowArrows).toBe(false);
    expect(DEFAULT_UI_PREFS.cloudMotion).toBe(true);
    expect(DEFAULT_UI_PREFS.reduceMotion).toBe(false);
    expect(DEFAULT_UI_PREFS.localDisplayName).toBe('');
    expect('hasSeenQuickTour' in DEFAULT_UI_PREFS).toBe(false);
    expect('hasCompletedFirstVisit' in DEFAULT_UI_PREFS).toBe(false);
    expect('dismissedModeTips' in DEFAULT_UI_PREFS).toBe(false);
  });

  it('migrates legacy unversioned localStorage showFlowArrows: true to false once while preserving active prefs, and preserves showFlowArrows: true on prefsVersion >= 2', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    };
    try {
      store.set(
        'open-canvas:ui-prefs',
        JSON.stringify({
          theme: 'light',
          showFlowArrows: true,
          hasSeenQuickTour: true,
          hasCompletedFirstVisit: true,
          dismissedModeTips: ['flow', 'prototype'],
          cloudMotion: false,
          reduceMotion: true,
          localDisplayName: 'Ada',
          starredBoardIdsByWorkspace: {
            local: ['b1', 'b1', 42, ''],
            ws_1: ['b2'],
            bad: 'not-an-array',
          },
        }),
      );
      const migrated = loadUiPrefs();
      expect(migrated).toEqual({
        prefsVersion: 2,
        theme: 'light',
        sidebarCollapsed: false,
        showFlowArrows: false,
        prototypeSidebarOpen: true,
        cloudMotion: false,
        reduceMotion: true,
        localDisplayName: 'Ada',
        starredBoardIdsByWorkspace: {
          local: ['b1'],
          ws_1: ['b2'],
        },
      });

      store.set(
        'open-canvas:ui-prefs',
        JSON.stringify({
          prefsVersion: 2,
          theme: 'dark',
          showFlowArrows: true,
        }),
      );
      const preserved = loadUiPrefs();
      expect(preserved.prefsVersion).toBe(2);
      expect(preserved.showFlowArrows).toBe(true);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
