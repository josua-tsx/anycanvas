import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from 'react';
import type { Board } from '../../shared/types.js';
import {
  formatWorkspacePath,
  parseWorkspaceRoute,
  type WorkspaceRoute,
} from '../lib/workspace-routes.js';
import type { WorkspaceHomeSection } from './useWorkspaceHome.js';

export interface UseWorkspaceRoutingOptions {
  boards: Board[];
  boardsLoaded: boolean;
  activeBoardId: string | null;
  setActiveBoardId: Dispatch<SetStateAction<string | null>>;
  workspaceId: string | null;
  isGuest: boolean;
  isTeam: boolean;
  homeOpen: boolean;
  homeSection: WorkspaceHomeSection;
  setHomeOpenState: Dispatch<SetStateAction<boolean>>;
  setHomeSectionState: Dispatch<SetStateAction<WorkspaceHomeSection>>;
  showToast: (text: string) => void;
}

/**
 * Owns browser URL <-> Workspace Home & active board synchronization via History API.
 */
export function useWorkspaceRouting({
  boards,
  boardsLoaded,
  activeBoardId,
  setActiveBoardId,
  workspaceId,
  isGuest,
  isTeam,
  homeOpen,
  homeSection,
  setHomeOpenState,
  setHomeSectionState,
  showToast,
}: UseWorkspaceRoutingOptions) {
  const prevWorkspaceIdRef = useRef<string | null>(workspaceId);
  const homeOpenRef = useRef(homeOpen);
  homeOpenRef.current = homeOpen;

  const navigate = useCallback((route: WorkspaceRoute, replace = false) => {
    const target = formatWorkspacePath(route);
    const current = window.location.pathname + window.location.search + window.location.hash;
    if (current === target) {
      return;
    }
    if (replace) {
      window.history.replaceState(null, '', target);
    } else {
      window.history.pushState(null, '', target);
    }
  }, []);

  // Reset activeBoardId cleanly when switching workspaces; preserve /boards if Workspace Home is open.
  useEffect(() => {
    const prev = prevWorkspaceIdRef.current;
    prevWorkspaceIdRef.current = workspaceId;
    if (prev && workspaceId && prev !== workspaceId) {
      setActiveBoardId(null);
      const parsed = parseWorkspaceRoute(window.location);
      const onGalleryRoute = parsed?.route.kind === 'boards' || parsed?.route.kind === 'members';
      if (onGalleryRoute || homeOpenRef.current) {
        setHomeSectionState('boards');
        setHomeOpenState(true);
        navigate({ kind: 'boards' }, true);
      } else {
        setHomeOpenState(false);
        navigate({ kind: 'root' }, true);
      }
    }
  }, [workspaceId, navigate, setActiveBoardId, setHomeOpenState, setHomeSectionState]);

  const applyRoute = useCallback(
    (source: 'initial' | 'popstate') => {
      const parsed = parseWorkspaceRoute(window.location);
      if (!parsed || !boardsLoaded) {
        return;
      }
      const { route, isLegacyParam } = parsed;

      if (route.kind === 'board') {
        const exists = boards.some((b) => b.id === route.boardId);
        if (exists) {
          if (isLegacyParam) {
            navigate({ kind: 'board', boardId: route.boardId }, true);
          }
          setHomeOpenState(false);
          if (activeBoardId !== route.boardId) {
            setActiveBoardId(route.boardId);
          }
          return;
        }
        showToast('Board not found');
        if (isGuest) {
          const first = boards[0];
          if (first) {
            setHomeOpenState(false);
            setActiveBoardId(first.id);
            navigate({ kind: 'board', boardId: first.id }, true);
          } else {
            setHomeOpenState(false);
            setActiveBoardId(null);
            navigate({ kind: 'root' }, true);
          }
          return;
        }
        setActiveBoardId(null);
        setHomeSectionState('boards');
        setHomeOpenState(true);
        navigate({ kind: 'boards' }, true);
        return;
      }

      if (route.kind === 'members') {
        if (isGuest) {
          const first = boards[0];
          setHomeOpenState(false);
          setActiveBoardId(first ? first.id : null);
          navigate(first ? { kind: 'board', boardId: first.id } : { kind: 'root' }, true);
          return;
        }
        if (!isTeam) {
          setActiveBoardId(null);
          setHomeSectionState('boards');
          setHomeOpenState(true);
          navigate({ kind: 'boards' }, true);
          return;
        }
        setActiveBoardId(null);
        setHomeSectionState('members');
        setHomeOpenState(true);
        return;
      }

      if (route.kind === 'boards') {
        if (isGuest) {
          const first = boards[0];
          setHomeOpenState(false);
          setActiveBoardId(first ? first.id : null);
          navigate(first ? { kind: 'board', boardId: first.id } : { kind: 'root' }, true);
          return;
        }
        setActiveBoardId(null);
        setHomeSectionState('boards');
        setHomeOpenState(true);
        return;
      }

      // route.kind === 'root'
      if (boards.length === 0) {
        setHomeOpenState(false);
        if (activeBoardId !== null) {
          setActiveBoardId(null);
        }
        return;
      }

      if (isGuest || boards.length === 1) {
        const first = boards[0]!;
        setHomeOpenState(false);
        setActiveBoardId(first.id);
        navigate({ kind: 'board', boardId: first.id }, true);
        return;
      }

      // Non-guest with >= 2 boards on bare '/'
      if (source === 'initial' || !homeOpen || homeSection !== 'boards') {
        setActiveBoardId(null);
        setHomeSectionState('boards');
        setHomeOpenState(true);
        navigate({ kind: 'boards' }, true);
      }
    },
    [
      activeBoardId,
      boards,
      boardsLoaded,
      homeOpen,
      homeSection,
      isGuest,
      isTeam,
      navigate,
      setActiveBoardId,
      setHomeOpenState,
      setHomeSectionState,
      showToast,
    ],
  );

  const applyRouteRef = useRef(applyRoute);
  applyRouteRef.current = applyRoute;

  useEffect(() => {
    if (!boardsLoaded) {
      return;
    }
    applyRouteRef.current('initial');
  }, [boardsLoaded]);

  useEffect(() => {
    const onPopState = () => {
      applyRouteRef.current('popstate');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep canonical URL synced when a first board is created from `/` (0 boards -> 1 board).
  useEffect(() => {
    if (!boardsLoaded || !activeBoardId || homeOpen) {
      return;
    }
    const parsed = parseWorkspaceRoute(window.location);
    if (parsed && parsed.route.kind === 'root') {
      navigate({ kind: 'board', boardId: activeBoardId }, true);
    }
  }, [activeBoardId, boardsLoaded, homeOpen, navigate]);

  const navigateToBoard = useCallback(
    (boardId: string) => {
      setHomeOpenState(false);
      setActiveBoardId(boardId);
      navigate({ kind: 'board', boardId }, false);
    },
    [navigate, setActiveBoardId, setHomeOpenState],
  );

  const navigateToHome = useCallback(
    (section: WorkspaceHomeSection = 'boards') => {
      const resolvedSection = section === 'members' && !isTeam ? 'boards' : section;
      setHomeSectionState(resolvedSection);
      setHomeOpenState(true);
      navigate({ kind: resolvedSection }, false);
    },
    [isTeam, navigate, setHomeOpenState, setHomeSectionState],
  );

  return {
    navigateToBoard,
    navigateToHome,
  };
}
