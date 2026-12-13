import { LayoutGrid, PanelLeftOpen, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { Board, BoardPresenceUser, PublicRuntimeConfig } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { useWorkspaceHome } from '../hooks/useWorkspaceHome.js';
import { AccountMenu } from './AccountMenu.js';
import { BoardSwitcherMenu } from './BoardSwitcherMenu.js';
import { CloudEmblem } from './CloudEmblem.js';
import { GuestStatusMenu } from './GuestStatusMenu.js';
import { PresenceAvatarStack } from './PresenceAvatarStack.js';
import { SharePopover } from './SharePopover.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';

export interface CanvasTopBarProps {
  boards: Board[];
  activeBoard: Board | null;
  artboardCount: number;
  sidebarCollapsed: boolean;
  rightDrawerWidth: number;
  workspaceMode: 'design' | 'prototype';
  onToggleSidebar: () => void;
  onChangeWorkspaceMode: (mode: 'design' | 'prototype') => void;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onOpenHandoff: () => void;
  auth?: AuthState;
  runtimeConfig?: PublicRuntimeConfig;
  onOpenPreferences?: (tab?: 'appearance' | 'account', trigger?: HTMLElement | null) => void;
  onOpenAgentTokens?: (trigger?: HTMLElement | null) => void;
  workspaceHome?: Pick<ReturnType<typeof useWorkspaceHome>, 'openHome' | 'openCreateTeam'>;
  presenceUsers?: BoardPresenceUser[];
}

export function CanvasTopBar({
  boards,
  activeBoard,
  artboardCount,
  sidebarCollapsed,
  rightDrawerWidth,
  workspaceMode,
  onToggleSidebar,
  onChangeWorkspaceMode,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onOpenHandoff,
  auth,
  runtimeConfig,
  onOpenPreferences,
  onOpenAgentTokens,
  workspaceHome,
  presenceUsers = [],
}: CanvasTopBarProps) {
  const oauthProviders = runtimeConfig?.auth?.providers ?? [];
  const proUpgradeUrl = runtimeConfig?.plans?.proUpgradeUrl ?? null;
  const chromiumVisionEnabled = runtimeConfig?.capabilities.chromiumVision ?? false;
  const maxTeamsPerOwner = runtimeConfig?.teams?.maxTeamsPerOwner ?? 5;
  return (
    <>
      {/* Collapsed Sidebar Top-Left Liquid Glass Fallback Pill */}
      {sidebarCollapsed && (
        <div
          data-testid="collapsed-sidebar-pill"
          onPointerDown={(e) => e.stopPropagation()}
          className="oc-glass-pill oc-pop-in absolute top-4 left-4 z-40 h-10 pl-2.5 pr-1.5 rounded-full flex items-center gap-1.5 select-none max-w-[calc(100vw-2rem)]"
          style={{ color: 'var(--oc-text)' }}
        >
          <CloudEmblem size={18} />
          {auth && (
            <WorkspaceSwitcher
              auth={auth}
              variant="pill"
              maxTeamsPerOwner={maxTeamsPerOwner}
              onOpenCreateTeam={workspaceHome?.openCreateTeam}
              onOpenMembers={workspaceHome ? () => workspaceHome.openHome('members') : undefined}
            />
          )}
          <button
            type="button"
            aria-label="Expand sidebar"
            title="Expand sidebar"
            onClick={onToggleSidebar}
            className="oc-icon-orb !w-7 !h-7"
          >
            <PanelLeftOpen className="w-3.5 h-3.5" />
          </button>
          {workspaceHome && (
            <button
              type="button"
              data-testid="open-workspace-home-btn"
              aria-label="All boards"
              title="All boards"
              onClick={(e) => workspaceHome.openHome('boards', e.currentTarget)}
              className="oc-icon-orb !w-7 !h-7"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          )}
          <BoardSwitcherMenu
            boards={boards}
            activeBoard={activeBoard}
            onSelectBoard={onSelectBoard}
            onCreateBoard={onCreateBoard}
            onRenameBoard={onRenameBoard}
            onDeleteBoard={onDeleteBoard}
            compact
            readOnly={auth?.role === 'viewer'}
          />
        </div>
      )}

      {/* Island 2: Single Floating Top-Right Liquid Glass Capsule */}
      <header
        data-testid="canvas-top-bar"
        onPointerDown={(e) => e.stopPropagation()}
        className={`oc-glass-pill absolute ${sidebarCollapsed ? 'top-16 sm:top-4' : 'top-4'} z-40 h-10 p-1 rounded-full flex items-center gap-1 select-none transition-[right] duration-200 max-w-[calc(100vw-2rem)]`}
        style={{
          right: `${(workspaceMode === 'design' ? rightDrawerWidth : 0) + 16}px`,
          color: 'var(--oc-text)',
        }}
      >
        {auth?.workspace?.kind === 'team' && (
          <PresenceAvatarStack users={presenceUsers} selfUserId={auth.user?.id ?? null} />
        )}
        <div
          role="group"
          aria-label="Workspace mode"
          data-testid="workspace-mode-switcher"
          className="inline-flex items-center gap-0.5"
        >
          <button
            type="button"
            data-testid="mode-design-btn"
            aria-pressed={workspaceMode === 'design'}
            onClick={() => onChangeWorkspaceMode('design')}
            className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold cursor-pointer transition-all"
            style={{
              background: workspaceMode === 'design' ? 'var(--oc-active-row-bg)' : 'transparent',
              color: workspaceMode === 'design' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              boxShadow: workspaceMode === 'design' ? 'var(--oc-active-row-shadow)' : 'none',
            }}
          >
            Design
          </button>
          <button
            type="button"
            data-testid="mode-prototype-btn"
            aria-pressed={workspaceMode === 'prototype'}
            disabled={artboardCount === 0}
            title={
              artboardCount === 0
                ? 'Add at least one screen to preview prototype'
                : 'Preview clickable prototype'
            }
            onClick={() => onChangeWorkspaceMode('prototype')}
            className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold cursor-pointer transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            style={{
              background: workspaceMode === 'prototype' ? 'var(--oc-active-row-bg)' : 'transparent',
              color: workspaceMode === 'prototype' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              boxShadow: workspaceMode === 'prototype' ? 'var(--oc-active-row-shadow)' : 'none',
            }}
          >
            Prototype
          </button>
        </div>

        {activeBoard && workspaceMode === 'design' && (
          <>
            <span className="w-px h-4 mx-0.5" style={{ background: 'var(--oc-border)' }} />
            <button
              type="button"
              data-testid="handoff-primary-cta"
              aria-label="Handoff"
              title="Open Handoff & Dev Inspect"
              onClick={onOpenHandoff}
              className="oc-sky-cta h-8 px-3.5 rounded-full text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Handoff</span>
            </button>
          </>
        )}
        {auth?.required && auth.role !== 'viewer' && activeBoard && workspaceMode === 'design' && (
          <>
            <span className="w-px h-4 mx-0.5" style={{ background: 'var(--oc-border)' }} />
            <SharePopover
              key={activeBoard.id}
              boardId={activeBoard.id}
              isGuest={auth.workspace?.kind === 'guest'}
              providers={oauthProviders}
            />
          </>
        )}
        {auth?.required && auth.user && onOpenAgentTokens ? (
          <>
            <span className="w-px h-4 mx-0.5" style={{ background: 'var(--oc-border)' }} />
            {auth.workspace?.kind === 'guest' ? (
              <GuestStatusMenu
                workspace={auth.workspace}
                usage={auth.usage}
                providers={oauthProviders}
                onOpenPreferences={onOpenPreferences}
                onOpenAgentTokens={() => onOpenAgentTokens()}
                onLogout={auth.logout}
              />
            ) : (
              <AccountMenu
                user={auth.user}
                workspace={auth.workspace}
                usage={auth.usage}
                proUpgradeUrl={proUpgradeUrl}
                chromiumVisionEnabled={chromiumVisionEnabled}
                onOpenPreferences={onOpenPreferences}
                onOpenAgentTokens={() => onOpenAgentTokens()}
                canManageTokens={auth.role !== 'viewer'}
                onLogout={auth.logout}
              />
            )}
          </>
        ) : (
          onOpenPreferences && (
            <>
              <span className="w-px h-4 mx-0.5" style={{ background: 'var(--oc-border)' }} />
              <button
                type="button"
                data-testid="local-preferences-trigger"
                aria-label="Open preferences"
                title="Preferences"
                onClick={(e) => onOpenPreferences('appearance', e.currentTarget)}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors"
                style={{
                  background: 'var(--oc-orb)',
                  color: 'var(--oc-text)',
                }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </>
          )
        )}
      </header>
    </>
  );
}
