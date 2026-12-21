import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LOCAL_WORKSPACE_ID, type WorkspaceSummary } from '../../shared/types.js';
import { computeCanvasSuspended } from '../lib/canvas-virtualization.js';
import type { UiPrefs } from '../lib/ui-prefs.js';
import {
  type GalleryFilter,
  type GallerySort,
  type GalleryViewMode,
  getStarredIds,
  toggleStarredBoard,
} from '../lib/workspace-gallery.js';
import { parseWorkspaceRoute } from '../lib/workspace-routes.js';

export interface UseWorkspaceHomeInput {
  workspaceId: string | null | undefined;
  workspaceName?: string | null;
  workspaceKind: 'personal' | 'guest' | 'team' | null | undefined;
  workspaces?: readonly WorkspaceSummary[];
  uiPrefs: UiPrefs;
  setUiPrefs: Dispatch<SetStateAction<UiPrefs>>;
  initialOpen?: boolean;
  guestHomeEnabled?: boolean;
  onRouteHome?: () => void;
  onRouteBackToBoard?: () => void;
}

export function useWorkspaceHome({
  workspaceId,
  workspaceName,
  workspaceKind,
  workspaces,
  uiPrefs,
  setUiPrefs,
  initialOpen = false,
  guestHomeEnabled = false,
  onRouteHome,
  onRouteBackToBoard,
}: UseWorkspaceHomeInput) {
  const onRouteHomeRef = useRef(onRouteHome);
  onRouteHomeRef.current = onRouteHome;
  const onRouteBackToBoardRef = useRef(onRouteBackToBoard);
  onRouteBackToBoardRef.current = onRouteBackToBoard;
  const [homeOpen, setHomeOpen] = useState(() => {
    if (initialOpen) {
      return true;
    }
    if (typeof window === 'undefined' || (workspaceKind === 'guest' && !guestHomeEnabled)) {
      return false;
    }
    return parseWorkspaceRoute(window.location)?.route.kind === 'boards';
  });
  const [openingOut, setOpeningOut] = useState(false);
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [sort, setSort] = useState<GallerySort>('last-edited');
  const [viewMode, setViewMode] = useState<GalleryViewMode>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [createTeamOpen, setCreateTeamOpen] = useState(false);
  const [teamSettingsOpen, setTeamSettingsOpen] = useState(false);
  const [revokedWorkspaceName, setRevokedWorkspaceName] = useState<string | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const prevTeamRef = useRef<{ id: string; name: string } | null>(null);
  const selfLeftRef = useRef(false);

  const workspaceKey = workspaceId || LOCAL_WORKSPACE_ID;

  useEffect(() => {
    if (initialOpen) {
      setHomeOpen(true);
    }
  }, [initialOpen]);

  // Fallback for revocation that occurs while the WebSocket is reconnecting.
  useEffect(() => {
    const prevTeam = prevTeamRef.current;
    if (workspaceKind === 'team' && workspaceId) {
      prevTeamRef.current = { id: workspaceId, name: workspaceName ?? 'this team workspace' };
      selfLeftRef.current = false;
      return;
    }
    if (workspaceKind === 'personal' && prevTeam) {
      const stillMember = (workspaces ?? []).some((ws) => ws.id === prevTeam.id);
      const wasSelfInitiated = selfLeftRef.current;
      prevTeamRef.current = null;
      selfLeftRef.current = false;
      if (!stillMember && !wasSelfInitiated) {
        setHomeOpen(false);
        setCreateTeamOpen(false);
        setTeamSettingsOpen(false);
        setRevokedWorkspaceName(prevTeam.name);
      }
    }
  }, [workspaceId, workspaceKind, workspaceName, workspaces]);

  useEffect(() => {
    if (workspaceKind !== 'team' && teamSettingsOpen) {
      setTeamSettingsOpen(false);
    }
  }, [workspaceKind, teamSettingsOpen]);

  const markSelfLeftWorkspace = useCallback(() => {
    selfLeftRef.current = true;
  }, []);

  const starredIds = useMemo(
    () => getStarredIds(uiPrefs.starredBoardIdsByWorkspace, workspaceKey),
    [uiPrefs.starredBoardIdsByWorkspace, workspaceKey],
  );

  const toggleStarBoard = useCallback(
    (boardId: string) => {
      setUiPrefs((prev) => ({
        ...prev,
        starredBoardIdsByWorkspace: toggleStarredBoard(
          prev.starredBoardIdsByWorkspace,
          workspaceKey,
          boardId,
        ),
      }));
    },
    [setUiPrefs, workspaceKey],
  );

  const openHome = useCallback((trigger?: HTMLElement | null) => {
    if (trigger) {
      triggerRef.current = trigger;
    }
    setOpeningOut(false);
    setHomeOpen(true);
    onRouteHomeRef.current?.();
  }, []);

  const closeHome = useCallback(() => {
    setOpeningOut(false);
    setHomeOpen(false);
    onRouteBackToBoardRef.current?.();
    const trigger = triggerRef.current;
    triggerRef.current = null;
    requestAnimationFrame(() => {
      if (trigger?.isConnected) {
        trigger.focus();
      } else {
        document.querySelector<HTMLElement>('[data-testid="open-workspace-home-btn"]')?.focus();
      }
    });
  }, []);

  const openCreateTeam = useCallback((trigger?: HTMLElement | null) => {
    if (trigger) {
      triggerRef.current = trigger;
    }
    setCreateTeamOpen(true);
  }, []);

  const closeCreateTeam = useCallback(() => {
    setCreateTeamOpen(false);
  }, []);

  const openTeamSettings = useCallback(() => {
    setTeamSettingsOpen(true);
  }, []);

  const closeTeamSettings = useCallback(() => {
    setTeamSettingsOpen(false);
  }, []);

  const triggerRevoked = useCallback((workspaceName: string) => {
    setHomeOpen(false);
    setCreateTeamOpen(false);
    setTeamSettingsOpen(false);
    setRevokedWorkspaceName(workspaceName || 'this team workspace');
  }, []);

  const dismissRevokedToPersonal = useCallback(() => {
    setRevokedWorkspaceName(null);
    setHomeOpen(true);
  }, []);

  const canvasSuspended = computeCanvasSuspended(homeOpen, openingOut);

  return {
    homeOpen,
    setHomeOpen,
    openingOut,
    setOpeningOut,
    canvasSuspended,
    filter,
    setFilter,
    sort,
    setSort,
    viewMode,
    setViewMode,
    searchQuery,
    setSearchQuery,
    starredIds,
    toggleStarBoard,
    createTeamOpen,
    openCreateTeam,
    closeCreateTeam,
    teamSettingsOpen,
    setTeamSettingsOpen,
    openTeamSettings,
    closeTeamSettings,
    revokedWorkspaceName,
    triggerRevoked,
    dismissRevokedToPersonal,
    markSelfLeftWorkspace,
    openHome,
    closeHome,
  };
}
