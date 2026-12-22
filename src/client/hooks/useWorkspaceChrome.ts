import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ActiveFloatingMenu, RightDrawerKind } from '../lib/canvas-menus.js';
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
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false,
  );
  const [compactDrawerOpen, setCompactDrawerOpen] = useState(false);
  const [activeFloatingMenu, setActiveFloatingMenu] = useState<ActiveFloatingMenu>('none');
  const activeFloatingMenuRef = useRef<ActiveFloatingMenu>(activeFloatingMenu);
  activeFloatingMenuRef.current = activeFloatingMenu;
  const [rightDrawerWidth, setRightDrawerWidth] = useState(0);
  const rightDrawerWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onPointerDownCapture = (e: PointerEvent) => {
      const current = activeFloatingMenuRef.current;
      if (current === 'none') {
        return;
      }
      const target = e.target as Element | null;
      if (target?.closest?.(`[data-floating-menu="${current}"]`)) {
        return;
      }
      setActiveFloatingMenu('none');
      if (target?.closest?.('[data-testid="canvas-viewport"]')) {
        e.stopPropagation();
      }
    };
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeFloatingMenuRef.current !== 'none') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setActiveFloatingMenu('none');
      }
    };
    window.addEventListener('pointerdown', onPointerDownCapture, true);
    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDownCapture, true);
      window.removeEventListener('keydown', onKeyDownCapture, true);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setOsPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const onResize = () => {
      const compact = window.innerWidth < 1024;
      setIsCompactViewport(compact);
      if (!compact) {
        setCompactDrawerOpen(false);
      }
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const resolvedTheme = useMemo(
    () => resolveUiTheme(uiPrefs.theme, osPrefersDark),
    [uiPrefs.theme, osPrefersDark],
  );

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
    saveUiPrefs(uiPrefs);
  }, [uiPrefs, resolvedTheme]);

  useLayoutEffect(() => {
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

  const effectiveSidebarCollapsed = isCompactViewport
    ? !compactDrawerOpen
    : uiPrefs.sidebarCollapsed;

  const toggleSidebar = useCallback(() => {
    if (isCompactViewport) {
      setCompactDrawerOpen((prev) => {
        if (prev) {
          requestAnimationFrame(() => {
            const trigger = document.querySelector<HTMLElement>(
              'button[aria-label="Expand sidebar"]',
            );
            trigger?.focus();
          });
        }
        return !prev;
      });
      return;
    }
    setUiPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }));
  }, [isCompactViewport]);

  const togglePrototypeSidebar = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, prototypeSidebarOpen: !prev.prototypeSidebarOpen }));
  }, []);

  const toggleFlowArrows = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, showFlowArrows: !prev.showFlowArrows }));
  }, []);

  const toggleRadialAdd = useCallback(() => {
    setActiveFloatingMenu((prev) => (prev === 'radial-add' ? 'none' : 'radial-add'));
  }, []);

  const [tourReplayNonce, setTourReplayNonce] = useState(0);

  const completeTour = useCallback(() => {
    setUiPrefs((prev) => (prev.tourCompleted ? prev : { ...prev, tourCompleted: true }));
  }, []);

  const replayTour = useCallback(() => {
    setUiPrefs((prev) => ({ ...prev, tourCompleted: false }));
    setTourReplayNonce((n) => n + 1);
  }, []);

  return {
    uiPrefs,
    setUiPrefs,
    resolvedTheme,
    isCompactViewport,
    effectiveSidebarCollapsed,
    setThemePreference,
    toggleSidebar,
    togglePrototypeSidebar,
    toggleFlowArrows,
    toggleRadialAdd,
    tourReplayNonce,
    completeTour,
    replayTour,
    activeFloatingMenu,
    setActiveFloatingMenu,
    activeFloatingMenuRef,
    rightDrawerWidth,
    rightDrawerWrapperRef,
  };
}
