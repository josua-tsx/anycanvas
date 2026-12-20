import {
  ArrowDownUp,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Board } from '../../../shared/types.js';
import { useAnimatedPresence, useRetainedValue } from '../../hooks/useAnimatedPresence.js';
import * as api from '../../lib/api.js';
import { BOARD_CARD_TINT_PALETTE } from '../../lib/board-token-preview.js';
import { getMistPaletteForTheme, mountCloudMist } from '../../lib/cloud-mist.js';
import {
  filterAndSortBoards,
  formatRelativeBoardTime,
  type GalleryFilter,
  type GallerySort,
  type GalleryViewMode,
} from '../../lib/workspace-gallery.js';
import { ConfirmDialog } from '../ConfirmDialog.js';
import { BoardPreviewThumbnail } from './BoardPreviewThumbnail.js';
import { EmptyWorkspaceGallerySvg } from './EmptyWorkspaceGallerySvg.js';
import { NewBoardIllustrationSvg } from './NewBoardIllustrationSvg.js';

export interface WorkspaceBoardsViewProps {
  workspaceName: string;
  isTeam: boolean;
  isViewer: boolean;
  canInviteTeammates: boolean;
  boards: Board[];
  boardsLoaded?: boolean;
  activeBoardId: string | null;
  filter: GalleryFilter;
  onChangeFilter: (filter: GalleryFilter) => void;
  sort: GallerySort;
  onChangeSort: (sort: GallerySort) => void;
  viewMode: GalleryViewMode;
  onChangeViewMode: (mode: GalleryViewMode) => void;
  searchQuery: string;
  onChangeSearchQuery: (query: string) => void;
  starredIds: ReadonlySet<string>;
  onToggleStar: (boardId: string) => void;
  onOpenBoard: (boardId: string, sourceRect?: DOMRect | null) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onOpenInviteModal: () => void;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  canWarmThumbnails?: boolean;
  onBoardThumbnailsReady?: (readyByBoardId: Record<string, string>) => void;
}

const SORT_LABELS: Record<GallerySort, string> = {
  'last-edited': 'Last edited',
  name: 'Name',
  'most-screens': 'Most screens',
};

