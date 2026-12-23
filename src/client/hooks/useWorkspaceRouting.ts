import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef } from 'react';
import type { Board } from '../../shared/types.js';
import {
  formatWorkspacePath,
  parseWorkspaceRoute,
  type WorkspaceRoute,
} from '../lib/workspace-routes.js';

const LAST_WORKSPACE_ID_KEY = 'oc:last-workspace-id';
const KNOWN_WORKSPACE_BOARDS_KEY = 'oc:known-workspace-boards';
const MAX_KNOWN_WORKSPACE_BOARDS = 100;

function readSessionLastWorkspaceId(): string | null {
  try {
    return window.sessionStorage.getItem(LAST_WORKSPACE_ID_KEY);
  } catch {
    return null;
  }
}

function writeSessionLastWorkspaceId(workspaceId: string): void {
  try {
    window.sessionStorage.setItem(LAST_WORKSPACE_ID_KEY, workspaceId);
  } catch {
    // Ignore storage errors (strict private browsing).
  }
}

function readSessionKnownWorkspaceBoards(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const raw = window.sessionStorage.getItem(KNOWN_WORKSPACE_BOARDS_KEY);
    if (!raw) {
      return map;
    }
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [boardId, wsId] of Object.entries(parsed)) {
        if (typeof wsId === 'string' && wsId.length > 0) {
          map.set(boardId, wsId);
        }
      }
    }
  } catch {
    // Ignore corrupt or inaccessible sessionStorage.
  }
  return map;
}

