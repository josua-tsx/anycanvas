import { matchSpaRoute } from '../../shared/routes.js';
import type { ResolvedUiTheme } from './ui-prefs.js';

export const SHARED_THEME_STORAGE_KEY = 'open-canvas:shared-theme';

export function isSharePathname(pathname: string): boolean {
  return matchSpaRoute(pathname, { isCloud: true }).kind === 'share';
}

export function loadSharedTheme(): ResolvedUiTheme {
  if (typeof window === 'undefined') {
    return 'light';
  }
  try {
    const raw = window.localStorage.getItem(SHARED_THEME_STORAGE_KEY);
    return raw === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveSharedTheme(theme: ResolvedUiTheme): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(SHARED_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
}
