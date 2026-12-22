export type UiThemePreference = 'dark' | 'light' | 'system';
export type ResolvedUiTheme = 'dark' | 'light';
export type UiTheme = UiThemePreference;

export const CURRENT_PREFS_VERSION = 3;

export interface UiPrefs {
  prefsVersion: number;
  theme: UiThemePreference;
  sidebarCollapsed: boolean;
  showFlowArrows: boolean;
  prototypeSidebarOpen: boolean;
  cloudMotion: boolean;
  reduceMotion: boolean;
  localDisplayName: string;
  starredBoardIdsByWorkspace: Record<string, string[]>;
  tourCompleted: boolean;
}

const UI_PREFS_STORAGE_KEY = 'open-canvas:ui-prefs';

export const DEFAULT_UI_PREFS: UiPrefs = {
  prefsVersion: CURRENT_PREFS_VERSION,
  theme: 'dark',
  sidebarCollapsed: false,
  showFlowArrows: false,
  prototypeSidebarOpen: true,
  cloudMotion: true,
  reduceMotion: false,
  localDisplayName: '',
  starredBoardIdsByWorkspace: {},
  tourCompleted: false,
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

function sanitizeStarredBoardMap(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const result: Record<string, string[]> = {};
  for (const [workspaceId, ids] of Object.entries(value as Record<string, unknown>)) {
    if (typeof workspaceId !== 'string' || !Array.isArray(ids)) {
      continue;
    }
    const cleanIds = Array.from(
      new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0)),
    );
    if (cleanIds.length > 0) {
      result[workspaceId] = cleanIds;
    }
  }
  return result;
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
    const parsedVersion = typeof parsed.prefsVersion === 'number' ? parsed.prefsVersion : 0;
    const hasV2FlowArrows = parsedVersion >= 2;
    const tourCompleted =
      parsedVersion >= CURRENT_PREFS_VERSION
        ? parsed.tourCompleted === true
        : typeof parsed.tourCompleted === 'boolean'
          ? parsed.tourCompleted
          : parsedVersion === 2;
    return {
      prefsVersion: CURRENT_PREFS_VERSION,
      theme,
      sidebarCollapsed: parsed.sidebarCollapsed === true,
      showFlowArrows: hasV2FlowArrows ? parsed.showFlowArrows === true : false,
      prototypeSidebarOpen: parsed.prototypeSidebarOpen !== false,
      cloudMotion: parsed.cloudMotion !== false,
      reduceMotion: parsed.reduceMotion === true,
      localDisplayName: typeof parsed.localDisplayName === 'string' ? parsed.localDisplayName : '',
      starredBoardIdsByWorkspace: sanitizeStarredBoardMap(parsed.starredBoardIdsByWorkspace),
      tourCompleted,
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

export function applyMotionToDocument(reduceMotion: boolean, cloudMotion: boolean): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.setAttribute('data-reduce-motion', reduceMotion ? 'true' : 'false');
  document.documentElement.setAttribute('data-cloud-motion', cloudMotion ? 'true' : 'false');
}
