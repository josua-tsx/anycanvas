import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  FolderOpen,
  GitBranch,
  History,
  Layers,
  LayoutGrid,
  Lock,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Search,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AgentActivitySnapshot, Artboard, Board, BoardNote } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { useWorkspaceHome } from '../hooks/useWorkspaceHome.js';
import type { CanvasSection } from '../lib/board-meta.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import { isArtboardInSection } from '../lib/section-geometry.js';
import type { ResolvedUiTheme } from '../lib/ui-prefs.js';
import { BoardSwitcherMenu } from './BoardSwitcherMenu.js';
import { CloudEmblem } from './CloudEmblem.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';

export interface SidebarProps {
  collapsed: boolean;
  isDrawerOverlay?: boolean;
  resolvedTheme: ResolvedUiTheme;
  boards: Board[];
  activeBoard: Board | null;
  artboards: Artboard[];
  sections: CanvasSection[];
  notes?: BoardNote[];
  selectedNoteId?: string | null;
  selectedArtboardIds: string[];
  lockedIds: string[];
  openCommentCount: number;
  designTokenCount: number;
  flowCount: number;
  rightDrawer: RightDrawerKind;
  agentActivity: AgentActivitySnapshot;
  renamingArtboardId: string | null;
  onStartRenameArtboard: (artboardId: string) => void;
  onCancelRenameArtboard: () => void;
  onCommitRenameArtboard: (artboardId: string, newTitle: string) => Promise<void>;
  onToggleSidebar: () => void;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onFocusArtboard: (artboard: Artboard) => void;
  onFocusNote?: (note: BoardNote) => void;
  onToggleRightDrawer: (kind: Exclude<RightDrawerKind, null>) => void;
  onOpenDesignSystem?: () => void;
  designSystemOpen?: boolean;
  onOpenHistory?: () => void;
  onOpenCommandPalette: () => void;
  onToggleConnectAgent: () => void;
  onDeleteSection?: (section: CanvasSection) => void;
  onOpenSectionHandoff?: (section: CanvasSection) => void;
  workspaceHome?: Pick<ReturnType<typeof useWorkspaceHome>, 'openHome' | 'openCreateTeam'>;
  maxTeamsPerOwner?: number;
  auth?: AuthState;
}

