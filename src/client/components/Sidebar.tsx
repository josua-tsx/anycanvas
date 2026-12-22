import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Folder,
  FolderOpen,
  GitBranch,
  History,
  Layers,
  LifeBuoy,
  Loader2,
  Lock,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  PanelLeftClose,
  Search,
  Smartphone,
  Sparkles,
  StickyNote,
  Tablet,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { normalizeAgentClientName } from '../../shared/agent-name.js';
import type {
  AgentActivitySnapshot,
  Artboard,
  Board,
  BoardNote,
  GuestMode,
  ViewportPreset,
} from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { SidebarPagesControl } from '../hooks/useBoardPages.js';
import type { useWorkspaceHome } from '../hooks/useWorkspaceHome.js';
import type { CanvasSection } from '../lib/board-meta.js';
import type { ActiveFloatingMenu, RightDrawerKind } from '../lib/canvas-menus.js';
import { isArtboardInSection } from '../lib/section-geometry.js';
import { filterSidebarItems } from '../lib/sidebar-filter.js';
import type { ResolvedUiTheme } from '../lib/ui-prefs.js';
import { BoardSwitcherMenu } from './BoardSwitcherMenu.js';
import { CloudEmblem } from './CloudEmblem.js';
import { GuestStatusMenu } from './GuestStatusMenu.js';
import { SidebarAddMenu } from './SidebarAddMenu.js';
import { SidebarPagesSection } from './SidebarPagesSection.js';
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
  onOpenPreferences?: (tab?: 'appearance' | 'account') => void;
  onOpenAgentTokens?: () => void;
  onOpenHelpFeedback?: () => void;
  onOpenCommandPalette: () => void;
  onToggleConnectAgent: () => void;
  onDeleteSection?: (section: CanvasSection) => void;
  onOpenSectionHandoff?: (section: CanvasSection) => void;
  workspaceHome?: Pick<
    ReturnType<typeof useWorkspaceHome>,
    'openHome' | 'openCreateTeam' | 'openTeamSettings'
  >;
  maxTeamsPerOwner?: number;
  auth?: AuthState;
  guestMode?: GuestMode;
  activeFloatingMenu?: ActiveFloatingMenu;
  onSetActiveFloatingMenu?: (menu: ActiveFloatingMenu) => void;
  onCreatePresetArtboard?: (preset: ViewportPreset) => void;
  onTriggerUploadImage?: () => void;
  onAddNoteAtCenter?: () => void;
  onAddSectionAtCenter?: () => void;
  onDrawSection?: () => void;
  pagesControl?: SidebarPagesControl;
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
  onOpenPreferences,
  onOpenAgentTokens,
  onOpenHelpFeedback,
  onToggleConnectAgent,
  onDeleteSection,
  onOpenSectionHandoff,
  workspaceHome,
  maxTeamsPerOwner = 5,
  auth,
  guestMode: guestModeProp,
  activeFloatingMenu,
  onSetActiveFloatingMenu,
  onCreatePresetArtboard,
  onTriggerUploadImage,
  onAddNoteAtCenter,
  onAddSectionAtCenter,
  onDrawSection,
  pagesControl,
}: SidebarProps) {
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [filterQuery, setFilterQuery] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const committingRef = useRef(false);
  const artboardsRef = useRef(artboards);
  artboardsRef.current = artboards;

  useEffect(() => {
    void activeBoard?.id;
    setFilterQuery('');
  }, [activeBoard?.id]);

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

  const [screenMenu, setScreenMenu] = useState<{
    artboardId: string;
    x: number;
    y: number;
    showMoveSubmenu: boolean;
  } | null>(null);
  const screenMenuRef = useRef<HTMLDivElement | null>(null);

  const [sectionMenu, setSectionMenu] = useState<{
    sectionId: string;
    x: number;
    y: number;
  } | null>(null);
  const sectionMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sectionMenu) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (sectionMenuRef.current && !sectionMenuRef.current.contains(e.target as Node)) {
        setSectionMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSectionMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sectionMenu]);

  useEffect(() => {
    if (!screenMenu) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (screenMenuRef.current && !screenMenuRef.current.contains(e.target as Node)) {
        setScreenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setScreenMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [screenMenu]);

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
  const showFilter = artboards.length >= 8;
  const activeFilterQuery = showFilter ? filterQuery : '';
  const filtered = useMemo(
    () => filterSidebarItems(sectionGroups, ungrouped, notes, activeFilterQuery),
    [sectionGroups, ungrouped, notes, activeFilterQuery],
  );

  const initialCollapsedRef = useRef(collapsed);
  const hasToggledRef = useRef(false);
  if (collapsed !== initialCollapsedRef.current) {
    hasToggledRef.current = true;
  }
  const hasToggled = hasToggledRef.current;

  const presence = useAnimatedPresence(!collapsed, 270);
  if (!presence.mounted) {
    return null;
  }
  const displayedGroups = filtered.sectionGroups;
  const displayedUngrouped = filtered.ungrouped;
  const displayedNotes = filtered.notes;
  const forceExpandSectionIds = filtered.forceExpandSectionIds;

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
      <div key={artboard.id} className="group flex items-center">
        {isEditing ? (
          <div
            className="w-full h-8 px-2 rounded-[10px] flex items-center"
            style={{ background: 'var(--oc-soft)' }}
          >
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
          <div
            onContextMenu={(e) => {
              if (auth?.role === 'viewer') return;
              e.preventDefault();
              e.stopPropagation();
              const x = Math.min(window.innerWidth - 200, e.clientX + 4);
              const y = Math.min(window.innerHeight - 140, Math.max(12, e.clientY));
              setScreenMenu({ artboardId: artboard.id, x, y, showMoveSubmenu: false });
            }}
            className="oc-tree-row w-full min-h-[30px] px-2 py-1 rounded-[7px] flex items-center justify-between gap-1.5"
            data-active={isSelected ? 'true' : 'false'}
          >
            <button
              type="button"
              data-testid={`outline-artboard-${artboard.id}`}
              onClick={() => onFocusArtboard(artboard)}
              className="flex-1 min-w-0 flex items-center gap-2 text-left text-[12.5px] cursor-pointer"
              style={{
                color: isSelected || isWorking ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                fontWeight: isSelected || isWorking ? 600 : 500,
              }}
            >
              {artboard.width >= 1024 ? (
                <Monitor className="w-3.5 h-3.5 shrink-0 opacity-75" />
              ) : artboard.width >= 600 ? (
                <Tablet className="w-3.5 h-3.5 shrink-0 opacity-75" />
              ) : (
                <Smartphone className="w-3.5 h-3.5 shrink-0 opacity-75" />
              )}
              <span className="truncate">{artboard.title}</span>
            </button>
            <span className="flex items-center gap-1 shrink-0">
              {auth?.role !== 'viewer' && (
                <button
                  type="button"
                  data-testid={`sidebar-screen-menu-btn-${artboard.id}`}
                  aria-label={`Screen actions for ${artboard.title}`}
                  aria-expanded={screenMenu?.artboardId === artboard.id}
                  title="Screen actions"
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = Math.min(window.innerWidth - 200, rect.right + 8);
                    const y = Math.min(window.innerHeight - 140, Math.max(12, rect.top));
                    setScreenMenu((curr) =>
                      curr?.artboardId === artboard.id
                        ? null
                        : { artboardId: artboard.id, x, y, showMoveSubmenu: false },
                    );
                  }}
                  className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer transition-opacity hover:bg-[var(--oc-active)] ${
                    screenMenu?.artboardId === artboard.id
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                  }`}
                  style={{
                    color: 'var(--oc-text-muted)',
                    background:
                      screenMenu?.artboardId === artboard.id ? 'var(--oc-surface-2)' : undefined,
                  }}
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
              )}
              {isWorking ? (
                <span
                  data-testid={`outline-working-${artboard.id}`}
                  className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full"
                  style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
                >
                  Live
                </span>
              ) : (
                <>
                  {isStart && (
                    <span
                      className="text-[10px] font-semibold"
                      style={{ color: 'var(--oc-accent)' }}
                    >
                      Start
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

  const isCreating =
    agentActivity.status === 'creating' &&
    !(agentActivity.lastError && agentActivity.activeCount === 0);
  const isReady = agentActivity.status === 'ready';
  const normalizedAgentName = normalizeAgentClientName(agentActivity.agentName);
  const guestMode = guestModeProp ?? auth?.guestMode ?? 'standard';
  const isCloudWorkspace =
    Boolean(auth?.required) && Boolean(auth?.user) && auth?.workspace?.kind !== 'guest';
  const showWorkspaceHomeBtn =
    Boolean(workspaceHome) && (auth?.workspace?.kind !== 'guest' || guestMode === 'open');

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
            label: 'Design system',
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
          data-state={presence.state}
          className="oc-backdrop fixed inset-0 z-30"
          style={{ backgroundColor: 'color-mix(in srgb, var(--oc-bg) 52%, transparent)' }}
          onClick={onToggleSidebar}
        />
      )}
      <aside
        data-testid="boards-sidebar"
        data-state={presence.state}
        data-morph={hasToggled ? 'true' : 'false'}
        role={isDrawerOverlay ? 'dialog' : undefined}
        aria-label={isDrawerOverlay ? 'Workspace navigation' : undefined}
        className={`oc-sidebar-v5 oc-sidebar-morph max-w-[calc(100vw-2rem)] shrink-0 ${isDrawerOverlay ? 'fixed z-40' : 'absolute z-20'} top-4 left-4 rounded-[22px] overflow-hidden select-none`}
        style={{ color: 'var(--oc-text)' }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="oc-sidebar-morph-inner flex flex-col px-[13px] pt-4 pb-[13px]">
          {/* Row 1: Brand Crest + Single Collapse Orb */}
          <div
            data-testid="sidebar-cloud-crest"
            className="relative z-10 flex items-center justify-between gap-2.5 px-0.5 pr-[3px] shrink-0"
          >
            {showWorkspaceHomeBtn ? (
              <button
                type="button"
                data-testid="open-workspace-home-btn"
                aria-label="All boards"
                title="Back to workspace boards"
                onClick={(e) => workspaceHome!.openHome(e.currentTarget)}
                className="flex items-center gap-2.5 min-w-0 text-left rounded-xl px-1 py-0.5 -mx-1 cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
              >
                <CloudEmblem variant="tile" size={34} />
                <div className="min-w-0 flex flex-col">
                  <span className="text-[14px] font-bold leading-tight tracking-[-0.3px] truncate">
                    AnyCanvas
                  </span>
                  <span
                    className="text-[11px] font-medium leading-tight mt-[1px] truncate"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Studio
                  </span>
                </div>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                <CloudEmblem variant="tile" size={34} />
                <div className="min-w-0 flex flex-col">
                  <span className="text-[14px] font-bold leading-tight tracking-[-0.3px] truncate">
                    AnyCanvas
                  </span>
                  <span
                    className="text-[11px] font-medium leading-tight mt-[1px] truncate"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Studio
                  </span>
                </div>
              </div>
            )}
            <button
              type="button"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              onClick={onToggleSidebar}
              className="w-[30px] h-[30px] rounded-full inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)] shrink-0"
              style={{ background: 'var(--oc-line)', color: 'var(--oc-text-muted)' }}
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          {/* Row 2: Workspace Back / Switcher Link (or Guest Status Indicator) */}
          <div
            className={`relative z-20 mt-[20px] mb-2 flex items-center justify-between gap-1 shrink-0 ${
              auth?.workspace?.kind === 'guest' ? 'px-0' : 'px-[7px]'
            }`}
          >
            {auth?.workspace?.kind === 'guest' && auth.workspace ? (
              <GuestStatusMenu
                workspace={auth.workspace}
                usage={auth.usage}
                guestMode={guestMode}
                onOpenPreferences={onOpenPreferences}
                onOpenAgentTokens={onOpenAgentTokens}
                onOpenHelpFeedback={onOpenHelpFeedback}
                open={onSetActiveFloatingMenu ? activeFloatingMenu === 'sidebar-guest' : undefined}
                onOpenChange={
                  onSetActiveFloatingMenu
                    ? (open) => onSetActiveFloatingMenu(open ? 'sidebar-guest' : 'none')
                    : undefined
                }
                floatingMenuId="sidebar-guest"
              />
            ) : isCloudWorkspace && auth ? (
              <WorkspaceSwitcher
                auth={auth}
                variant="v5-link"
                maxTeamsPerOwner={maxTeamsPerOwner}
                onOpenCreateTeam={workspaceHome?.openCreateTeam}
                onOpenMembers={workspaceHome?.openTeamSettings}
                open={
                  onSetActiveFloatingMenu ? activeFloatingMenu === 'sidebar-workspace' : undefined
                }
                onOpenChange={
                  onSetActiveFloatingMenu
                    ? (open) => onSetActiveFloatingMenu(open ? 'sidebar-workspace' : 'none')
                    : undefined
                }
                floatingMenuId="sidebar-workspace"
              />
            ) : (
              <span
                className="inline-flex items-center gap-1.5 text-[12px] font-medium px-1"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Personal
              </span>
            )}
          </div>

          {/* Row 3: Board Title + Switcher */}
          <div className="relative z-10 shrink-0">
            <BoardSwitcherMenu
              boards={boards}
              activeBoard={activeBoard}
              onSelectBoard={onSelectBoard}
              onCreateBoard={onCreateBoard}
              onRenameBoard={onRenameBoard}
              onDeleteBoard={onDeleteBoard}
              screenCount={pagesControl?.totalBoardScreenCount ?? artboards.length}
              v5Title
              readOnly={auth?.role === 'viewer'}
              open={onSetActiveFloatingMenu ? activeFloatingMenu === 'sidebar-board' : undefined}
              onOpenChange={
                onSetActiveFloatingMenu
                  ? (open) => onSetActiveFloatingMenu(open ? 'sidebar-board' : 'none')
                  : undefined
              }
              floatingMenuId="sidebar-board"
            />
          </div>

          {pagesControl && pagesControl.pages.length > 0 && (
            <SidebarPagesSection
              control={pagesControl}
              selectedArtboardIds={selectedArtboardIds}
              disabled={!activeBoard}
              readOnly={auth?.role === 'viewer'}
            />
          )}

          {/* Row 4: Screens List */}
          <div className="oc-thin-scroll oc-cloud-fade-list relative z-10 flex-1 min-h-0 overflow-y-auto mt-3.5 pb-4 flex flex-col gap-3">
            <div className="flex items-center justify-between px-[7px]">
              <span className="text-[12px] font-semibold" style={{ color: 'var(--oc-text-muted)' }}>
                {artboards.length > 0 ? `Screens (${artboards.length})` : 'Screens'}
              </span>
              {auth?.role !== 'viewer' && (
                <SidebarAddMenu
                  disabled={!activeBoard}
                  open={onSetActiveFloatingMenu ? activeFloatingMenu === 'sidebar-add' : undefined}
                  onOpenChange={
                    onSetActiveFloatingMenu
                      ? (open) => onSetActiveFloatingMenu(open ? 'sidebar-add' : 'none')
                      : undefined
                  }
                  floatingMenuId="sidebar-add"
                  onCreatePresetArtboard={(preset) => {
                    if (onCreatePresetArtboard) {
                      onCreatePresetArtboard(preset);
                    } else {
                      document
                        .querySelector<HTMLButtonElement>(`[data-testid="radial-add-${preset}"]`)
                        ?.click();
                    }
                  }}
                  onTriggerUploadImage={() => onTriggerUploadImage?.()}
                  onAddNoteAtCenter={onAddNoteAtCenter}
                  onAddSectionAtCenter={onAddSectionAtCenter}
                  onDrawSection={onDrawSection}
                />
              )}
            </div>

            {showFilter && (
              <div className="relative px-[7px]">
                <Search
                  className="w-3.5 h-3.5 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--oc-text-subtle)' }}
                />
                <input
                  type="text"
                  data-testid="sidebar-screen-filter"
                  aria-label="Filter screens"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filter screens…"
                  className="w-full h-8 pl-8 pr-7 rounded-[10px] text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                />
                {filterQuery && (
                  <button
                    type="button"
                    data-testid="sidebar-screen-filter-clear"
                    aria-label="Clear screen filter"
                    onClick={() => setFilterQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)]"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {artboards.length === 0 && notes.length === 0 ? (
              <p className="px-[7px] text-[12px]" style={{ color: 'var(--oc-text-subtle)' }}>
                No screens yet
              </p>
            ) : filtered.totalMatches === 0 ? (
              <p
                data-testid="sidebar-no-matching-screens"
                className="px-[7px] text-[12px]"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                No matching screens
              </p>
            ) : (
              <div className="flex flex-col gap-0.5">
                {displayedGroups.map(({ section, items }) => {
                  const isClosed =
                    !forceExpandSectionIds.has(section.id) &&
                    collapsedSections[section.id] === true;
                  const hasActiveChild = items.some((a) => selectedArtboardIds.includes(a.id));
                  return (
                    <div key={section.id} className="flex flex-col gap-0.5">
                      <div
                        onContextMenu={(e) => {
                          if (
                            !onOpenSectionHandoff &&
                            !(onDeleteSection && auth?.role !== 'viewer')
                          )
                            return;
                          e.preventDefault();
                          e.stopPropagation();
                          const x = Math.min(window.innerWidth - 196, e.clientX + 4);
                          const y = Math.min(window.innerHeight - 120, Math.max(12, e.clientY));
                          setSectionMenu({ sectionId: section.id, x, y });
                        }}
                        className="group h-7 flex items-center justify-between gap-1 px-1.5 rounded-[7px] transition-colors hover:bg-[var(--oc-active)]"
                        style={{
                          background:
                            sectionMenu?.sectionId === section.id ? 'var(--oc-active)' : undefined,
                        }}
                        data-active={hasActiveChild ? 'true' : 'false'}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedSections((prev) => ({ ...prev, [section.id]: !isClosed }))
                          }
                          className="flex-1 min-w-0 flex items-center gap-1.5 text-[12.5px] font-medium cursor-pointer"
                          style={{ color: hasActiveChild ? 'var(--oc-accent)' : 'var(--oc-text)' }}
                        >
                          {isClosed ? (
                            <ChevronRight
                              className="w-3 h-3 shrink-0 opacity-70"
                              style={{
                                color: hasActiveChild
                                  ? 'var(--oc-accent)'
                                  : 'var(--oc-text-subtle)',
                              }}
                            />
                          ) : (
                            <ChevronDown
                              className="w-3 h-3 shrink-0 opacity-70"
                              style={{
                                color: hasActiveChild
                                  ? 'var(--oc-accent)'
                                  : 'var(--oc-text-subtle)',
                              }}
                            />
                          )}
                          {isClosed ? (
                            <Folder
                              className="w-3.5 h-3.5 shrink-0"
                              style={{
                                color: hasActiveChild
                                  ? 'var(--oc-accent)'
                                  : 'var(--oc-text-subtle)',
                              }}
                            />
                          ) : (
                            <FolderOpen
                              className="w-3.5 h-3.5 shrink-0"
                              style={{ color: 'var(--oc-accent)' }}
                            />
                          )}
                          <span className="truncate">{section.title}</span>
                        </button>
                        <span className="relative flex items-center justify-end shrink-0 min-w-[22px] h-5">
                          <span
                            className={`oc-font-mono tabular-nums text-[11px] text-right transition-opacity ${
                              onOpenSectionHandoff || (onDeleteSection && auth?.role !== 'viewer')
                                ? sectionMenu?.sectionId === section.id
                                  ? 'opacity-0'
                                  : 'group-hover:opacity-0'
                                : ''
                            }`}
                            style={{
                              color: hasActiveChild ? 'var(--oc-accent)' : 'var(--oc-text-subtle)',
                            }}
                          >
                            {items.length}
                          </span>
                          {(onOpenSectionHandoff ||
                            (onDeleteSection && auth?.role !== 'viewer')) && (
                            <button
                              type="button"
                              data-testid={`sidebar-section-menu-btn-${section.id}`}
                              aria-label={`Section actions for ${section.title}`}
                              aria-expanded={sectionMenu?.sectionId === section.id}
                              title="Section actions"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                const x = Math.min(window.innerWidth - 196, rect.right + 8);
                                const y = Math.min(
                                  window.innerHeight - 120,
                                  Math.max(12, rect.top),
                                );
                                setSectionMenu((curr) =>
                                  curr?.sectionId === section.id
                                    ? null
                                    : { sectionId: section.id, x, y },
                                );
                              }}
                              className={`absolute right-0 w-5 h-5 rounded inline-flex items-center justify-center cursor-pointer transition-opacity hover:bg-[var(--oc-active)] ${
                                sectionMenu?.sectionId === section.id
                                  ? 'opacity-100'
                                  : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                              }`}
                              style={{
                                color: 'var(--oc-text-muted)',
                                background:
                                  sectionMenu?.sectionId === section.id
                                    ? 'var(--oc-surface-2)'
                                    : undefined,
                              }}
                            >
                              <MoreHorizontal className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </span>
                      </div>
                      {!isClosed && items.length > 0 && (
                        <div className="flex flex-col gap-0.5 pl-4">
                          {items.map((item) => renderArtboardRow(item))}
                        </div>
                      )}
                    </div>
                  );
                })}

                {displayedUngrouped.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    {displayedGroups.length > 0 && (
                      <div
                        className="px-1.5 py-0.5 flex items-center justify-between text-[11px] font-semibold"
                        style={{ color: 'var(--oc-text-subtle)' }}
                      >
                        <span>Explorations</span>
                        <span className="oc-font-mono tabular-nums text-[10.5px]">
                          {displayedUngrouped.length}
                        </span>
                      </div>
                    )}
                    <div className="flex flex-col gap-0.5">
                      {displayedUngrouped.map((item) => renderArtboardRow(item))}
                    </div>
                  </div>
                )}

                {displayedNotes.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <div
                      className="px-1.5 py-0.5 flex items-center justify-between text-[11px] font-semibold"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      <span>Canvas Notes</span>
                      <span className="oc-font-mono tabular-nums text-[10.5px]">
                        {displayedNotes.length}
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {displayedNotes.map((note) => {
                        const active = selectedNoteId === note.id;
                        const label =
                          note.title.trim() || note.body.trim().split('\n')[0] || 'Untitled note';
                        return (
                          <button
                            key={note.id}
                            type="button"
                            data-testid={`sidebar-note-row-${note.id}`}
                            onClick={() => onFocusNote?.(note)}
                            className="oc-tree-row w-full min-h-[34px] px-2 py-1.5 rounded-[10px] flex items-center gap-2 text-left text-[13px] cursor-pointer"
                            data-active={active ? 'true' : 'false'}
                            style={{
                              color: active ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                              fontWeight: active ? 650 : 500,
                            }}
                          >
                            <StickyNote className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Row 5: Resources */}
          <nav className="relative z-10 mt-auto mb-3.5 flex flex-col gap-0.5 shrink-0">
            {inspectorItems.map((item) => {
              const Icon = item.icon;
              const active = item.active;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={item.testId}
                  onClick={item.onClick}
                  className="oc-tree-row w-full px-[9px] py-[9px] rounded-[10px] flex items-center justify-between gap-2 text-[13px] font-medium cursor-pointer"
                  data-active={active ? 'true' : 'false'}
                  style={{
                    color: active ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-[17px] h-[17px] shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count > 0 && (
                    <span
                      className="oc-font-mono tabular-nums text-[11px]"
                      style={{ color: active ? 'var(--oc-accent)' : 'var(--oc-text-subtle)' }}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
            {onOpenHistory && (
              <button
                type="button"
                data-testid="sidebar-history-btn"
                onClick={() => onOpenHistory()}
                className="w-full px-[9px] py-[9px] rounded-[10px] flex items-center gap-3 text-[13px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                <History className="w-[17px] h-[17px] shrink-0" />
                <span>History</span>
              </button>
            )}
            {onOpenHelpFeedback && (
              <button
                type="button"
                data-testid="sidebar-help-feedback-btn"
                onClick={() => onOpenHelpFeedback()}
                className="w-full px-[9px] py-[9px] rounded-[10px] flex items-center gap-3 text-[13px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                <LifeBuoy className="w-[17px] h-[17px] shrink-0" />
                <span>Help &amp; Feedback</span>
              </button>
            )}
          </nav>

          {/* Row 6: Full-width Agent Pill */}
          <div
            className="oc-agent-rim-wrap relative z-10 shrink-0"
            data-creating={isCreating ? 'true' : 'false'}
          >
            <button
              type="button"
              data-testid="agent-status-pill"
              data-creating={isCreating ? 'true' : 'false'}
              aria-label="Connect Agent"
              title={
                agentActivity.lastError
                  ? `Agent error: ${agentActivity.lastError}`
                  : 'Live MCP Agent Status (click to connect or inspect)'
              }
              onClick={onToggleConnectAgent}
              className="oc-agent-pill px-4 inline-flex items-center justify-center gap-2 text-[13px] font-semibold cursor-pointer transition-colors"
              style={{
                color:
                  agentActivity.lastError && !isCreating ? 'var(--oc-danger)' : 'var(--oc-accent)',
              }}
            >
              {isCreating ? (
                <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {isCreating
                  ? 'Creating screen…'
                  : agentActivity.lastError
                    ? 'Agent error'
                    : isReady
                      ? normalizedAgentName
                        ? `${normalizedAgentName} connected`
                        : 'Agent connected'
                      : 'Connect Agent'}
              </span>
              {isCreating && <span className="oc-agent-creating-bar" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </aside>

      {sectionMenu &&
        typeof document !== 'undefined' &&
        (() => {
          const targetSec = sections.find((s) => s.id === sectionMenu.sectionId);
          if (!targetSec) return null;
          return createPortal(
            <div
              ref={sectionMenuRef}
              role="menu"
              data-testid={`sidebar-section-menu-${targetSec.id}`}
              className="fixed z-[65] w-[184px] rounded-[11px] border p-1 flex flex-col gap-0.5 shadow-xl"
              style={{
                left: `${sectionMenu.x}px`,
                top: `${sectionMenu.y}px`,
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text)',
              }}
            >
              {onOpenSectionHandoff && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-handoff-section-${targetSec.id}`}
                  onClick={() => {
                    setSectionMenu(null);
                    onOpenSectionHandoff(targetSec);
                  }}
                  className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                >
                  <ClipboardCopy
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--oc-accent)' }}
                  />
                  <span>Handoff section</span>
                </button>
              )}
              {onDeleteSection && auth?.role !== 'viewer' && (
                <>
                  {onOpenSectionHandoff && (
                    <div className="my-1 mx-1.5 h-px" style={{ background: 'var(--oc-border)' }} />
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-delete-section-${targetSec.id}`}
                    onClick={() => {
                      setSectionMenu(null);
                      onDeleteSection(targetSec);
                    }}
                    className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                    style={{ color: 'var(--oc-danger)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Ungroup section</span>
                  </button>
                </>
              )}
            </div>,
            document.body,
          );
        })()}

      {screenMenu &&
        typeof document !== 'undefined' &&
        (() => {
          const targetArt = artboards.find((a) => a.id === screenMenu.artboardId);
          if (!targetArt) return null;
          const allPages = pagesControl?.pages ?? [];
          const canMoveToPage = allPages.length > 1 && pagesControl != null;
          const submenuLeft =
            screenMenu.x + 192 + 168 > window.innerWidth ? screenMenu.x - 168 : screenMenu.x + 192;
          return createPortal(
            <div ref={screenMenuRef}>
              <div
                role="menu"
                data-testid={`sidebar-screen-menu-${targetArt.id}`}
                className="fixed z-[65] w-[188px] rounded-[11px] border p-1 flex flex-col gap-0.5 shadow-xl"
                style={{
                  left: `${screenMenu.x}px`,
                  top: `${screenMenu.y}px`,
                  background: 'var(--oc-surface)',
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text)',
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`sidebar-screen-menu-rename-${targetArt.id}`}
                  onClick={() => {
                    setScreenMenu(null);
                    onStartRenameArtboard(targetArt.id);
                  }}
                  onMouseEnter={() =>
                    setScreenMenu((curr) => (curr ? { ...curr, showMoveSubmenu: false } : null))
                  }
                  className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                >
                  <span>Rename screen</span>
                </button>

                {canMoveToPage && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`sidebar-screen-menu-move-${targetArt.id}`}
                    aria-expanded={screenMenu.showMoveSubmenu}
                    onMouseEnter={() =>
                      setScreenMenu((curr) => (curr ? { ...curr, showMoveSubmenu: true } : null))
                    }
                    onClick={() =>
                      setScreenMenu((curr) => (curr ? { ...curr, showMoveSubmenu: true } : null))
                    }
                    className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center justify-between cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                    style={{
                      background: screenMenu.showMoveSubmenu ? 'var(--oc-accent-soft)' : undefined,
                      color: screenMenu.showMoveSubmenu ? 'var(--oc-accent)' : 'var(--oc-text)',
                    }}
                  >
                    <span>Move to page</span>
                    <ChevronRight className="w-3.5 h-3.5 opacity-75" />
                  </button>
                )}
              </div>

              {canMoveToPage && screenMenu.showMoveSubmenu && (
                <div
                  role="menu"
                  data-testid={`sidebar-screen-move-submenu-${targetArt.id}`}
                  className="fixed z-[66] w-[164px] rounded-[11px] border p-1 flex flex-col gap-0.5 shadow-xl"
                  style={{
                    left: `${submenuLeft}px`,
                    top: `${screenMenu.y + 28}px`,
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border-strong)',
                    color: 'var(--oc-text)',
                  }}
                >
                  {allPages.map((p) => {
                    const isCurrent = p.id === (targetArt.pageId ?? pagesControl.activePageId);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="menuitem"
                        data-testid={`sidebar-screen-move-option-${targetArt.id}-${p.id}`}
                        disabled={isCurrent}
                        onClick={() => {
                          setScreenMenu(null);
                          if (!isCurrent) {
                            void pagesControl.onMoveArtboardsToPage([targetArt.id], p.id);
                          }
                        }}
                        className="w-full h-7 px-2.5 rounded-[7px] text-left text-[12px] flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)] disabled:opacity-60 disabled:cursor-default"
                      >
                        <span className="truncate">{p.name}</span>
                        {isCurrent && (
                          <Check
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--oc-accent)' }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>,
            document.body,
          );
        })()}
    </>
  );
}
