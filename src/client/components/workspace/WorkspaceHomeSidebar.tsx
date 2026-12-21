import { ArrowLeft, LifeBuoy, Plus, Star, Users } from 'lucide-react';
import type { Board, OAuthProvider } from '../../../shared/types.js';
import type { AuthState } from '../../hooks/useAuth.js';
import type { ResolvedUiTheme } from '../../lib/ui-prefs.js';
import { workspaceInitials } from '../../lib/workspace-gallery.js';
import { CloudEmblem } from '../CloudEmblem.js';
import { WorkspaceSwitcher } from '../WorkspaceSwitcher.js';
import { shouldShowTeamChrome } from './TeamSettingsModal.js';
import { WorkspaceHomeAccountMenu } from './WorkspaceHomeAccountMenu.js';

export interface WorkspaceHomeSidebarProps {
  auth?: AuthState;
  starredBoards: Board[];
  activeBoardId: string | null;
  hasActiveBoard: boolean;
  onOpenBoard: (boardId: string, sourceRect?: DOMRect | null) => void;
  onBackToCanvas: () => void;
  onOpenCreateTeam: (trigger?: HTMLElement | null) => void;
  onOpenTeamSettings: () => void;
  maxTeamsPerOwner: number;
  memberCount?: number | null;
  resolvedTheme?: ResolvedUiTheme;
  onToggleTheme?: () => void;
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens?: () => void;
  onOpenHelpFeedback?: () => void;
  proUpgradeUrl?: string | null;
  chromiumVisionEnabled?: boolean;
  oauthProviders?: OAuthProvider[];
  accountMenuOpen: boolean;
  onAccountMenuOpenChange: (open: boolean) => void;
}

