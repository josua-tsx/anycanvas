import { Menu, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Board } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { useWorkspaceHome } from '../hooks/useWorkspaceHome.js';
import {
  cancelBoardCloudTransition,
  playBoardCloudTransition,
  shouldSkipCloudTransition,
} from '../lib/board-cloud-transition.js';
import { WorkspaceBoardsView } from './workspace/WorkspaceBoardsView.js';
import { WorkspaceHomeSidebar } from './workspace/WorkspaceHomeSidebar.js';

export interface WorkspaceHomeOverlayProps {
  workspaceHome: ReturnType<typeof useWorkspaceHome>;
  auth?: AuthState;
  boards: Board[];
  activeBoardId: string | null;
  maxTeamsPerOwner: number;
  emailEnabled: boolean;
  onSelectBoard: (boardId: string) => unknown;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onOpenInteractiveDemo?: () => void;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  canWarmThumbnails?: boolean;
  onBoardThumbnailsReady?: (readyByBoardId: Record<string, string>) => void;
  membersView?: ReactNode;
}

export function WorkspaceHomeOverlay({
  workspaceHome,
  auth,
  boards,
  activeBoardId,
  maxTeamsPerOwner,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onOpenInteractiveDemo,
  assetBaseUrl,
  cloudCsp,
  canWarmThumbnails,
  onBoardThumbnailsReady,
  membersView,
}: WorkspaceHomeOverlayProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const { openingOut, setOpeningOut } = workspaceHome;

  const isCloudUser =
    Boolean(auth?.required) && Boolean(auth?.user) && auth?.workspace?.kind !== 'guest';
  const isTeam = isCloudUser && auth?.workspace?.kind === 'team';
  const isViewer = isTeam && auth?.role === 'viewer';
  const canInviteTeammates = isTeam && auth?.role === 'owner';
  const workspaceName = isCloudUser ? (auth?.workspace?.name ?? 'Personal') : 'Local Workspace';
  const currentSummary = isCloudUser
    ? auth?.workspaces.find((ws) => ws.id === auth.workspace?.id)
    : undefined;

  const starredBoards = boards.filter((board) => workspaceHome.starredIds.has(board.id));

  // Cancel any lingering open-board cloud smoke when returning to Workspace Home
  useEffect(() => {
    if (workspaceHome.homeOpen) {
      cancelBoardCloudTransition();
      setOpeningOut(false);
    } else {
      setOpeningOut(false);
    }
  }, [workspaceHome.homeOpen, setOpeningOut]);

  useEffect(() => {
    if (!workspaceHome.homeOpen) {
      setMobileNavOpen(false);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (mobileNavOpen) {
          setMobileNavOpen(false);
          return;
        }
        if (activeBoardId && !workspaceHome.createTeamOpen && !workspaceHome.inviteModalOpen) {
          event.preventDefault();
          workspaceHome.closeHome();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    workspaceHome.homeOpen,
    workspaceHome.createTeamOpen,
    workspaceHome.inviteModalOpen,
    workspaceHome.closeHome,
    activeBoardId,
    mobileNavOpen,
  ]);

  if (!workspaceHome.homeOpen) {
    return null;
  }

  const handleOpenBoard = (boardId: string, sourceRect?: DOMRect | null) => {
    const switched = onSelectBoard(boardId);
    const closeGallery = () => {
      setOpeningOut(false);
      if (switched === false) {
        workspaceHome.closeHome();
      } else {
        workspaceHome.setHomeOpen(false);
      }
    };

    if (shouldSkipCloudTransition() || !overlayRef.current) {
      closeGallery();
      return;
    }

    setOpeningOut(true);
    playBoardCloudTransition({
      originRect: sourceRect ?? null,
      overlayEl: overlayRef.current,
      onUiHandoffDone: closeGallery,
    });
  };

  const handleCreateAndOpen = async (name: string) => {
    await onCreateBoard(name);
    workspaceHome.setHomeOpen(false);
  };

  const sidebarNode = (
    <WorkspaceHomeSidebar
      auth={auth}
      activeSection={workspaceHome.homeSection}
      onChangeSection={(section) => {
        workspaceHome.openHome(section);
        setMobileNavOpen(false);
      }}
      starredBoards={starredBoards}
      boardCount={boards.length}
      activeBoardId={activeBoardId}
      hasActiveBoard={Boolean(activeBoardId)}
      onOpenBoard={handleOpenBoard}
      onBackToCanvas={workspaceHome.closeHome}
      onOpenCreateTeam={(trigger) => workspaceHome.openCreateTeam(trigger)}
      onOpenMembers={() => {
        workspaceHome.openHome('members');
        setMobileNavOpen(false);
      }}
      onOpenInteractiveDemo={onOpenInteractiveDemo}
      maxTeamsPerOwner={maxTeamsPerOwner}
      memberCount={currentSummary?.memberCount ?? null}
    />
  );

  return createPortal(
    <div
      ref={overlayRef}
      data-testid="workspace-home-overlay"
      role="region"
      aria-label="Workspace home"
      className={`fixed inset-0 z-[72] flex flex-col md:flex-row overflow-hidden ${
        openingOut ? 'pointer-events-none' : ''
      }`}
      style={{
        background: 'var(--oc-bg)',
        color: 'var(--oc-text)',
      }}
    >
      {/* Desktop Rail */}
      <div className="hidden md:flex h-full shrink-0">{sidebarNode}</div>

      {/* Tablet/Phone Top Strip */}
      <div
        className="flex md:hidden items-center justify-between px-4 py-2.5 border-b shrink-0"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <button
          type="button"
          data-testid="workspace-home-mobile-menu-btn"
          aria-label="Open workspace navigation"
          aria-expanded={mobileNavOpen}
          onClick={() => setMobileNavOpen(true)}
          className="h-8 px-2.5 rounded-xl inline-flex items-center gap-2 text-[12.5px] font-medium border cursor-pointer"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
          }}
        >
          <Menu className="w-4 h-4" />
          <span className="truncate max-w-[160px]">{workspaceName}</span>
        </button>
        {activeBoardId && (
          <button
            type="button"
            onClick={workspaceHome.closeHome}
            className="h-8 px-3 rounded-xl text-[12px] font-medium border cursor-pointer"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
            }}
          >
            Back to canvas
          </button>
        )}
      </div>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-[75] flex md:hidden"
          style={{ background: 'var(--oc-backdrop)' }}
          onPointerDown={() => setMobileNavOpen(false)}
        >
          <div className="relative h-full flex" onPointerDown={(e) => e.stopPropagation()}>
            {sidebarNode}
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMobileNavOpen(false)}
              className="absolute top-3 right-3 w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer"
              style={{
                background: 'var(--oc-surface-2)',
                border: '1px solid var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {workspaceHome.homeSection === 'members' && isTeam && membersView ? (
        membersView
      ) : (
        <WorkspaceBoardsView
          workspaceName={workspaceName}
          isTeam={isTeam}
          isViewer={isViewer}
          canInviteTeammates={canInviteTeammates}
          boards={boards}
          activeBoardId={activeBoardId}
          filter={workspaceHome.filter}
          onChangeFilter={workspaceHome.setFilter}
          sort={workspaceHome.sort}
          onChangeSort={workspaceHome.setSort}
          viewMode={workspaceHome.viewMode}
          onChangeViewMode={workspaceHome.setViewMode}
          searchQuery={workspaceHome.searchQuery}
          onChangeSearchQuery={workspaceHome.setSearchQuery}
          starredIds={workspaceHome.starredIds}
          onToggleStar={workspaceHome.toggleStarBoard}
          onOpenBoard={handleOpenBoard}
          onCreateBoard={handleCreateAndOpen}
          onRenameBoard={onRenameBoard}
          onDeleteBoard={onDeleteBoard}
          onOpenInviteModal={workspaceHome.openInviteModal}
          onOpenInteractiveDemo={onOpenInteractiveDemo}
          assetBaseUrl={assetBaseUrl}
          cloudCsp={cloudCsp}
          canWarmThumbnails={canWarmThumbnails}
          onBoardThumbnailsReady={onBoardThumbnailsReady}
        />
      )}
    </div>,
    document.body,
  );
}
