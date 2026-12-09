export type UiThemePreference = 'dark' | 'light' | 'system';
export type ResolvedUiTheme = 'dark' | 'light';
export type UiTheme = UiThemePreference;

export interface UiPrefs {
  theme: UiThemePreference;
  sidebarCollapsed: boolean;
  showFlowArrows: boolean;
  prototypeSidebarOpen: boolean;
  hasSeenQuickTour: boolean;
  dismissedModeTips: string[];
}

const UI_PREFS_STORAGE_KEY = 'open-canvas:ui-prefs';

export const DEFAULT_UI_PREFS: UiPrefs = {
  theme: 'dark',
  sidebarCollapsed: false,
  showFlowArrows: true,
  prototypeSidebarOpen: true,
  hasSeenQuickTour: false,
  dismissedModeTips: [],
};

export function resolveUiTheme(
  pref: UiThemePreference | string | undefined,
  prefersDark?: boolean,
): ResolvedUiTheme {
  if (pref === 'light') {
    return 'light';
  }
  if (pref === 'system') {
    if (typeof prefersDark === 'boolean') {
      return prefersDark ? 'dark' : 'light';
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'dark';
  }
  return 'dark';
}

export function loadUiPrefs(): UiPrefs {
  if (typeof window === 'undefined') {
    return DEFAULT_UI_PREFS;
  }
  try {
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_UI_PREFS;
    }
    const parsed = JSON.parse(raw) as Partial<UiPrefs>;
    const theme: UiThemePreference =
      parsed.theme === 'light' || parsed.theme === 'system' || parsed.theme === 'dark'
        ? parsed.theme
        : 'dark';
    return {
      theme,
      sidebarCollapsed: parsed.sidebarCollapsed === true,
      showFlowArrows: parsed.showFlowArrows !== false,
      prototypeSidebarOpen: parsed.prototypeSidebarOpen !== false,
      hasSeenQuickTour: parsed.hasSeenQuickTour === true,
      dismissedModeTips: Array.isArray(parsed.dismissedModeTips)
        ? parsed.dismissedModeTips.filter((t): t is string => typeof t === 'string')
        : [],
    };
  } catch {
    return DEFAULT_UI_PREFS;
  }
}

export function saveUiPrefs(prefs: UiPrefs): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-browsing failures.
  }
}

export function applyThemeToDocument(theme: UiThemePreference): void {
  if (typeof document === 'undefined') {
    return;
  }
  const resolved = resolveUiTheme(theme);
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.style.colorScheme = resolved;
}
