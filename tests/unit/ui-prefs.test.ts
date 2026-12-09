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
  });
});
