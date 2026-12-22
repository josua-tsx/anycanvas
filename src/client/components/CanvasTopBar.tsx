import {
  Box,
  Command,
  Download,
  LayoutGrid,
  Moon,
  MoreHorizontal,
  PanelLeftOpen,
  Play,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  Artboard,
  Board,
  BoardPresenceUser,
  PublicRuntimeConfig,
} from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { SidebarPagesControl } from '../hooks/useBoardPages.js';
import type { HandoffScopeOverride, ResolvedHandoffData } from '../hooks/useHandoffWorkspace.js';
import type { useWorkspaceHome } from '../hooks/useWorkspaceHome.js';
import type { CanvasSection } from '../lib/board-meta.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';
import type { ResolvedUiTheme } from '../lib/ui-prefs.js';
import { AccountMenu } from './AccountMenu.js';
import { BoardSwitcherMenu } from './BoardSwitcherMenu.js';
import { GuestSignInPopover } from './GuestSignInPopover.js';
import { HandoffSplitButton } from './HandoffSplitButton.js';
import { PresenceAvatarStack } from './PresenceAvatarStack.js';
import { SharePopover } from './SharePopover.js';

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
  artboards: readonly Artboard[];
  sections: readonly CanvasSection[];
  selectedArtboardIds: readonly string[];
  selectedSectionId: string | null;
  pagesControl?: Pick<SidebarPagesControl, 'pages' | 'activePageId'>;
  resolveHandoffData: (override?: HandoffScopeOverride) => ResolvedHandoffData | null;
  showToast: (text: string, opts?: { variant?: 'success' | 'info' | 'error' }) => void;
  auth?: AuthState;
  runtimeConfig?: PublicRuntimeConfig;
  onOpenPreferences?: (tab?: 'appearance' | 'account', trigger?: HTMLElement | null) => void;
  onOpenAgentTokens?: (trigger?: HTMLElement | null) => void;
  onOpenHelpFeedback?: () => void;
  workspaceHome?: Pick<
    ReturnType<typeof useWorkspaceHome>,
    'openHome' | 'openCreateTeam' | 'openTeamSettings'
  >;
  presenceUsers?: BoardPresenceUser[];
  localDisplayName?: string;
  activeFloatingMenu?: ActiveFloatingMenu;
  onSetActiveFloatingMenu?: (menu: ActiveFloatingMenu) => void;
  resolvedTheme?: ResolvedUiTheme;
  onToggleTheme?: () => void;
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
  artboards,
  sections,
  selectedArtboardIds,
  selectedSectionId,
  pagesControl,
  resolveHandoffData,
  showToast,
  auth,
  runtimeConfig,
  onOpenPreferences,
  onOpenAgentTokens,
  onOpenHelpFeedback,
  workspaceHome,
  presenceUsers = [],
  localDisplayName = '',
  activeFloatingMenu,
  onSetActiveFloatingMenu,
  resolvedTheme = 'dark',
  onToggleTheme,
}: CanvasTopBarProps) {
  const [internalMoreOpen, setInternalMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const isControlled = Boolean(onSetActiveFloatingMenu);
  const moreOpen = isControlled ? activeFloatingMenu === 'topbar-more' : internalMoreOpen;
  const initialCollapsedRef = useRef(sidebarCollapsed);
  const sidebarToggledRef = useRef(false);
  if (sidebarCollapsed !== initialCollapsedRef.current) {
    sidebarToggledRef.current = true;
  }
  const sidebarToggled = sidebarToggledRef.current;
  const collapsedPillPresence = useAnimatedPresence(sidebarCollapsed, 100);
  const morePresence = useAnimatedPresence(moreOpen, 140);
  const setMoreOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(moreOpen) : next;
    if (onSetActiveFloatingMenu) {
      onSetActiveFloatingMenu(resolved ? 'topbar-more' : 'none');
    } else {
      setInternalMoreOpen(resolved);
    }
  };

  const oauthProviders = runtimeConfig?.auth?.providers ?? [];
  const guestMode = runtimeConfig?.auth?.guestMode ?? 'standard';
  const showWorkspaceHomeBtn =
    Boolean(workspaceHome) && (auth?.workspace?.kind !== 'guest' || guestMode === 'open');
  const proUpgradeUrl = runtimeConfig?.plans?.proUpgradeUrl ?? null;
  const chromiumVisionEnabled = runtimeConfig?.capabilities.chromiumVision ?? false;
  const localInitial = (localDisplayName.trim()[0] ?? 'J').toUpperCase();

  useEffect(() => {
    if (!moreOpen || isControlled) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setInternalMoreOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInternalMoreOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen, isControlled]);

  return (
    <>
      {/* Collapsed Sidebar Top-Left Capsule (matches top-right capsule geometry) */}
      {collapsedPillPresence.mounted && (
        <div
          data-testid="collapsed-sidebar-pill"
          data-state={collapsedPillPresence.state}
          data-morph={sidebarToggled ? 'true' : 'false'}
          onPointerDown={(e) => e.stopPropagation()}
          className="oc-glass-pill oc-sidebar-pill-morph absolute top-4 left-4 z-40 h-[42px] p-[5px] rounded-[32px] flex items-center gap-[3px] select-none max-w-[calc(100vw-124px)] sm:max-w-[min(57vw,320px)]"
          style={{ color: 'var(--oc-text)' }}
        >
          <button
            type="button"
            aria-label="Expand sidebar"
            title="Expand sidebar"
            onClick={onToggleSidebar}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)] shrink-0"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
          <div className="min-w-0 flex-1 overflow-hidden">
            <BoardSwitcherMenu
              boards={boards}
              activeBoard={activeBoard}
              onSelectBoard={onSelectBoard}
              onCreateBoard={onCreateBoard}
              onRenameBoard={onRenameBoard}
              onDeleteBoard={onDeleteBoard}
              compact
              readOnly={auth?.role === 'viewer'}
              open={isControlled ? activeFloatingMenu === 'sidebar-board' : undefined}
              onOpenChange={
                onSetActiveFloatingMenu
                  ? (open) => onSetActiveFloatingMenu(open ? 'sidebar-board' : 'none')
                  : undefined
              }
              floatingMenuId="sidebar-board"
            />
          </div>
          {showWorkspaceHomeBtn && (
            <>
              <span
                aria-hidden="true"
                className="hidden sm:block w-px h-3.5 shrink-0"
                style={{ background: 'var(--oc-border)' }}
              />
              <button
                type="button"
                data-testid="open-workspace-home-btn"
                aria-label="All boards"
                title="All boards"
                onClick={(e) => workspaceHome!.openHome(e.currentTarget)}
                className="hidden sm:inline-flex w-8 h-8 rounded-full items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)] shrink-0"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      )}

      {/* Top-Right Floating Capsule (E01 / D01 / T01 / T02) */}
      <header
        data-testid="canvas-top-bar"
        onPointerDown={(e) => e.stopPropagation()}
        className="oc-glass-pill absolute top-4 z-40 h-[42px] p-[5px] rounded-[32px] flex items-center gap-[3px] select-none transition-[right] duration-200 max-w-[calc(100vw-2rem)]"
        style={{
          right: `${(workspaceMode === 'design' ? rightDrawerWidth : 0) + 16}px`,
          color: 'var(--oc-text)',
        }}
      >
        {auth?.workspace?.kind === 'team' && (
          <PresenceAvatarStack users={presenceUsers} selfUserId={auth.user?.id ?? null} />
        )}

        {workspaceMode === 'prototype' ? (
          <button
            type="button"
            data-testid="mode-design-btn"
            aria-pressed="true"
            onClick={() => onChangeWorkspaceMode('design')}
            className="h-8 px-3.5 rounded-full text-[12.5px] font-semibold cursor-pointer transition-colors"
            style={{
              background: 'var(--oc-active)',
              color: 'var(--oc-text)',
            }}
          >
            Design
          </button>
        ) : (
          <>
            {artboardCount > 0 && (
              <button
                type="button"
                data-testid="mode-prototype-btn"
                aria-pressed="false"
                title="Preview clickable prototype"
                onClick={() => onChangeWorkspaceMode('prototype')}
                className="hidden sm:inline-flex h-8 px-3 rounded-full text-[12.5px] font-medium items-center gap-1.5 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                style={{ color: 'var(--oc-text)' }}
              >
                <Play className="w-3.5 h-3.5" />
                <span>Prototype</span>
              </button>
            )}

            {activeBoard && artboardCount > 0 && (
              <div className="hidden sm:flex items-center">
                <HandoffSplitButton
                  board={activeBoard}
                  artboards={artboards}
                  sections={sections}
                  selectedArtboardIds={selectedArtboardIds}
                  canvasSelectedSectionId={selectedSectionId}
                  pagesControl={pagesControl}
                  resolveHandoffData={resolveHandoffData}
                  showToast={showToast}
                  activeFloatingMenu={activeFloatingMenu}
                  onSetActiveFloatingMenu={onSetActiveFloatingMenu}
                />
              </div>
            )}

            {activeBoard &&
              auth?.required &&
              auth.role !== 'viewer' &&
              auth.workspace?.kind !== 'guest' && (
                <div className="hidden sm:block">
                  <SharePopover
                    key={activeBoard.id}
                    boardId={activeBoard.id}
                    pagesControl={pagesControl}
                    open={isControlled ? activeFloatingMenu === 'topbar-share' : undefined}
                    onOpenChange={
                      onSetActiveFloatingMenu
                        ? (open) => onSetActiveFloatingMenu(open ? 'topbar-share' : 'none')
                        : undefined
                    }
                    floatingMenuId="topbar-share"
                  />
                </div>
              )}
          </>
        )}

        {/* More actions (•••) including Command Palette */}
        <div ref={moreRef} data-floating-menu="topbar-more" className="relative">
          <button
            type="button"
            data-testid="topbar-more-btn"
            aria-label="More actions"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
            className="h-8 px-2 rounded-full inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {morePresence.mounted && (
            <div
              data-testid="topbar-more-menu"
              data-state={morePresence.state}
              data-origin="top-right"
              className="oc-glass-panel oc-popover-surface oc-menu-frosted oc-menu-cascade absolute right-0 top-11 w-56 rounded-2xl p-1.5 z-50 flex flex-col gap-0.5"
              style={{ color: 'var(--oc-text)' }}
            >
              {workspaceMode === 'design' && artboardCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onChangeWorkspaceMode('prototype');
                    }}
                    className="sm:hidden h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Prototype</span>
                  </button>
                  {activeBoard && (
                    <>
                      <button
                        type="button"
                        data-testid="topbar-more-copy-handoff-btn"
                        onClick={() => {
                          setMoreOpen(false);
                          const data = resolveHandoffData({ scope: 'board' });
                          const text = data?.scoped.prompt;
                          if (!text) return;
                          void navigator.clipboard.writeText(text).then(
                            () => showToast(data.scoped.toastText || 'Copied Implement prompt'),
                            () =>
                              showToast('Copy failed. Use desktop Handoff menu', {
                                variant: 'error',
                              }),
                          );
                        }}
                        className="sm:hidden h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                        style={{ color: 'var(--oc-accent)' }}
                      >
                        <Box className="w-3.5 h-3.5" />
                        <span>Copy Implement Prompt</span>
                      </button>
                      {(() => {
                        const zipHref = resolveHandoffData({ scope: 'board' })?.zipHref;
                        return zipHref ? (
                          <a
                            href={zipHref}
                            download
                            data-testid="topbar-more-download-zip-btn"
                            onClick={() => setMoreOpen(false)}
                            className="sm:hidden h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                            style={{ color: 'var(--oc-text)' }}
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download .zip</span>
                          </a>
                        ) : null;
                      })()}
                    </>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  window.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }),
                  );
                }}
                className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center justify-between cursor-pointer hover:bg-[var(--oc-active)]"
                style={{ color: 'var(--oc-text)' }}
              >
                <span className="flex items-center gap-2">
                  <Command className="w-3.5 h-3.5" />
                  <span>Command Palette</span>
                </span>
                <kbd
                  className="oc-font-mono text-[10px]"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  ⌘K
                </kbd>
              </button>

              {onToggleTheme && (
                <button
                  type="button"
                  data-testid="topbar-theme-toggle-btn"
                  aria-label={
                    resolvedTheme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'
                  }
                  onClick={() => {
                    onToggleTheme();
                  }}
                  className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center justify-between cursor-pointer hover:bg-[var(--oc-active)]"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <span className="flex items-center gap-2">
                    {resolvedTheme === 'dark' ? (
                      <Sun className="w-3.5 h-3.5" />
                    ) : (
                      <Moon className="w-3.5 h-3.5" />
                    )}
                    <span>{resolvedTheme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
                  </span>
                </button>
              )}

              {onOpenPreferences && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenPreferences('appearance');
                  }}
                  className="h-8 px-2.5 rounded-xl text-left text-[12.5px] font-medium flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Settings</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Account / Guest Sign-In / Local Settings */}
        {auth?.required && auth.user && onOpenAgentTokens ? (
          auth.workspace?.kind === 'guest' ? (
            <GuestSignInPopover
              providers={oauthProviders}
              open={isControlled ? activeFloatingMenu === 'topbar-signin' : undefined}
              onOpenChange={
                onSetActiveFloatingMenu
                  ? (open) => onSetActiveFloatingMenu(open ? 'topbar-signin' : 'none')
                  : undefined
              }
              floatingMenuId="topbar-signin"
            />
          ) : (
            <AccountMenu
              user={auth.user}
              workspace={auth.workspace}
              usage={auth.usage}
              proUpgradeUrl={proUpgradeUrl}
              proExpiresAt={auth.proExpiresAt}
              latestPaymentSubmission={auth.latestPaymentSubmission}
              chromiumVisionEnabled={chromiumVisionEnabled}
              onOpenPreferences={onOpenPreferences}
              onOpenAgentTokens={() => onOpenAgentTokens()}
              onOpenCreateTeam={workspaceHome ? () => workspaceHome.openCreateTeam() : undefined}
              onOpenHelpFeedback={onOpenHelpFeedback}
              canManageTokens={auth.role !== 'viewer'}
              onLogout={auth.logout}
              open={isControlled ? activeFloatingMenu === 'topbar-account' : undefined}
              onOpenChange={
                onSetActiveFloatingMenu
                  ? (open) => onSetActiveFloatingMenu(open ? 'topbar-account' : 'none')
                  : undefined
              }
              floatingMenuId="topbar-account"
            />
          )
        ) : (
          onOpenPreferences && (
            <button
              type="button"
              data-testid="local-preferences-trigger"
              aria-label="Open preferences"
              title="Settings"
              onClick={(e) => onOpenPreferences('appearance', e.currentTarget)}
              className="w-[30px] h-[30px] mx-0.5 rounded-full text-[12px] font-bold inline-flex items-center justify-center cursor-pointer transition-opacity hover:opacity-90"
              style={{
                background: 'var(--oc-soft)',
                color: 'var(--oc-accent)',
              }}
            >
              {localInitial}
            </button>
          )
        )}
      </header>
    </>
  );
}
