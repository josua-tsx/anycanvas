import {
  Check,
  ChevronDown,
  ClipboardCopy,
  Columns2,
  Download,
  PanelLeftOpen,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Board, BoardPresenceUser, OAuthProvider } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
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
  copiedPrompt: boolean;
  onToggleSidebar: () => void;
  onChangeWorkspaceMode: (mode: 'design' | 'prototype') => void;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onCopyImplementPrompt: () => void;
  onCopyFeedbackPrompt: () => void;
  onExportHandoffZip: () => void;
  onOpenLiveCompare: () => void;
  auth?: AuthState;
  oauthProviders?: OAuthProvider[];
  proUpgradeUrl?: string | null;
  chromiumVisionEnabled?: boolean;
  onOpenPreferences?: (tab?: 'appearance' | 'account', trigger?: HTMLElement | null) => void;
  onOpenAgentTokens?: (trigger?: HTMLElement | null) => void;
  presenceUsers?: BoardPresenceUser[];
}

export function CanvasTopBar({
  boards,
  activeBoard,
  artboardCount,
  sidebarCollapsed,
  rightDrawerWidth,
  workspaceMode,
  copiedPrompt,
  onToggleSidebar,
  onChangeWorkspaceMode,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onCopyImplementPrompt,
  onCopyFeedbackPrompt,
  onExportHandoffZip,
  onOpenLiveCompare,
  auth,
  oauthProviders = [],
  proUpgradeUrl = null,
  chromiumVisionEnabled = false,
  onOpenPreferences,
  onOpenAgentTokens,
  presenceUsers = [],
}: CanvasTopBarProps) {
  const [handoffMenuOpen, setHandoffMenuOpen] = useState(false);
  const handoffMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!handoffMenuOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (handoffMenuRef.current && !handoffMenuRef.current.contains(e.target as Node)) {
        setHandoffMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHandoffMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [handoffMenuOpen]);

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
          {auth && <WorkspaceSwitcher auth={auth} variant="pill" />}
          <button
            type="button"
            aria-label="Expand sidebar"
            title="Expand sidebar"
            onClick={onToggleSidebar}
            className="oc-icon-orb !w-7 !h-7"
          >
            <PanelLeftOpen className="w-3.5 h-3.5" />
          </button>
          <BoardSwitcherMenu
            boards={boards}
            activeBoard={activeBoard}
            onSelectBoard={onSelectBoard}
            onCreateBoard={onCreateBoard}
            onRenameBoard={onRenameBoard}
            onDeleteBoard={onDeleteBoard}
            compact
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
            <div ref={handoffMenuRef} className="relative">
              <div className="oc-sky-cta inline-flex items-center rounded-full overflow-hidden">
                <button
                  type="button"
                  data-testid="handoff-primary-cta"
                  aria-label={copiedPrompt ? 'Copied!' : 'Copy Implement Prompt'}
                  title="Copy Implement Prompt"
                  onClick={onCopyImplementPrompt}
                  className="h-8 pl-3.5 pr-2 text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPrompt ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <ClipboardCopy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedPrompt ? 'Copied!' : 'Handoff'}</span>
                </button>
                <button
                  type="button"
                  aria-label="Handoff options"
                  onClick={() => setHandoffMenuOpen((v) => !v)}
                  className="h-8 pl-1.5 pr-2.5 text-white inline-flex items-center justify-center cursor-pointer"
                  style={{
                    borderLeft: '1px solid rgba(255,255,255,0.2)',
                  }}
                >
                  <ChevronDown className="w-3 h-3" />
                </button>
              </div>

              {handoffMenuOpen && (
                <div
                  data-testid="handoff-menu"
                  className="oc-glass-panel oc-pop-in absolute right-0 top-10 w-52 rounded-2xl p-1.5 z-50 flex flex-col gap-0.5"
                >
                  <button
                    type="button"
                    data-testid="handoff-copy-feedback-btn"
                    onClick={() => {
                      onCopyFeedbackPrompt();
                      setHandoffMenuOpen(false);
                    }}
                    className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <ClipboardCopy className="w-3.5 h-3.5" />
                    <span>Copy Feedback Prompt</span>
                  </button>
                  <button
                    type="button"
                    data-testid="handoff-export-zip-btn"
                    onClick={() => {
                      onExportHandoffZip();
                      setHandoffMenuOpen(false);
                    }}
                    className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer transition-colors"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Handoff (.zip)</span>
                  </button>
                  <button
                    type="button"
                    data-testid="handoff-live-compare-btn"
                    disabled={artboardCount === 0}
                    title={
                      artboardCount === 0
                        ? 'Add at least one screen to compare with a live app'
                        : 'Compare a screen with a live localhost app'
                    }
                    onClick={() => {
                      if (artboardCount === 0) {
                        return;
                      }
                      onOpenLiveCompare();
                      setHandoffMenuOpen(false);
                    }}
                    className="h-8 px-2.5 rounded-xl text-left text-[12px] inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    style={{ color: 'var(--oc-text)' }}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    <span>Compare with Live App</span>
                  </button>
                </div>
              )}
            </div>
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
                workspaceSwitcher={<WorkspaceSwitcher auth={auth} variant="menu" />}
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
