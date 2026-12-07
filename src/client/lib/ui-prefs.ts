export type UiTheme = 'dark' | 'light';

export interface UiPrefs {
  theme: UiTheme;
  sidebarCollapsed: boolean;
  showFlowArrows: boolean;
  prototypeSidebarOpen: boolean;
}

const UI_PREFS_STORAGE_KEY = 'open-canvas:ui-prefs';

export const DEFAULT_UI_PREFS: UiPrefs = {
  theme: 'dark',
  sidebarCollapsed: false,
  showFlowArrows: true,
  prototypeSidebarOpen: true,
};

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
    return {
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      sidebarCollapsed: parsed.sidebarCollapsed === true,
      showFlowArrows: parsed.showFlowArrows !== false,
      prototypeSidebarOpen: parsed.prototypeSidebarOpen !== false,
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

export function applyThemeToDocument(theme: UiTheme): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;
}
