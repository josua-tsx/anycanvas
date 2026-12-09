import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveFloatingMenu } from '../components/CanvasDock.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import {
  applyThemeToDocument,
  loadUiPrefs,
  resolveUiTheme,
  saveUiPrefs,
  type UiThemePreference,
} from '../lib/ui-prefs.js';

export interface UseWorkspaceChromeOptions {
  workspaceMode: 'design' | 'prototype';
  rightDrawer: RightDrawerKind;
}

/**
 * Owns workspace chrome preferences (theme, sidebar collapse, flow arrows, Quick Tour),
 * transient floating menu coordination, and measured right-drawer width.
 */
export function useWorkspaceChrome({ workspaceMode, rightDrawer }: UseWorkspaceChromeOptions) {
  const [uiPrefs, setUiPrefs] = useState(() => loadUiPrefs());
  const [osPrefersDark, setOsPrefersDark] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );
  const [showQuickTour, setShowQuickTour] = useState(() => !uiPrefs.hasSeenQuickTour);
  const [activeFloatingMenu, setActiveFloatingMenu] = useState<ActiveFloatingMenu>('none');
  const activeFloatingMenuRef = useRef<ActiveFloatingMenu>(activeFloatingMenu);
  activeFloatingMenuRef.current = activeFloatingMenu;
  const [rightDrawerWidth, setRightDrawerWidth] = useState(0);
  const rightDrawerWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setOsPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme = useMemo(
    () => resolveUiTheme(uiPrefs.theme, osPrefersDark),
    [uiPrefs.theme, osPrefersDark],
  );

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
    saveUiPrefs(uiPrefs);
  }, [uiPrefs, resolvedTheme]);

  useEffect(() => {
    if (workspaceMode !== 'design' || rightDrawer === null) {
      setRightDrawerWidth(0);
      return;
    }
    const el = rightDrawerWrapperRef.current;
    if (!el) {
      return;
    }
    const updateWidth = () => {
      setRightDrawerWidth(Math.round(el.getBoundingClientRect().width));
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [rightDrawer, workspaceMode]);

  const setThemePreference = useCallback((theme: UiThemePreference) => {
    setUiPrefs((prev) => ({ ...prev, theme }));
  }, []);

  const toggleSidebar = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }));
  }, []);

  const togglePrototypeSidebar = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, prototypeSidebarOpen: !prev.prototypeSidebarOpen }));
  }, []);

  const toggleFlowArrows = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, showFlowArrows: !prev.showFlowArrows }));
  }, []);

  return {
    uiPrefs,
    setUiPrefs,
    resolvedTheme,
    setThemePreference,
    toggleSidebar,
    togglePrototypeSidebar,
    toggleFlowArrows,
    showQuickTour,
    setShowQuickTour,
    activeFloatingMenu,
    setActiveFloatingMenu,
    activeFloatingMenuRef,
    rightDrawerWidth,
    rightDrawerWrapperRef,
  };
}