export function Sidebar({
  collapsed,
  isDrawerOverlay = false,
  boards,
  activeBoard,
  artboards,
  sections,
  notes = [],
  selectedNoteId = null,
  selectedArtboardIds,
  lockedIds,
  openCommentCount,
  designTokenCount,
  flowCount,
  rightDrawer,
  agentActivity,
  renamingArtboardId,
  onStartRenameArtboard,
  onCancelRenameArtboard,
  onCommitRenameArtboard,
  onToggleSidebar,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onFocusArtboard,
  onFocusNote,
  onToggleRightDrawer,
  onOpenDesignSystem,
  designSystemOpen = false,
  onOpenHistory,
  onOpenCommandPalette,
  onToggleConnectAgent,
  onDeleteSection,
  onOpenSectionHandoff,
  workspaceHome,
  maxTeamsPerOwner = 5,
  auth,
}: SidebarProps) {
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [renameDraft, setRenameDraft] = useState('');
  const committingRef = useRef(false);
  const artboardsRef = useRef(artboards);
  artboardsRef.current = artboards;

  useEffect(() => {
    if (!renamingArtboardId) {
      return;
    }
    const target = artboardsRef.current.find((a) => a.id === renamingArtboardId);
    if (target) {
      setRenameDraft(target.title);
      committingRef.current = false;
    }
  }, [renamingArtboardId]);

  useEffect(() => {
    if (collapsed || !isDrawerOverlay) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onToggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [collapsed, isDrawerOverlay, onToggleSidebar]);

  if (collapsed) {
    return null;
  }

  const assignedIds = new Set<string>();
  const sectionGroups = sections.map((section) => {
    const items = artboards.filter((a) => {
      if (assignedIds.has(a.id)) {
        return false;
      }
      if (isArtboardInSection(a, section)) {
        assignedIds.add(a.id);
        return true;
      }
      return false;
    });
    return { section, items };
  });
  const ungrouped = artboards.filter((a) => !assignedIds.has(a.id));

  const commitSidebarRename = async (artboard: Artboard) => {
    if (committingRef.current) {
      return;
    }
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === artboard.title) {
      onCancelRenameArtboard();
      return;
    }
    committingRef.current = true;
    try {
      await onCommitRenameArtboard(artboard.id, trimmed);
    } finally {
      committingRef.current = false;
    }
  };

  const renderArtboardRow = (artboard: Artboard) => {
    const isSelected = selectedArtboardIds.includes(artboard.id);
    const isDecided = artboard.status === 'decided';
    const isStart = activeBoard?.prototypeStartArtboardId === artboard.id;
    const isLocked = lockedIds.includes(artboard.id);
    const isWorking =
      agentActivity.activeCount > 0 &&
      agentActivity.recentEvents.some(
        (e) =>
          e.status === 'running' &&
          e.toolName === 'update_artboard' &&
          e.artboardId === artboard.id,
      );
    const isEditing = renamingArtboardId === artboard.id;

    return (
      <div key={artboard.id} className="oc-tree-item group">
        {isEditing ? (
          <div className="oc-tree-row" data-active="true">
            <input
              type="text"
              autoFocus
              data-testid={`sidebar-rename-input-${artboard.id}`}
              aria-label={`Rename ${artboard.title}`}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => void commitSidebarRename(artboard)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitSidebarRename(artboard);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  onCancelRenameArtboard();
                }
              }}
              className="flex-1 min-w-0 h-6 px-1.5 rounded text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-accent)',
                color: 'var(--oc-text)',
              }}
            />
          </div>
        ) : (
          <div className="oc-tree-row" data-active={isSelected ? 'true' : 'false'}>
            <button
              type="button"
              data-testid={`outline-artboard-${artboard.id}`}
              onClick={() => onFocusArtboard(artboard)}
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left text-[12.5px] cursor-pointer"
              style={{
                color: isSelected || isWorking ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                fontWeight: isSelected || isWorking ? 600 : 400,
              }}
            >
              <span className="truncate">{artboard.title}</span>
            </button>
            <span className="flex items-center gap-1 shrink-0">
              {auth?.role !== 'viewer' && (
                <button
                  type="button"
                  data-testid={`sidebar-rename-btn-${artboard.id}`}
                  aria-label={`Rename ${artboard.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onStartRenameArtboard(artboard.id);
                  }}
                  className="w-5 h-5 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer transition-opacity"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  <Pencil className="w-3 h-3" />
                </button>
              )}
              {isWorking ? (
                <span
                  data-testid={`outline-working-${artboard.id}`}
                  className="oc-font-mono text-[9.5px] font-semibold px-1.5 py-0.5 rounded-full uppercase"
                  style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
                >
                  LIVE
                </span>
              ) : (
                <>
                  {isStart && (
                    <span
                      className="oc-font-mono text-[9px] font-semibold uppercase tracking-[0.04em]"
                      style={{ color: 'var(--oc-accent)' }}
                    >
                      START
                    </span>
                  )}
                  {isLocked && (
                    <Lock className="w-3 h-3" style={{ color: 'var(--oc-text-subtle)' }} />
                  )}
                  {isDecided && (
                    <Check
                      className="w-3.5 h-3.5"
                      aria-label="Decided"
                      style={{ color: 'var(--oc-success)' }}
                    />
                  )}
                </>
              )}
            </span>
          </div>
        )}
      </div>
    );
  };

  const isCreating = agentActivity.status === 'creating';
  const isReady = agentActivity.status === 'ready';

  const inspectorItems: Array<{
    id: string;
    testId: string;
    label: string;
    count: number;
    icon: typeof Layers;
    active: boolean;
    onClick: () => void;
  }> = [
    ...(onOpenDesignSystem
      ? [
          {
            id: 'design-system',
            testId: 'sidebar-design-system-btn',
            label: 'Design System',
            count: designTokenCount,
            icon: Layers,
            active: designSystemOpen,
            onClick: onOpenDesignSystem,
          },
        ]
      : []),
    {
      id: 'comments',
      testId: 'sidebar-comments-btn',
      label: 'Comments',
      count: openCommentCount,
      icon: MessageSquare,
      active: rightDrawer === 'comments',
      onClick: () => onToggleRightDrawer('comments'),
    },
    {
      id: 'flows',
      testId: 'sidebar-flows-btn',
      label: 'Flows',
      count: flowCount,
      icon: GitBranch,
      active: rightDrawer === 'flows',
      onClick: () => onToggleRightDrawer('flows'),
    },
  ];

  return (
    <>
      {isDrawerOverlay && (
        <div
          data-testid="sidebar-drawer-backdrop"
          className="fixed inset-0 z-30"
          style={{ backgroundColor: 'color-mix(in srgb, var(--oc-bg) 52%, transparent)' }}
          onClick={onToggleSidebar}
        />
      )}
      <aside
        data-testid="boards-sidebar"
        role={isDrawerOverlay ? 'dialog' : undefined}
        aria-label={isDrawerOverlay ? 'Workspace navigation' : undefined}
        className={`oc-glass-panel w-[248px] max-w-[calc(100vw-2rem)] shrink-0 flex flex-col ${isDrawerOverlay ? 'fixed z-40' : 'absolute z-20'} top-4 bottom-4 left-4 rounded-[22px] overflow-hidden select-none`}
        style={{ color: 'var(--oc-text)' }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Daylight / Twilight Photographic Cloud Crest Header */}
        <div
          data-testid="sidebar-cloud-crest"
          className="oc-cloud-crest px-3.5 pt-3.5 pb-4 shrink-0"
        >
          <div className="relative z-10 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="oc-cloud-badge">
                  <CloudEmblem size={20} />
                </span>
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
              <div className="flex items-center gap-1">
                {workspaceHome && (
                  <button
                    type="button"
                    data-testid="open-workspace-home-btn"
                    aria-label="All boards"
                    title="All boards"
                    onClick={(e) => workspaceHome.openHome('boards', e.currentTarget)}
                    className="oc-icon-orb"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  onClick={onToggleSidebar}
                  className="oc-icon-orb"
                >
                  <PanelLeftClose className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {auth && (
              <WorkspaceSwitcher
                auth={auth}
                maxTeamsPerOwner={maxTeamsPerOwner}
                onOpenCreateTeam={workspaceHome?.openCreateTeam}
                onOpenMembers={workspaceHome ? () => workspaceHome.openHome('members') : undefined}
              />
            )}

            <BoardSwitcherMenu
              boards={boards}
              activeBoard={activeBoard}
              onSelectBoard={onSelectBoard}
              onCreateBoard={onCreateBoard}
              onRenameBoard={onRenameBoard}
              onDeleteBoard={onDeleteBoard}
              screenCount={artboards.length}
              crestMode
              readOnly={auth?.role === 'viewer'}
            />
          </div>
        </div>

        {/* Tree 1: Ghost Headers + Curved Hairlines + Single Lifted Active Row */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3.5 flex flex-col gap-4">
          {artboards.length === 0 && notes.length === 0 ? (
            <p
              className="px-2 py-3 text-[12px] leading-relaxed"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              No screens yet. Use{' '}
              <span className="oc-font-mono" style={{ color: 'var(--oc-text-muted)' }}>
                +
              </span>{' '}
              in the dock or press{' '}
              <span className="oc-font-mono" style={{ color: 'var(--oc-text-muted)' }}>
                A
              </span>
              .
            </p>
          ) : (
            <>
              {sectionGroups.map(({ section, items }) => {
                const isClosed = collapsedSections[section.id] === true;
                return (
                  <div key={section.id} className="flex flex-col gap-1">
                    <div className="group flex items-center justify-between gap-1 px-1.5 py-0.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedSections((prev) => ({ ...prev, [section.id]: !isClosed }))
                        }
                        className="flex-1 min-w-0 flex items-center justify-between text-[11px] font-bold tracking-[0.02em] cursor-pointer"
                        style={{ color: 'var(--oc-text-subtle)' }}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          {isClosed ? (
                            <ChevronRight className="w-3 h-3 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3 h-3 shrink-0" />
                          )}
                          <FolderOpen
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--oc-accent)' }}
                          />
                          <span className="truncate">{section.title}</span>
                        </span>
                        <span className="oc-font-mono tabular-nums shrink-0 text-[10.5px] font-medium">
                          {items.length}
                        </span>
                      </button>
                      {onOpenSectionHandoff && (
                        <button
                          type="button"
                          data-testid={`sidebar-handoff-section-${section.id}`}
                          aria-label={`Handoff ${section.title}`}
                          title={`Handoff ${section.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenSectionHandoff(section);
                          }}
                          className="w-5 h-5 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer shrink-0 transition-opacity"
                          style={{ color: 'var(--oc-accent)' }}
                        >
                          <ClipboardCopy className="w-3 h-3" />
                        </button>
                      )}
                      {onDeleteSection && auth?.role !== 'viewer' && (
                        <button
                          type="button"
                          data-testid={`sidebar-delete-section-${section.id}`}
                          aria-label={`Delete section ${section.title}`}
                          title={`Delete section ${section.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSection(section);
                          }}
                          className="w-5 h-5 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer shrink-0 transition-opacity"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    {!isClosed && items.length > 0 && (
                      <div className="oc-tree-list">
                        {items.map((item) => renderArtboardRow(item))}
                      </div>
                    )}
                  </div>
                );
              })}

              {ungrouped.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div
                    className="px-1.5 py-0.5 flex items-center justify-between text-[11px] font-bold tracking-[0.02em]"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    <span>{sectionGroups.length > 0 ? 'Explorations' : 'Screens'}</span>
                    <span className="oc-font-mono tabular-nums text-[10.5px] font-medium">
                      {ungrouped.length}
                    </span>
                  </div>
                  <div className="oc-tree-list">
                    {ungrouped.map((item) => renderArtboardRow(item))}
                  </div>
                </div>
              )}

              {notes.length > 0 && (
                <div className="flex flex-col gap-1">
                  <div
                    className="px-1.5 py-0.5 flex items-center justify-between text-[11px] font-bold tracking-[0.02em]"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  >
                    <span>Canvas Notes</span>
                    <span className="oc-font-mono tabular-nums text-[10.5px] font-medium">
                      {notes.length}
                    </span>
                  </div>
                  <div className="oc-tree-list">
                    {notes.map((note) => {
                      const active = selectedNoteId === note.id;
                      const label =
                        note.title.trim() || note.body.trim().split('\n')[0] || 'Untitled note';
                      return (
                        <div key={note.id} className="oc-tree-item">
                          <button
                            type="button"
                            data-testid={`sidebar-note-row-${note.id}`}
                            onClick={() => onFocusNote?.(note)}
                            className="oc-tree-row text-left text-[12.5px] cursor-pointer"
                            data-active={active ? 'true' : 'false'}
                            style={{
                              color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                              fontWeight: active ? 600 : 400,
                            }}
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              <StickyNote
                                className="w-3.5 h-3.5 shrink-0"
                                style={{
                                  color: active ? 'var(--oc-accent)' : 'var(--oc-text-subtle)',
                                }}
                              />
                              <span className="truncate">{label}</span>
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Board Inspector Panels */}
        <nav
          className="px-3 py-2 flex flex-col gap-0.5 shrink-0"
          style={{ borderTop: '1px solid var(--oc-border)' }}
        >
          {inspectorItems.map((item) => {
            const Icon = item.icon;
            const active = item.active;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                onClick={item.onClick}
                className="oc-tree-row !px-2.5 text-[12px] cursor-pointer"
                data-active={active ? 'true' : 'false'}
                style={{
                  color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  fontWeight: active ? 600 : 500,
                }}
              >
                <span className="flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </span>
                <span
                  className="oc-font-mono tabular-nums text-[10.5px]"
                  style={{ color: active ? 'var(--oc-accent)' : 'var(--oc-text-subtle)' }}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
          {onOpenHistory && (
            <button
              type="button"
              data-testid="sidebar-history-btn"
              onClick={() => onOpenHistory()}
              className="oc-tree-row !px-2.5 text-[12px] cursor-pointer"
              style={{ color: 'var(--oc-text-muted)', fontWeight: 500 }}
            >
              <span className="flex items-center gap-2">
                <History className="w-3.5 h-3.5 shrink-0" />
                <span>History</span>
              </span>
            </button>
          )}
        </nav>

        {/* Footer: [🔍] Search Orb + Cloud-Orbit & Sweeping Light-Rim Agent Pill */}
        <div
          className="px-3 py-2.5 flex items-center gap-2 shrink-0"
          style={{ borderTop: '1px solid var(--oc-border)' }}
        >
          <button
            type="button"
            data-testid="sidebar-search-btn"
            aria-label="Command Palette"
            title="Command Palette (⌘K)"
            onClick={onOpenCommandPalette}
            className="oc-icon-orb !w-[34px] !h-[34px]"
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <div className="oc-agent-rim-wrap" data-creating={isCreating ? 'true' : 'false'}>
            <button
              type="button"
              data-testid="agent-status-pill"
              data-creating={isCreating ? 'true' : 'false'}
              aria-label="Connect Agent"
              title={
                agentActivity.lastError
                  ? `Agent error: ${agentActivity.lastError}`
                  : 'Live MCP Agent Status — click to connect or inspect'
              }
              onClick={onToggleConnectAgent}
              className="oc-agent-pill px-3 inline-flex items-center justify-between gap-1.5 text-[12px] cursor-pointer"
              style={{
                borderColor: agentActivity.lastError
                  ? 'var(--oc-danger)'
                  : rightDrawer === 'connect-agent' && !isCreating
                    ? 'var(--oc-accent)'
                    : undefined,
                color: isCreating ? 'var(--oc-accent)' : 'var(--oc-text)',
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="relative w-[18px] h-[18px] inline-flex items-center justify-center shrink-0">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    fill="none"
                    aria-hidden="true"
                    className="oc-agent-orbit absolute inset-0"
                  >
                    <circle
                      cx="9"
                      cy="9"
                      r="7.5"
                      stroke={isCreating ? 'var(--oc-sky-blue)' : 'var(--oc-border-strong)'}
                      strokeWidth="1.4"
                      strokeDasharray={isCreating ? '16 26' : '3.5 3'}
                      strokeLinecap="round"
                    />
                  </svg>
                  <CloudEmblem size={11} />
                </span>
                <span
                  className={`truncate ${isCreating ? 'font-bold oc-agent-creating-label' : 'font-medium'}`}
                >
                  {isCreating ? 'Creating…' : isReady ? 'Ready' : 'Connect Agent'}
                </span>
              </span>
              <span
                className="oc-font-mono text-[9.5px] font-semibold tracking-[0.04em] shrink-0"
                style={{ color: isCreating ? 'var(--oc-accent)' : 'var(--oc-text-subtle)' }}
              >
                {isCreating ? 'LIVE' : 'MCP'}
              </span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
