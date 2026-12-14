import { ArrowLeft, LayoutGrid, Sparkles, Users } from 'lucide-react';
import type { Board } from '../../../shared/types.js';
import type { AuthState } from '../../hooks/useAuth.js';
import type { WorkspaceHomeSection } from '../../hooks/useWorkspaceHome.js';
import { extractBoardPreviewPalette } from '../../lib/board-token-preview.js';
import { workspaceInitials } from '../../lib/workspace-gallery.js';
import { CloudEmblem } from '../CloudEmblem.js';
import { WorkspaceSwitcher } from '../WorkspaceSwitcher.js';

export interface WorkspaceHomeSidebarProps {
  auth?: AuthState;
  activeSection: WorkspaceHomeSection;
  onChangeSection: (section: WorkspaceHomeSection) => void;
  starredBoards: Board[];
  boardCount?: number;
  activeBoardId: string | null;
  hasActiveBoard: boolean;
  onOpenBoard: (boardId: string, sourceRect?: DOMRect | null) => void;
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
  boardCount,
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
      className="relative w-[248px] shrink-0 flex flex-col h-full select-none overflow-hidden"
      style={{
        background: 'var(--oc-bg)',
        color: 'var(--oc-text)',
      }}
    >
      {/* Real sky clouds rising at the bottom behind the floating user card */}
      <div className="oc-workspace-rail-clouds" aria-hidden="true" />

      <div className="relative z-10 px-4 pt-4 pb-2 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <CloudEmblem variant="tile" size={32} />
            <span className="text-[15px] font-bold leading-tight tracking-[-0.02em] truncate">
              Open Canvas
            </span>
          </div>
          {hasActiveBoard && (
            <button
              type="button"
              data-testid="workspace-home-back-btn"
              onClick={onBackToCanvas}
              title="Back to canvas"
              aria-label="Back to canvas"
              className="oc-icon-orb oc-tactile"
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
            className="w-full h-10 px-2.5 rounded-xl flex items-center gap-2.5 text-[12.5px] font-medium truncate"
            style={{
              background: 'color-mix(in srgb, var(--oc-surface) 78%, transparent)',
              color: 'var(--oc-text)',
            }}
          >
            <span
              className="w-7 h-7 rounded-lg text-[11px] font-bold inline-flex items-center justify-center shrink-0"
              style={{ background: 'var(--oc-soft)', color: 'var(--oc-accent)' }}
            >
              {workspaceInitials(workspaceName)}
            </span>
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold leading-tight truncate">
                {workspaceName}
              </div>
              <div className="text-[11px] leading-tight" style={{ color: 'var(--oc-text-subtle)' }}>
                Local studio
              </div>
            </div>
          </div>
        )}
      </div>

      <nav aria-label="Workspace navigation" className="relative z-10 px-3 py-2 space-y-1">
        <button
          type="button"
          data-testid="workspace-nav-boards"
          aria-current={activeSection === 'boards' ? 'page' : undefined}
          onClick={() => onChangeSection('boards')}
          className="oc-tactile w-full h-9 px-3 rounded-xl flex items-center justify-between gap-2 text-[13px] font-medium cursor-pointer"
          style={{
            background: activeSection === 'boards' ? 'var(--oc-surface)' : 'transparent',
            color: activeSection === 'boards' ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
            fontWeight: activeSection === 'boards' ? 600 : 500,
            boxShadow:
              activeSection === 'boards'
                ? '0 1px 4px rgba(15, 23, 42, 0.06), inset 0 0 0 1px color-mix(in srgb, var(--oc-sky-blue) 28%, transparent)'
                : 'none',
          }}
        >
          <span className="inline-flex items-center gap-2.5">
            <LayoutGrid className="w-4 h-4 shrink-0" />
            <span>Boards</span>
          </span>
          {typeof boardCount === 'number' && (
            <span
              className="text-[11.5px] oc-font-mono tabular-nums"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              {boardCount}
            </span>
          )}
        </button>