export function WorkspaceHomeSidebar({
  auth,
  starredBoards,
  activeBoardId,
  hasActiveBoard,
  onOpenBoard,
  onBackToCanvas,
  onOpenCreateTeam,
  onOpenTeamSettings,
  maxTeamsPerOwner,
  memberCount,
  resolvedTheme = 'dark',
  onToggleTheme,
  onOpenPreferences,
  onOpenAgentTokens,
  onOpenHelpFeedback,
  proUpgradeUrl = null,
  chromiumVisionEnabled = false,
  oauthProviders = [],
  accountMenuOpen,
  onAccountMenuOpenChange,
}: WorkspaceHomeSidebarProps) {
  const isGuest = Boolean(auth?.required) && auth?.workspace?.kind === 'guest';
  const isCloudUser = Boolean(auth?.required) && Boolean(auth?.user) && !isGuest;
  const isTeam = isCloudUser && auth?.workspace?.kind === 'team';
  const teamCount = (auth?.workspaces ?? []).filter((w) => w.kind === 'team').length;
  const showTeamChrome = shouldShowTeamChrome({
    isCloud: isCloudUser,
    workspaceKind: auth?.workspace?.kind,
    teamCount,
  });
  const workspaceName = isCloudUser
    ? (auth?.workspace?.name ?? 'Personal')
    : isGuest
      ? 'Guest Workspace'
      : 'Local Workspace';
  const roleLabel = isTeam
    ? auth?.role === 'owner'
      ? 'Workspace owner'
      : auth?.role === 'viewer'
        ? 'Viewer'
        : 'Editor'
    : isCloudUser
      ? 'Personal account'
      : isGuest
        ? 'Guest session'
        : 'Local studio';
  const userName = isCloudUser
    ? (auth?.user?.name ?? 'Designer')
    : isGuest
      ? 'Guest'
      : 'Local mode';

  return (
    <aside
      data-testid="workspace-home-sidebar"
      className="relative w-[248px] shrink-0 flex flex-col h-full select-none overflow-hidden"
      style={{
        background: 'var(--oc-bg)',
        color: 'var(--oc-text)',
      }}
    >
      <div className="relative z-10 px-4 pt-4 pb-2 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <CloudEmblem variant="tile" size={32} />
            <span className="text-[15px] font-bold leading-tight tracking-[-0.02em] truncate">
              AnyCanvas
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
            onOpenMembers={onOpenTeamSettings}
          />
        ) : (
          <div
            data-testid={isGuest ? 'workspace-home-guest-badge' : 'workspace-home-local-badge'}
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
                {isGuest ? 'Guest session' : 'Local studio'}
              </div>
            </div>
          </div>
        )}
      </div>

      {(isTeam || (isCloudUser && !showTeamChrome)) && (
        <nav aria-label="Workspace navigation" className="relative z-10 px-3 py-2 space-y-1">
          {isTeam && (
            <button
              type="button"
              data-testid="workspace-nav-team-settings"
              onClick={onOpenTeamSettings}
              className="oc-tactile w-full h-9 px-3 rounded-xl flex items-center justify-between gap-2 text-[13px] font-medium cursor-pointer hover:bg-[var(--oc-orb)]"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <span className="inline-flex items-center gap-2.5">
                <Users className="w-4 h-4 shrink-0" />
                <span>Team Settings</span>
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

          {isCloudUser && !showTeamChrome && (
            <button
              type="button"
              data-testid="workspace-nav-create-team"
              onClick={(e) => onOpenCreateTeam(e.currentTarget)}
              className="oc-tactile w-full h-9 px-3 rounded-xl flex items-center gap-2.5 text-[13px] font-medium cursor-pointer hover:bg-[var(--oc-orb)]"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Create Team</span>
            </button>
          )}
        </nav>
      )}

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
              const isActive = board.id === activeBoardId;
              return (
                <button
                  key={board.id}
                  type="button"
                  data-testid={`workspace-starred-pin-${board.id}`}
                  onClick={(e) => onOpenBoard(board.id, e.currentTarget.getBoundingClientRect())}
                  className="oc-tactile w-full h-8 px-2.5 rounded-xl flex items-center gap-2.5 text-left text-[12.5px] cursor-pointer hover:bg-[var(--oc-orb)]"
                  style={{
                    color: isActive ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                    fontWeight: isActive ? 600 : 500,
                  }}
                >
                  <Star
                    aria-hidden="true"
                    className="w-3.5 h-3.5 shrink-0"
                    fill={isActive ? 'currentColor' : 'none'}
                    style={{ color: isActive ? 'var(--oc-accent)' : 'var(--oc-text-subtle)' }}
                  />
                  <span className="truncate">{board.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {starredBoards.length === 0 && <div className="flex-1" />}

      {onOpenHelpFeedback && (
        <div className="relative z-10 px-3 pb-1">
          <button
            type="button"
            data-testid="workspace-sidebar-help-feedback-btn"
            onClick={onOpenHelpFeedback}
            className="oc-tactile w-full h-9 px-3 rounded-xl flex items-center gap-2.5 text-[12.5px] font-medium cursor-pointer hover:bg-[var(--oc-orb)] transition-colors"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <LifeBuoy className="w-4 h-4 shrink-0" />
            <span>Help &amp; Feedback</span>
          </button>
        </div>
      )}

      {/* Interactive bottom-left frosted user card & upward Cloud account menu */}
      <WorkspaceHomeAccountMenu
        isCloudUser={isCloudUser}
        isGuest={isGuest}
        oauthProviders={oauthProviders}
        auth={auth}
        userName={userName}
        roleLabel={roleLabel}
        resolvedTheme={resolvedTheme}
        onToggleTheme={onToggleTheme}
        onOpenPreferences={onOpenPreferences}
        onOpenAgentTokens={onOpenAgentTokens}
        onOpenHelpFeedback={onOpenHelpFeedback}
        proUpgradeUrl={proUpgradeUrl}
        chromiumVisionEnabled={chromiumVisionEnabled}
        open={accountMenuOpen}
        onOpenChange={onAccountMenuOpenChange}
      />
    </aside>
  );
}