function writeSessionKnownWorkspaceBoards(map: Map<string, string>): void {
  try {
    const obj: Record<string, string> = {};
    for (const [boardId, wsId] of map.entries()) {
      obj[boardId] = wsId;
    }
    window.sessionStorage.setItem(KNOWN_WORKSPACE_BOARDS_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage errors (strict private browsing).
  }
}

function updateKnownWorkspaceBoardsMap(
  current: Map<string, string>,
  workspaceId: string,
  boards: Board[],
): Map<string, string> {
  const next = new Map(current);
  for (const board of boards) {
    next.delete(board.id);
    next.set(board.id, workspaceId);
  }
  while (next.size > MAX_KNOWN_WORKSPACE_BOARDS) {
    const oldestKey = next.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    next.delete(oldestKey);
  }
  return next;
}

export interface UseWorkspaceRoutingOptions {
  boards: Board[];
  boardsLoaded: boolean;
  activeBoardId: string | null;
  setActiveBoardId: Dispatch<SetStateAction<string | null>>;
  workspaceId: string | null;
  isGuest: boolean;
  guestHomeEnabled?: boolean;
  isTeam: boolean;
  homeOpen: boolean;
  setHomeOpenState: Dispatch<SetStateAction<boolean>>;
  setTeamSettingsOpenState: Dispatch<SetStateAction<boolean>>;
  showToast: (text: string, opts?: { variant?: 'success' | 'info' | 'error' }) => void;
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
  guestHomeEnabled = false,
  isTeam,
  homeOpen,
  setHomeOpenState,
  setTeamSettingsOpenState,
  showToast,
}: UseWorkspaceRoutingOptions) {
  const prevWorkspaceIdRef = useRef<string | null>(workspaceId);
  const initialLastWorkspaceIdRef = useRef<string | null>(readSessionLastWorkspaceId());
  const knownWorkspaceBoardsRef = useRef<Map<string, string>>(readSessionKnownWorkspaceBoards());
  const homeOpenRef = useRef(homeOpen);
  homeOpenRef.current = homeOpen;
  const lockToSingleBoard = isGuest && !guestHomeEnabled;

  const persistWorkspaceRoutingState = useCallback(
    (targetWorkspaceId: string, targetBoards: Board[]) => {
      initialLastWorkspaceIdRef.current = targetWorkspaceId;
      writeSessionLastWorkspaceId(targetWorkspaceId);
      const nextMap = updateKnownWorkspaceBoardsMap(
        knownWorkspaceBoardsRef.current,
        targetWorkspaceId,
        targetBoards,
      );
      knownWorkspaceBoardsRef.current = nextMap;
      writeSessionKnownWorkspaceBoards(nextMap);
    },
    [],
  );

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
      initialLastWorkspaceIdRef.current = prev;
      setActiveBoardId(null);
      const parsed = parseWorkspaceRoute(window.location);
      const onGalleryRoute = parsed?.route.kind === 'boards';
      if (onGalleryRoute || homeOpenRef.current) {
        setHomeOpenState(true);
        navigate({ kind: 'boards' }, true);
      } else {
        setHomeOpenState(false);
        navigate({ kind: 'root' }, true);
      }
    }
  }, [workspaceId, navigate, setActiveBoardId, setHomeOpenState]);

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
        const lastWorkspaceId = initialLastWorkspaceIdRef.current ?? readSessionLastWorkspaceId();
        const knownWorkspaceId = knownWorkspaceBoardsRef.current.get(route.boardId);
        const crossWorkspaceInitial =
          source === 'initial' &&
          lastWorkspaceId !== null &&
          workspaceId !== null &&
          lastWorkspaceId !== workspaceId;
        const crossWorkspaceBoard =
          workspaceId !== null &&
          knownWorkspaceId !== undefined &&
          knownWorkspaceId !== workspaceId;
        if (!crossWorkspaceInitial && !crossWorkspaceBoard) {
          showToast('Board not found', { variant: 'error' });
        }
        if (lockToSingleBoard) {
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
        setHomeOpenState(true);
        navigate({ kind: 'boards' }, true);
        return;
      }

      if (route.kind === 'boards' && route.openTeamSettings) {
        if (lockToSingleBoard) {
          const first = boards[0];
          setHomeOpenState(false);
          setActiveBoardId(first ? first.id : null);
          navigate(first ? { kind: 'board', boardId: first.id } : { kind: 'root' }, true);
          return;
        }
        setActiveBoardId(null);
        setHomeOpenState(true);
        if (isTeam) {
          setTeamSettingsOpenState(true);
        }
        navigate({ kind: 'boards' }, true);
        return;
      }

      if (route.kind === 'boards') {
        if (lockToSingleBoard) {
          const first = boards[0];
          setHomeOpenState(false);
          setActiveBoardId(first ? first.id : null);
          navigate(first ? { kind: 'board', boardId: first.id } : { kind: 'root' }, true);
          return;
        }
        setActiveBoardId(null);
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

      if (lockToSingleBoard || boards.length === 1) {
        const first = boards[0]!;
        setHomeOpenState(false);
        setActiveBoardId(first.id);
        navigate({ kind: 'board', boardId: first.id }, true);
        return;
      }

      // Non-guest with >= 2 boards on bare '/'
      if (source === 'initial' || !homeOpen) {
        setActiveBoardId(null);
        setHomeOpenState(true);
        navigate({ kind: 'boards' }, true);
      }
    },
    [
      activeBoardId,
      boards,
      boardsLoaded,
      homeOpen,
      lockToSingleBoard,
      isTeam,
      navigate,
      setActiveBoardId,
      setHomeOpenState,
      setTeamSettingsOpenState,
      showToast,
      workspaceId,
    ],
  );

  const applyRouteRef = useRef(applyRoute);
  applyRouteRef.current = applyRoute;
  const initialPersistedForRef = useRef<string | null>(null);
  const boardsRef = useRef(boards);
  boardsRef.current = boards;
  const workspaceIdRef = useRef(workspaceId);
  workspaceIdRef.current = workspaceId;

  useEffect(() => {
    if (!boardsLoaded) {
      return;
    }
    applyRouteRef.current('initial');
    const currentWorkspaceId = workspaceIdRef.current;
    if (currentWorkspaceId !== null) {
      persistWorkspaceRoutingState(currentWorkspaceId, boardsRef.current);
      initialPersistedForRef.current = currentWorkspaceId;
    }
  }, [boardsLoaded, persistWorkspaceRoutingState]);

  useEffect(() => {
    if (
      !boardsLoaded ||
      workspaceId === null ||
      initialPersistedForRef.current !== workspaceId ||
      prevWorkspaceIdRef.current !== workspaceId
    ) {
      return;
    }
    persistWorkspaceRoutingState(workspaceId, boards);
  }, [boards, boardsLoaded, workspaceId, persistWorkspaceRoutingState]);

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

  const navigateToHome = useCallback(() => {
    setHomeOpenState(true);
    navigate({ kind: 'boards' }, false);
  }, [navigate, setHomeOpenState]);

  return {
    navigateToBoard,
    navigateToHome,
  };
}