function BoardOverflowMenu({
  board,
  menuOpen,
  positionClass,
  onToggle,
  onRename,
  onDelete,
}: {
  board: Board;
  menuOpen: boolean;
  positionClass: string;
  onToggle: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const menuPresence = useAnimatedPresence(menuOpen, 140);

  return (
    <div className="relative">
      <button
        type="button"
        data-testid={`gallery-board-more-${board.id}`}
        aria-label={`Options for ${board.name}`}
        aria-expanded={menuOpen}
        onClick={onToggle}
        className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
        style={{ color: 'var(--oc-text-muted)' }}
      >
        <MoreHorizontal className="w-3.5 h-3.5" />
      </button>
      {menuPresence.mounted && (
        <div
          data-testid={`gallery-board-menu-${board.id}`}
          data-state={menuPresence.state}
          className={`oc-ws-more-morph oc-menu-frosted oc-menu-cascade absolute right-0 ${positionClass} w-40 rounded-xl p-1 z-30 shadow-lg border`}
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border-strong)',
          }}
        >
          <button
            type="button"
            data-testid={`gallery-rename-btn-${board.id}`}
            onClick={onRename}
            className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Rename</span>
          </button>
          <button
            type="button"
            data-testid={`gallery-delete-btn-${board.id}`}
            onClick={onDelete}
            className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
            style={{ color: 'var(--oc-danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete board…</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function WorkspaceBoardsView({
  workspaceName,
  isTeam,
  isViewer,
  canInviteTeammates,
  boards,
  boardsLoaded = true,
  activeBoardId,
  filter,
  onChangeFilter,
  sort,
  onChangeSort,
  viewMode,
  onChangeViewMode,
  searchQuery,
  onChangeSearchQuery,
  starredIds,
  onToggleStar,
  onOpenBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  onOpenInviteModal,
  assetBaseUrl,
  cloudCsp,
  canWarmThumbnails = false,
  onBoardThumbnailsReady,
}: WorkspaceBoardsViewProps) {
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [openBoardMenuId, setOpenBoardMenuId] = useState<string | null>(null);
  const [hoveredBoardId, setHoveredBoardId] = useState<string | null>(null);
  const [poppedStarId, setPoppedStarId] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [renameTarget, setRenameTarget] = useState<Board | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Board | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const galleryMistRef = useRef<HTMLCanvasElement | null>(null);
  const [serverThumbUnavailable, setServerThumbUnavailable] = useState(false);
  const [warmBatchTick, setWarmBatchTick] = useState(0);
  const inFlightBoardWarmRef = useRef<Set<string>>(new Set());
  const lastWarmedSigRef = useRef<Map<string, string>>(new Map());

  const createPresence = useAnimatedPresence(createDialogOpen, 165);
  const renamePresence = useAnimatedPresence(Boolean(renameTarget), 165);
  const retainedRename = useRetainedValue(renameTarget);
  const deletePresence = useAnimatedPresence(Boolean(deleteTarget), 165);
  const retainedDelete = useRetainedValue(deleteTarget);
  const sortMenuPresence = useAnimatedPresence(sortMenuOpen, 140);

  // Subtle uncropped bottom-right procedural FBM cloud mist in gallery backdrop
  useEffect(() => {
    const canvas = galleryMistRef.current;
    if (!canvas) {
      return;
    }
    const readActive = () => {
      const root = document.documentElement;
      if (
        root.getAttribute('data-reduce-motion') === 'true' ||
        root.getAttribute('data-cloud-motion') === 'false'
      ) {
        return false;
      }
      return !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
    };
    const readPalette = () =>
      getMistPaletteForTheme(
        document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
      );
    const ctrl = mountCloudMist(canvas, 0, {
      getActive: readActive,
      getPalette: readPalette,
      enableCursorParting: false,
    });
    const observer = new MutationObserver(() => ctrl.refresh());
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-cloud-motion', 'data-reduce-motion'],
    });
    return () => {
      observer.disconnect();
      ctrl.destroy();
    };
  }, []);

  const handleStarClick = (boardId: string) => {
    setPoppedStarId(boardId);
    onToggleStar(boardId);
    window.setTimeout(() => {
      setPoppedStarId((prev) => (prev === boardId ? null : prev));
    }, 340);
  };

  const starredCount = useMemo(
    () => boards.filter((board) => starredIds.has(board.id)).length,
    [boards, starredIds],
  );

  const visibleBoards = useMemo(
    () =>
      filterAndSortBoards(boards, {
        filter,
        query: searchQuery,
        sort,
        starredIds,
      }),
    [boards, filter, searchQuery, sort, starredIds],
  );

  // Batch-warm missing or stale cover thumbnails for visible gallery boards (<= 24 per request)
  useEffect(() => {
    if (!canWarmThumbnails || serverThumbUnavailable || visibleBoards.length === 0) {
      return;
    }
    void warmBatchTick;
    const candidates: Array<{ id: string; sig: string }> = [];
    let hasMore = false;
    for (const board of visibleBoards) {
      const count = board.artboardCount ?? 0;
      if (count <= 0) continue;
      if (board.previewThumbnailUrl && board.previewStale !== true) continue;
      if (inFlightBoardWarmRef.current.has(board.id)) continue;
      const sig = `${board.updatedAt}:${board.previewThumbnailUrl ?? ''}:${String(board.previewStale)}`;
      if (lastWarmedSigRef.current.get(board.id) === sig) continue;
      if (candidates.length >= 24) {
        hasMore = true;
        break;
      }
      candidates.push({ id: board.id, sig });
    }
    if (candidates.length === 0) {
      return;
    }
    const ids = candidates.map((c) => c.id);
    for (const c of candidates) {
      inFlightBoardWarmRef.current.add(c.id);
      lastWarmedSigRef.current.set(c.id, c.sig);
    }
    let cancelled = false;
    void api
      .ensureBoardCoverThumbnails(ids)
      .then((res) => {
        if (cancelled) return;
        if (!res.available) {
          setServerThumbUnavailable(true);
          return;
        }
        if (Object.keys(res.ready).length > 0) {
          onBoardThumbnailsReady?.(res.ready);
        }
        if (hasMore) {
          setWarmBatchTick((prev) => prev + 1);
        }
      })
      .catch(() => {
        for (const c of candidates) {
          lastWarmedSigRef.current.delete(c.id);
        }
      })
      .finally(() => {
        for (const id of ids) {
          inFlightBoardWarmRef.current.delete(id);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    canWarmThumbnails,
    serverThumbUnavailable,
    visibleBoards,
    onBoardThumbnailsReady,
    warmBatchTick,
  ]);

  // Cmd/Ctrl+K focuses gallery search while Workspace Home is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close menus on outside click.
  useEffect(() => {
    if (!sortMenuOpen && !openBoardMenuId) {
      return;
    }
    const onPointerDown = () => {
      setSortMenuOpen(false);
      setOpenBoardMenuId(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [sortMenuOpen, openBoardMenuId]);

  const handleCreateSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = createName.trim() || 'Untitled board';
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setDialogError(null);
    try {
      await onCreateBoard(trimmed);
      setCreateName('');
      setCreateDialogOpen(false);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Could not create board.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenameSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!renameTarget || submitting) {
      return;
    }
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setDialogError('Board name is required.');
      return;
    }
    setSubmitting(true);
    setDialogError(null);
    try {
      await onRenameBoard(renameTarget.id, trimmed);
      setRenameTarget(null);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Could not rename board.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || submitting) {
      return;
    }
    setSubmitting(true);
    setDialogError(null);
    try {
      await onDeleteBoard(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Could not delete board.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="workspace-boards-view"
      className="relative flex-1 min-w-0 flex flex-col h-full"
      style={{ background: 'var(--oc-surface)' }}
    >
      {/* Top Bar — airy & borderless */}
      <header className="relative z-10 px-5 sm:px-9 pt-4 pb-2 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 text-[13px] min-w-0">
          <span className="font-medium truncate" style={{ color: 'var(--oc-text-muted)' }}>
            {workspaceName}
          </span>
          <span style={{ color: 'var(--oc-text-subtle)' }}>/</span>
          <span className="font-semibold">Boards</span>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {boards.length > 0 && (
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                style={{ color: 'var(--oc-text-subtle)' }}
              />
              <input
                ref={searchInputRef}
                type="search"
                data-testid="gallery-search-input"
                aria-label="Search boards"
                value={searchQuery}
                onChange={(e) => onChangeSearchQuery(e.target.value)}
                placeholder="Search boards… (⌘K)"
                className="h-9 w-44 sm:w-60 pl-8.5 pr-3 rounded-xl text-[12.5px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)] transition-colors"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              />
            </div>
          )}

          {canInviteTeammates && boards.length > 0 && (
            <button
              type="button"
              data-testid="gallery-invite-btn"
              onClick={onOpenInviteModal}
              className="oc-tactile h-9 px-3 rounded-xl text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer border"
              style={{
                background: 'var(--oc-bg)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Invite teammates</span>
            </button>
          )}

          {!isViewer && boards.length > 0 && (
            <button
              type="button"
              data-testid="gallery-new-board-btn"
              onClick={() => {
                setCreateName('');
                setDialogError(null);
                setCreateDialogOpen(true);
              }}
              className="oc-sky-cta h-9 px-4 rounded-xl text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New board</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content — Full-width airy C13 gallery */}
      <div className="relative z-10 flex-1 min-h-0 overflow-y-auto oc-thin-scroll px-5 sm:px-9 py-5 pb-16">
        <div className="max-w-[1440px] mx-auto w-full space-y-5">
          <div className="space-y-1">
            <h1 className="text-[26px] font-bold tracking-[-0.028em] leading-tight">
              {isTeam ? 'Workspace boards' : 'Workspace boards'}
            </h1>
            {isTeam && (
              <p
                data-testid="gallery-role-intro"
                className="text-[13px]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                {isViewer
                  ? `Viewer access: Open any board in ${workspaceName} to view designs and leave comments.`
                  : `Shared workspace: Create, edit, and share boards in ${workspaceName}.`}
              </p>
            )}
          </div>

          {/* Underline Filter Tabs & View Controls */}
          {boards.length > 0 && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b"
              style={{ borderColor: 'var(--oc-border)' }}
            >
              <div
                role="tablist"
                aria-label="Board filter"
                className="inline-flex items-center gap-5"
              >
                <button
                  type="button"
                  role="tab"
                  data-testid="gallery-filter-all"
                  aria-selected={filter === 'all'}
                  onClick={() => onChangeFilter('all')}
                  className="relative pb-2.5 text-[13px] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  style={{
                    color: filter === 'all' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    fontWeight: filter === 'all' ? 600 : 500,
                  }}
                >
                  <span>All boards</span>
                  <span
                    data-testid="gallery-filter-all-count"
                    className="px-1.5 py-0.5 rounded-full oc-font-mono text-[11px] tabular-nums"
                    style={{
                      background: filter === 'all' ? 'var(--oc-soft)' : 'var(--oc-surface-2)',
                      color: filter === 'all' ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                    }}
                  >
                    {boards.length}
                  </span>
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-px h-[2px] rounded-full origin-left transition-[transform,opacity] duration-300"
                    style={{
                      background: 'var(--oc-accent)',
                      transform: filter === 'all' ? 'scaleX(1)' : 'scaleX(0)',
                      opacity: filter === 'all' ? 1 : 0,
                      transitionTimingFunction: 'var(--oc-ease-spring)',
                    }}
                  />
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="gallery-filter-starred"
                  aria-selected={filter === 'starred'}
                  onClick={() => onChangeFilter('starred')}
                  className="relative pb-2.5 text-[13px] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  style={{
                    color: filter === 'starred' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    fontWeight: filter === 'starred' ? 600 : 500,
                  }}
                >
                  <span>Starred</span>
                  <span
                    className="px-1.5 py-0.5 rounded-full oc-font-mono text-[11px] tabular-nums"
                    style={{
                      background: filter === 'starred' ? 'var(--oc-soft)' : 'var(--oc-surface-2)',
                      color: filter === 'starred' ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                    }}
                  >
                    {starredCount}
                  </span>
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-px h-[2px] rounded-full origin-left transition-[transform,opacity] duration-300"
                    style={{
                      background: 'var(--oc-accent)',
                      transform: filter === 'starred' ? 'scaleX(1)' : 'scaleX(0)',
                      opacity: filter === 'starred' ? 1 : 0,
                      transitionTimingFunction: 'var(--oc-ease-spring)',
                    }}
                  />
                </button>
              </div>

              <div className="flex items-center gap-2 pb-2">
                <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    data-testid="gallery-sort-btn"
                    aria-expanded={sortMenuOpen}
                    onClick={() => setSortMenuOpen((v) => !v)}
                    className="oc-tactile h-8 px-2.5 rounded-xl text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--oc-orb)]"
                    style={{
                      color: 'var(--oc-text-muted)',
                    }}
                  >
                    <ArrowDownUp className="w-3.5 h-3.5" />
                    <span>{SORT_LABELS[sort]}</span>
                  </button>
                  {sortMenuPresence.mounted && (
                    <div
                      data-testid="gallery-sort-menu"
                      data-state={sortMenuPresence.state}
                      data-origin="top-right"
                      className="oc-glass-panel oc-popover-surface oc-menu-frosted oc-menu-cascade absolute right-0 top-9 w-40 rounded-xl p-1 z-30 shadow-lg border"
                      style={{
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border-strong)',
                      }}
                    >
                      {(['last-edited', 'name', 'most-screens'] as GallerySort[]).map((option) => (
                        <button
                          key={option}
                          type="button"
                          data-testid={`gallery-sort-${option}`}
                          onClick={() => {
                            onChangeSort(option);
                            setSortMenuOpen(false);
                          }}
                          className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center justify-between cursor-pointer hover:bg-[var(--oc-active)]"
                          style={{
                            color: sort === option ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                            fontWeight: sort === option ? 600 : 400,
                          }}
                        >
                          <span>{SORT_LABELS[option]}</span>
                          {sort === option && <span>✓</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Board layout"
                  className="relative inline-flex items-center p-0.5 rounded-xl border"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border)',
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="absolute top-0.5 left-0.5 w-7 h-7 rounded-lg pointer-events-none transition-transform duration-250"
                    style={{
                      background: 'var(--oc-surface)',
                      boxShadow: 'var(--oc-seg-active-shadow)',
                      transform: viewMode === 'list' ? 'translateX(28px)' : 'translateX(0px)',
                      transitionTimingFunction: 'var(--oc-ease-spring)',
                    }}
                  />
                  <button
                    type="button"
                    data-testid="gallery-view-grid"
                    aria-pressed={viewMode === 'grid'}
                    aria-label="Grid view"
                    onClick={() => onChangeViewMode('grid')}
                    className="relative z-10 w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors"
                    style={{
                      color: viewMode === 'grid' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="gallery-view-list"
                    aria-pressed={viewMode === 'list'}
                    aria-label="List view"
                    onClick={() => onChangeViewMode('list')}
                    className="relative z-10 w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors"
                    style={{
                      color: viewMode === 'list' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Empty / Loading States */}
          {!boardsLoaded ? (
            <div
              data-testid="gallery-loading-state"
              role="status"
              aria-busy="true"
              aria-label="Loading boards"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border overflow-hidden flex flex-col"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                  }}
                >
                  <div
                    className="aspect-[16/10] w-full animate-pulse"
                    style={{ background: 'var(--oc-surface-2)' }}
                  />
                  <div className="p-3.5 space-y-2">
                    <div
                      className="h-3.5 w-2/3 rounded animate-pulse"
                      style={{ background: 'var(--oc-surface-2)' }}
                    />
                    <div
                      className="h-3 w-1/3 rounded animate-pulse"
                      style={{ background: 'var(--oc-surface-2)' }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : visibleBoards.length === 0 ? (
            <div
              data-testid="gallery-empty-state"
              className={
                boards.length === 0
                  ? 'min-h-[calc(100vh-220px)] flex flex-col items-center justify-center py-8 px-4 text-center max-w-lg mx-auto space-y-5'
                  : 'rounded-2xl border p-8 sm:p-10 text-center max-w-lg mx-auto my-8 space-y-4'
              }
              style={
                boards.length === 0
                  ? undefined
                  : {
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                    }
              }
            >
              {boards.length === 0 ? (
                <>
                  <EmptyWorkspaceGallerySvg className="mb-2" />
                  <h2 className="text-[19px] font-semibold tracking-[-0.015em]">
                    {isTeam ? `Welcome to ${workspaceName}` : 'No boards yet'}
                  </h2>
                  <p
                    className="text-[13px] leading-relaxed"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    {isTeam
                      ? isViewer
                        ? `Boards created in ${workspaceName} will appear here.`
                        : 'Start a board or invite your team to collaborate with you.'
                      : 'Boards here are private to your workspace.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    {!isViewer && (
                      <button
                        type="button"
                        data-testid="gallery-empty-create-btn"
                        onClick={() => {
                          setCreateName('');
                          setDialogError(null);
                          setCreateDialogOpen(true);
                        }}
                        className="oc-sky-cta h-9 px-4 rounded-xl text-[13px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Create first board</span>
                      </button>
                    )}
                    {canInviteTeammates && (
                      <button
                        type="button"
                        data-testid="gallery-empty-invite-btn"
                        onClick={onOpenInviteModal}
                        className="h-9 px-4 rounded-xl text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer border"
                        style={{
                          background: 'var(--oc-surface-2)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>Invite teammates</span>
                      </button>
                    )}
                  </div>
                </>
              ) : filter === 'starred' && searchQuery.trim().length === 0 ? (
                <>
                  <h2 className="text-[16px] font-semibold">No starred boards</h2>
                  <p className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Use the star on any board to pin it here.
                  </p>
                </>
              ) : (
                <>
                  <svg
                    width="112"
                    height="78"
                    viewBox="0 0 112 78"
                    fill="none"
                    aria-hidden="true"
                    className="mx-auto mb-1"
                  >
                    <rect
                      x="14"
                      y="16"
                      width="48"
                      height="36"
                      rx="7"
                      fill="var(--oc-surface-2)"
                      stroke="var(--oc-border)"
                      strokeWidth="1.5"
                    />
                    <rect
                      x="30"
                      y="8"
                      width="52"
                      height="40"
                      rx="8"
                      fill="var(--oc-surface)"
                      stroke="var(--oc-border-strong)"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M39 20h20M39 28h14"
                      stroke="var(--oc-text-subtle)"
                      strokeWidth="2"
                      strokeLinecap="round"
                      opacity="0.45"
                    />
                    <circle
                      cx="74"
                      cy="46"
                      r="14"
                      fill="var(--oc-surface)"
                      stroke="var(--oc-accent)"
                      strokeWidth="2"
                    />
                    <path
                      d="M84.5 56.5 94 66"
                      stroke="var(--oc-accent)"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                  </svg>
                  <h2 className="text-[16px] font-semibold">No matching boards</h2>
                  <p className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Try another board name or clear your search filter.
                  </p>
                  {searchQuery.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => onChangeSearchQuery('')}
                      className="mt-1 h-8 px-3.5 rounded-xl text-[12.5px] font-medium cursor-pointer border"
                      style={{
                        background: 'var(--oc-surface-2)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text)',
                      }}
                    >
                      Clear search
                    </button>
                  )}
                </>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div
              data-testid="gallery-boards-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5"
            >
              {visibleBoards.map((board, index) => {
                const count = board.artboardCount ?? 0;
                const isStarred = starredIds.has(board.id);
                const isActive = board.id === activeBoardId;
                const menuOpen = openBoardMenuId === board.id;
                const isHovered = hoveredBoardId === board.id;
                const frameAccent = BOARD_CARD_TINT_PALETTE[index % BOARD_CARD_TINT_PALETTE.length];

                return (
                  <article
                    key={board.id}
                    data-testid={`gallery-board-card-${board.id}`}
                    onPointerEnter={() => setHoveredBoardId(board.id)}
                    onPointerLeave={() =>
                      setHoveredBoardId((prev) => (prev === board.id ? null : prev))
                    }
                    className="oc-ws-card-stagger group relative rounded-2xl border overflow-hidden flex flex-col transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5"
                    style={{
                      animationDelay: `${Math.min(index, 8) * 18}ms`,
                      background: 'var(--oc-surface)',
                      borderColor: isActive ? 'var(--oc-sky-blue)' : 'var(--oc-border)',
                      boxShadow: isActive
                        ? '0 4px 20px rgba(14, 165, 233, 0.14)'
                        : '0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 16px rgba(15, 23, 42, 0.04)',
                    }}
                  >
                    <button
                      type="button"
                      data-testid={`gallery-open-board-${board.id}`}
                      onClick={(e) => {
                        const cardEl = e.currentTarget.closest('article');
                        onOpenBoard(board.id, (cardEl ?? e.currentTarget).getBoundingClientRect());
                      }}
                      className="text-left flex flex-col cursor-pointer w-full"
                    >
                      <BoardPreviewThumbnail
                        board={board}
                        assetBaseUrl={assetBaseUrl}
                        cloudCsp={cloudCsp}
                        hovered={isHovered}
                        showCloudMist
                        frameAccent={frameAccent}
                      />

                      <div className="px-3.5 py-3 pr-11 space-y-0.5">
                        <div className="text-[14px] font-semibold tracking-[-0.01em] truncate">
                          {board.name}
                        </div>
                        <div className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                          {count === 0 ? 'Empty' : `${count} ${count === 1 ? 'screen' : 'screens'}`}
                          , {formatRelativeBoardTime(board.updatedAt)}
                        </div>
                      </div>
                    </button>

                    {/* Floating top-right Star orb */}
                    <button
                      type="button"
                      data-testid={`gallery-star-btn-${board.id}`}
                      aria-label={`Star ${board.name}`}
                      aria-pressed={isStarred}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => handleStarClick(board.id)}
                      className={`oc-tactile absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-xl inline-flex items-center justify-center cursor-pointer backdrop-blur-md border transition-opacity ${
                        isStarred ? 'opacity-100' : 'opacity-85 group-hover:opacity-100'
                      }`}
                      style={{
                        background: 'var(--oc-glass)',
                        borderColor: 'var(--oc-border)',
                        color: isStarred ? 'var(--oc-warning)' : 'var(--oc-text-subtle)',
                      }}
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${poppedStarId === board.id ? 'oc-star-pop' : ''}`}
                        fill={isStarred ? 'currentColor' : 'none'}
                      />
                    </button>

                    {!isViewer && (
                      <div
                        className="absolute bottom-2.5 right-2.5 z-10"
                        onPointerDown={(e) => e.stopPropagation()}
                      >
                        <BoardOverflowMenu
                          board={board}
                          menuOpen={menuOpen}
                          positionClass="bottom-8"
                          onToggle={() => setOpenBoardMenuId(menuOpen ? null : board.id)}
                          onRename={() => {
                            setOpenBoardMenuId(null);
                            setRenameTarget(board);
                            setRenameValue(board.name);
                            setDialogError(null);
                          }}
                          onDelete={() => {
                            setOpenBoardMenuId(null);
                            setDeleteTarget(board);
                            setDialogError(null);
                          }}
                        />
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div data-testid="gallery-boards-list" className="space-y-1">
              <div
                className="px-3 pb-2 flex items-center justify-between text-[12px] font-medium"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                <span>Name</span>
                <div className="flex items-center gap-6 pr-16">
                  <span className="w-20 text-right">Screens</span>
                  <span className="w-24 text-right hidden sm:inline">Last edited</span>
                </div>
              </div>
              {visibleBoards.map((board, index) => {
                const count = board.artboardCount ?? 0;
                const isStarred = starredIds.has(board.id);
                const menuOpen = openBoardMenuId === board.id;
                const frameAccent = BOARD_CARD_TINT_PALETTE[index % BOARD_CARD_TINT_PALETTE.length];

                return (
                  <div
                    key={board.id}
                    data-testid={`gallery-board-card-${board.id}`}
                    className="px-3 py-2 rounded-2xl flex items-center justify-between gap-3 transition-colors hover:bg-[var(--oc-orb)]"
                  >
                    <button
                      type="button"
                      data-testid={`gallery-open-board-${board.id}`}
                      onClick={(e) =>
                        onOpenBoard(board.id, e.currentTarget.getBoundingClientRect())
                      }
                      className="flex-1 min-w-0 flex items-center justify-between gap-4 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-3.5 min-w-0">
                        <BoardPreviewThumbnail
                          board={board}
                          assetBaseUrl={assetBaseUrl}
                          cloudCsp={cloudCsp}
                          size="mini"
                          showCloudMist={false}
                          frameAccent={frameAccent}
                        />
                        <span className="text-[13.5px] font-semibold truncate">{board.name}</span>
                      </span>
                      <span
                        className="flex items-center gap-6 shrink-0 text-[12.5px]"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        <span className="w-20 text-right oc-font-mono tabular-nums">
                          {count === 0 ? 'Empty' : count}
                        </span>
                        <span className="w-24 text-right hidden sm:inline">
                          {formatRelativeBoardTime(board.updatedAt)}
                        </span>
                      </span>
                    </button>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {!isViewer && (
                        <BoardOverflowMenu
                          board={board}
                          menuOpen={menuOpen}
                          positionClass="top-8"
                          onToggle={() => setOpenBoardMenuId(menuOpen ? null : board.id)}
                          onRename={() => {
                            setOpenBoardMenuId(null);
                            setRenameTarget(board);
                            setRenameValue(board.name);
                            setDialogError(null);
                          }}
                          onDelete={() => {
                            setOpenBoardMenuId(null);
                            setDeleteTarget(board);
                            setDialogError(null);
                          }}
                        />
                      )}
                      <button
                        type="button"
                        data-testid={`gallery-star-btn-${board.id}`}
                        aria-label={`Star ${board.name}`}
                        aria-pressed={isStarred}
                        onClick={() => handleStarClick(board.id)}
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)]"
                        style={{
                          color: isStarred ? 'var(--oc-warning)' : 'var(--oc-text-subtle)',
                        }}
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${poppedStarId === board.id ? 'oc-star-pop' : ''}`}
                          fill={isStarred ? 'currentColor' : 'none'}
                        />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Subtle bottom-right atmospheric mist (uncropped scaleY(-1)) */}
      <canvas ref={galleryMistRef} width={800} height={172} className="oc-gallery-mist" />

      {/* Create Board Dialog */}
      {createPresence.mounted && (
        <div
          data-state={createPresence.state}
          className="oc-backdrop fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-[4px]"
          style={{ background: 'var(--oc-veil)' }}
          onPointerDown={() => {
            if (createPresence.state === 'open') {
              setCreateDialogOpen(false);
            }
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="New board"
            data-testid="gallery-create-board-dialog"
            data-state={createPresence.state}
            onPointerDown={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="oc-modal-surface w-full max-w-sm rounded-2xl p-5 space-y-4 border shadow-xl"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <div className="flex flex-col items-center text-center space-y-3">
              <NewBoardIllustrationSvg className="pointer-events-none" />
              <div className="space-y-1">
                <h2 className="text-[16px] font-semibold">New board</h2>
                <p
                  className="text-[12px] leading-relaxed"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  A workspace for your screens, design tokens, interactive flows, and agent prompts.
                </p>
              </div>
            </div>
            <input
              type="text"
              data-testid="gallery-create-board-input"
              aria-label="Board name"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="Untitled board"
              maxLength={80}
              autoFocus
              className="w-full h-9 rounded-xl px-3 text-[13px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
            {dialogError && (
              <p role="alert" className="text-[12px]" style={{ color: 'var(--oc-danger)' }}>
                {dialogError}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateDialogOpen(false)}
                className="h-8 px-3 rounded-xl text-[12.5px] font-medium cursor-pointer border"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="gallery-create-board-submit"
                disabled={submitting}
                className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                Create board
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Board Dialog */}
      {renamePresence.mounted && retainedRename && (
        <div
          data-state={renamePresence.state}
          className="oc-backdrop fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-[4px]"
          style={{ background: 'var(--oc-veil)' }}
          onPointerDown={() => {
            if (renamePresence.state === 'open') {
              setRenameTarget(null);
            }
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Rename board"
            data-testid="gallery-rename-board-dialog"
            data-state={renamePresence.state}
            onPointerDown={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleRenameSubmit(e)}
            className="oc-modal-surface w-full max-w-sm rounded-2xl p-5 space-y-4 border shadow-xl"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <h2 className="text-[16px] font-semibold">Rename board</h2>
            <input
              type="text"
              data-testid="gallery-rename-board-input"
              aria-label="Board name"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={80}
              required
              autoFocus
              className="w-full h-9 rounded-xl px-3 text-[13px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
            {dialogError && (
              <p role="alert" className="text-[12px]" style={{ color: 'var(--oc-danger)' }}>
                {dialogError}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="h-8 px-3 rounded-xl text-[12.5px] font-medium cursor-pointer border"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="gallery-rename-board-submit"
                disabled={submitting}
                className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Board Confirm */}
      {deletePresence.mounted && retainedDelete && (
        <ConfirmDialog
          title="Delete board?"
          description={`Remove “${retainedDelete.name}” from ${workspaceName}? This cannot be undone.`}
          confirmLabel="Delete"
          destructive
          presenceState={deletePresence.state}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void handleDeleteConfirm()}
        />
      )}
    </div>
  );
}
