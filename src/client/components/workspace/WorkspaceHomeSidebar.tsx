import { ArrowLeft, LayoutGrid, Sparkles, Star, Users } from 'lucide-react';
import type { Board } from '../../../shared/types.js';
import type { AuthState } from '../../hooks/useAuth.js';
import type { WorkspaceHomeSection } from '../../hooks/useWorkspaceHome.js';
import { workspaceInitials } from '../../lib/workspace-gallery.js';
import { CloudEmblem } from '../CloudEmblem.js';
import { WorkspaceSwitcher } from '../WorkspaceSwitcher.js';

export interface WorkspaceHomeSidebarProps {
  auth?: AuthState;
  activeSection: WorkspaceHomeSection;
  onChangeSection: (section: WorkspaceHomeSection) => void;
  starredBoards: Board[];
  activeBoardId: string | null;
  hasActiveBoard: boolean;
  onOpenBoard: (boardId: string) => void;
  onBackToCanvas: () => void;
  onOpenCreateTeam: (trigger?: HTMLElement | null) => void;
  onOpenMembers: () => void;
  onOpenInteractiveDemo?: () => void;
  maxTeamsPerOwner: number;
  memberCount?: number | null;
}

export function WorkspaceHomeSidebar({
  auth,
  activeSection,
  onChangeSection,
  starredBoards,
  activeBoardId,
  hasActiveBoard,
  onOpenBoard,
  onBackToCanvas,
  onOpenCreateTeam,
  onOpenMembers,
  onOpenInteractiveDemo,
  maxTeamsPerOwner,
  memberCount,
}: WorkspaceHomeSidebarProps) {
  const isCloudUser =
    Boolean(auth?.required) && Boolean(auth?.user) && auth?.workspace?.kind !== 'guest';
  const isTeam = isCloudUser && auth?.workspace?.kind === 'team';
  const workspaceName = isCloudUser ? (auth?.workspace?.name ?? 'Personal') : 'Local Workspace';
  const roleLabel = isTeam
    ? auth?.role === 'owner'
      ? 'Workspace owner'
      : auth?.role === 'viewer'
        ? 'Viewer'
        : 'Editor'
    : isCloudUser
      ? 'Personal account'
      : 'Local studio';
  const userName = isCloudUser ? (auth?.user?.name ?? 'Designer') : 'Local mode';

  return (
    <aside
      data-testid="workspace-home-sidebar"
      className="oc-sidebar-v5 relative w-[248px] shrink-0 flex flex-col border-r h-full select-none overflow-hidden"
      style={{
        background: 'var(--oc-surface)',
        borderColor: 'var(--oc-border)',
        color: 'var(--oc-text)',
      }}
    >
      <div
        className="relative z-10 px-3.5 pt-3.5 pb-3 border-b space-y-3"
        style={{ borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <CloudEmblem variant="tile" size={34} />
            <div className="min-w-0 flex flex-col">
              <span className="text-[13px] font-bold leading-tight tracking-[-0.015em] truncate">
                Open Canvas
              </span>
              <span
                className="text-[10.5px] font-medium leading-tight truncate"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                Studio
              </span>
            </div>
          </div>
          {hasActiveBoard && (
            <button
              type="button"
              data-testid="workspace-home-back-btn"
              onClick={onBackToCanvas}
              title="Back to canvas"
              aria-label="Back to canvas"
              className="oc-icon-orb"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {isCloudUser && auth ? (
          <WorkspaceSwitcher
            auth={auth}
            maxTeamsPerOwner={maxTeamsPerOwner}
            onOpenCreateTeam={onOpenCreateTeam}
            onOpenMembers={onOpenMembers}
          />
        ) : (
          <div
            data-testid="workspace-home-local-badge"
            className="w-full h-8 px-2.5 rounded-xl flex items-center gap-2 text-[12px] font-medium truncate"
            style={{
              background: 'var(--oc-surface-2)',
              border: '1px solid var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <span
              className="w-5 h-5 rounded-md text-[10px] font-bold inline-flex items-center justify-center shrink-0"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              {workspaceInitials(workspaceName)}
            </span>
            <span className="truncate">{workspaceName}</span>
          </div>
        )}
      </div>

      <nav aria-label="Workspace navigation" className="px-2.5 py-3 space-y-1">
        <button
          type="button"
          data-testid="workspace-nav-boards"
          aria-current={activeSection === 'boards' ? 'page' : undefined}
          onClick={() => onChangeSection('boards')}
          className="w-full h-9 px-2.5 rounded-xl flex items-center gap-2.5 text-[13px] font-medium cursor-pointer transition-colors"
          style={{
            background: activeSection === 'boards' ? 'var(--oc-active-row-bg)' : 'transparent',
            color: activeSection === 'boards' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            boxShadow: activeSection === 'boards' ? 'var(--oc-active-row-shadow)' : 'none',
          }}
        >
          <LayoutGrid className="w-4 h-4 shrink-0" />
          <span>Boards</span>
        </button>

        {isTeam && (
          <button
            type="button"
            data-testid="workspace-nav-members"
            aria-current={activeSection === 'members' ? 'page' : undefined}
            onClick={() => onChangeSection('members')}
            className="w-full h-9 px-2.5 rounded-xl flex items-center justify-between gap-2 text-[13px] font-medium cursor-pointer transition-colors"
            style={{
              background: activeSection === 'members' ? 'var(--oc-active-row-bg)' : 'transparent',
              color: activeSection === 'members' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              boxShadow: activeSection === 'members' ? 'var(--oc-active-row-shadow)' : 'none',
            }}
          >
            <span className="inline-flex items-center gap-2.5">
              <Users className="w-4 h-4 shrink-0" />
              <span>Members</span>
            </span>
            {typeof memberCount === 'number' && (
              <span
                className="px-1.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums"
                style={{
                  background: 'var(--oc-surface-2)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                {memberCount}
              </span>
            )}
          </button>
        )}
      </nav>

      {starredBoards.length > 0 && (
        <div
          className="px-3 py-2 flex-1 min-h-0 overflow-y-auto border-t"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <div
            className="px-1.5 py-1 text-[11px] font-semibold uppercase tracking-[0.04em]"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            Starred
          </div>
          <div className="mt-1 space-y-0.5">
            {starredBoards.slice(0, 5).map((board) => (
              <button
                key={board.id}
                type="button"
                data-testid={`workspace-starred-pin-${board.id}`}
                onClick={() => onOpenBoard(board.id)}
                className="w-full h-8 px-2 rounded-lg flex items-center gap-2 text-left text-[12.5px] cursor-pointer transition-colors hover:bg-white/[0.04]"
                style={{
                  color: board.id === activeBoardId ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  fontWeight: board.id === activeBoardId ? 600 : 400,
                }}
              >
                <Star
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: 'var(--oc-accent)' }}
                  fill="currentColor"
                />
                <span className="truncate">{board.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {starredBoards.length === 0 && <div className="flex-1" />}

      {onOpenInteractiveDemo && (
        <div className="px-2.5 pb-2">
          <button
            type="button"
            data-testid="workspace-home-try-demo-btn"
            onClick={onOpenInteractiveDemo}
            className="w-full h-9 px-2.5 rounded-xl flex items-center gap-2.5 text-[12.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-accent)' }} />
            <span>Interactive Demo</span>
          </button>
        </div>
      )}

      <div
        className="px-3.5 py-3 border-t flex items-center gap-2.5"
        style={{ borderColor: 'var(--oc-border)' }}
      >
        <span
          className="w-7 h-7 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0"
          style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
        >
          {workspaceInitials(userName)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold truncate">{userName}</div>
          <div className="text-[11px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
            {roleLabel}
          </div>
        </div>
      </div>
    </aside>
  );
}