        {isTeam && (
          <button
            type="button"
            data-testid="workspace-nav-members"
            aria-current={activeSection === 'members' ? 'page' : undefined}
            onClick={() => onChangeSection('members')}
            className="oc-tactile w-full h-9 px-3 rounded-xl flex items-center justify-between gap-2 text-[13px] font-medium cursor-pointer"
            style={{
              background: activeSection === 'members' ? 'var(--oc-surface)' : 'transparent',
              color: activeSection === 'members' ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
              fontWeight: activeSection === 'members' ? 600 : 500,
              boxShadow:
                activeSection === 'members'
                  ? '0 1px 4px rgba(15, 23, 42, 0.06), inset 0 0 0 1px color-mix(in srgb, var(--oc-sky-blue) 28%, transparent)'
                  : 'none',
            }}
          >
            <span className="inline-flex items-center gap-2.5">
              <Users className="w-4 h-4 shrink-0" />
              <span>Members</span>
            </span>
            {typeof memberCount === 'number' && (
              <span
                className="text-[11.5px] oc-font-mono tabular-nums"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                {memberCount}
              </span>
            )}
          </button>
        )}
      </nav>

      {starredBoards.length > 0 && (
        <div className="relative z-10 px-3 pt-4 pb-2 flex-1 min-h-0 overflow-y-auto oc-thin-scroll">
          <div
            className="px-3 pb-1.5 text-[12px] font-semibold"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            Starred
          </div>
          <div className="space-y-0.5">
            {starredBoards.slice(0, 6).map((board) => {
              const palette = extractBoardPreviewPalette(board.tokensCss);
              return (
                <button
                  key={board.id}
                  type="button"
                  data-testid={`workspace-starred-pin-${board.id}`}
                  onClick={(e) => onOpenBoard(board.id, e.currentTarget.getBoundingClientRect())}
                  className="oc-tactile w-full h-8 px-2.5 rounded-xl flex items-center gap-2.5 text-left text-[12.5px] cursor-pointer hover:bg-[var(--oc-orb)]"
                  style={{
                    color: board.id === activeBoardId ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                    fontWeight: board.id === activeBoardId ? 600 : 500,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="w-6 h-4 rounded-[5px] shrink-0 border flex items-center justify-center overflow-hidden"
                    style={{
                      background: palette.bg,
                      borderColor: 'var(--oc-border)',
                    }}
                  >
                    <span
                      className="w-3 h-1.5 rounded-sm"
                      style={{ background: palette.accent, opacity: 0.85 }}
                    />
                  </span>
                  <span className="truncate">{board.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {starredBoards.length === 0 && <div className="flex-1" />}

      {onOpenInteractiveDemo && (
        <div className="relative z-10 px-3 pb-2">
          <button
            type="button"
            data-testid="workspace-home-try-demo-btn"
            onClick={onOpenInteractiveDemo}
            className="oc-tactile w-full h-9 px-3 rounded-xl flex items-center gap-2.5 text-[12.5px] font-medium cursor-pointer hover:bg-[var(--oc-orb)]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-accent)' }} />
            <span>Interactive Demo</span>
          </button>
        </div>
      )}

      {/* Floating frosted user card resting over the rising sky clouds */}
      <div className="relative z-10 px-3 pb-3.5 pt-1">
        <div
          className="px-3 py-2.5 rounded-2xl flex items-center gap-2.5 backdrop-blur-md"
          style={{
            background: 'var(--oc-glass)',
            boxShadow: 'var(--oc-depth)',
          }}
        >
          <span
            className="w-8 h-8 rounded-full text-[11.5px] font-bold inline-flex items-center justify-center shrink-0"
            style={{ background: 'var(--oc-soft)', color: 'var(--oc-accent)' }}
          >
            {workspaceInitials(userName)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-semibold leading-tight truncate">{userName}</div>
            <div
              className="text-[11px] leading-tight truncate"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              {roleLabel}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
