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

export type WorkspaceHomeSection = 'boards' | 'members';

export interface UseWorkspaceHomeInput {
  workspaceId: string | null | undefined;
  workspaceName?: string | null;
  workspaceKind: 'personal' | 'guest' | 'team' | null | undefined;
  workspaces?: readonly WorkspaceSummary[];
  uiPrefs: UiPrefs;
  setUiPrefs: Dispatch<SetStateAction<UiPrefs>>;
  initialOpen?: boolean;
  onRouteHome?: (section: WorkspaceHomeSection) => void;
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
  onRouteHome,
  onRouteBackToBoard,
}: UseWorkspaceHomeInput) {
  const onRouteHomeRef = useRef(onRouteHome);
  onRouteHomeRef.current = onRouteHome;
  const onRouteBackToBoardRef = useRef(onRouteBackToBoard);
  onRouteBackToBoardRef.current = onRouteBackToBoard;
  const [homeOpen, setHomeOpen] = useState(initialOpen);
  const [openingOut, setOpeningOut] = useState(false);
  const [homeSection, setHomeSection] = useState<WorkspaceHomeSection>('boards');
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [sort, setSort] = useState<GallerySort>('last-edited');
  const [viewMode, setViewMode] = useState<GalleryViewMode>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [createTeamOpen, setCreateTeamOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [invitesNonce, setInvitesNonce] = useState(0);
  const [revokedWorkspaceName, setRevokedWorkspaceName] = useState<string | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const prevTeamRef = useRef<{ id: string; name: string } | null>(null);
  const selfLeftRef = useRef(false);

  const workspaceKey = workspaceId || LOCAL_WORKSPACE_ID;

  useEffect(() => {
    if (initialOpen) {
      setHomeSection('boards');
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
        setInviteModalOpen(false);
        setRevokedWorkspaceName(prevTeam.name);
      }
    }
  }, [workspaceId, workspaceKind, workspaceName, workspaces]);

  // Reset to Boards section when leaving a team workspace.
  useEffect(() => {
    if (workspaceKind !== 'team' && homeSection === 'members') {
      setHomeSection('boards');
    }
  }, [workspaceKind, homeSection]);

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

  const openHome = useCallback(
    (section: WorkspaceHomeSection = 'boards', trigger?: HTMLElement | null) => {
      if (trigger) {
        triggerRef.current = trigger;
      }
      setOpeningOut(false);
      setHomeSection(section);
      setHomeOpen(true);
      onRouteHomeRef.current?.(section);
    },
    [],
  );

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

  const openInviteModal = useCallback(() => {
    setInviteModalOpen(true);
  }, []);

  const closeInviteModal = useCallback(() => {
    setInviteModalOpen(false);
  }, []);

  const bumpInvitesNonce = useCallback(() => {
    setInvitesNonce((n) => n + 1);
  }, []);

  const triggerRevoked = useCallback((workspaceName: string) => {
    setHomeOpen(false);
    setCreateTeamOpen(false);
    setInviteModalOpen(false);
    setRevokedWorkspaceName(workspaceName || 'this team workspace');
  }, []);

  const dismissRevokedToPersonal = useCallback(() => {
    setRevokedWorkspaceName(null);
    setHomeSection('boards');
    setHomeOpen(true);
  }, []);

  const canvasSuspended = computeCanvasSuspended(homeOpen, openingOut);

  return {
    homeOpen,
    setHomeOpen,
    openingOut,
    setOpeningOut,
    canvasSuspended,
    homeSection,
    setHomeSection,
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
    inviteModalOpen,
    invitesNonce,
    bumpInvitesNonce,
    openInviteModal,
    closeInviteModal,
    revokedWorkspaceName,
    triggerRevoked,
    dismissRevokedToPersonal,
    markSelfLeftWorkspace,
    openHome,
    closeHome,
  };
}
