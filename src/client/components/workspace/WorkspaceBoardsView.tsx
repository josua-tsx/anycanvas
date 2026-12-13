import {
  ArrowDownUp,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Board } from '../../../shared/types.js';
import {
  filterAndSortBoards,
  formatRelativeBoardTime,
  type GalleryFilter,
  type GallerySort,
  type GalleryViewMode,
} from '../../lib/workspace-gallery.js';
import { ConfirmDialog } from '../ConfirmDialog.js';
import { BoardPreviewThumbnail } from './BoardPreviewThumbnail.js';

export interface WorkspaceBoardsViewProps {
  workspaceName: string;
  isTeam: boolean;
  isViewer: boolean;
  canInviteTeammates: boolean;
  boards: Board[];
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
  onOpenBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onOpenInviteModal: () => void;
  onOpenInteractiveDemo?: () => void;
  assetBaseUrl?: string | null;
  cloudCsp?: boolean;
}

const SORT_LABELS: Record<GallerySort, string> = {
  'last-edited': 'Last edited',
  name: 'Name',
  'most-screens': 'Most screens',
};

export function WorkspaceBoardsView({
  workspaceName,
  isTeam,
  isViewer,
  canInviteTeammates,
  boards,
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
  onOpenInteractiveDemo,
  assetBaseUrl = null,
  cloudCsp = false,
}: WorkspaceBoardsViewProps) {
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [openBoardMenuId, setOpenBoardMenuId] = useState<string | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [renameTarget, setRenameTarget] = useState<Board | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Board | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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
    <div data-testid="workspace-boards-view" className="flex-1 min-w-0 flex flex-col h-full">
      {/* Top Bar */}
      <header
        className="px-4 sm:px-7 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
        style={{ borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center gap-2 text-[13px] min-w-0">
          <span className="font-medium truncate" style={{ color: 'var(--oc-text-muted)' }}>
            {workspaceName}
          </span>
          <span style={{ color: 'var(--oc-text-subtle)' }}>/</span>
          <span className="font-semibold">Boards</span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {boards.length > 0 && (
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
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
                className="h-8 w-44 sm:w-56 pl-8 pr-3 rounded-xl text-[12.5px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
                style={{
                  background: 'var(--oc-surface-2)',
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
              className="h-8 px-3 rounded-xl text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer border"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Invite teammates</span>
            </button>
          )}

          {!isViewer && (
            <button
              type="button"
              data-testid="gallery-new-board-btn"
              onClick={() => {
                setCreateName('');
                setDialogError(null);
                setCreateDialogOpen(true);
              }}
              className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New board</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 py-6">
        <div className="max-w-[1160px] mx-auto w-full space-y-5">
          <div className="space-y-1">
            <h1 className="text-[20px] font-semibold tracking-[-0.02em]">
              {isTeam ? 'Workspace boards' : 'Boards'}
            </h1>
            {isTeam && (
              <p
                data-testid="gallery-role-intro"
                className="text-[13px]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                {isViewer
                  ? `Viewer access · Open any board in ${workspaceName} to view designs and leave comments.`
                  : `Shared workspace · Create, edit, and share boards in ${workspaceName}.`}
              </p>
            )}
          </div>

          {/* Filters & View Controls */}
          {boards.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Board filter"
                className="inline-flex items-center gap-1 p-1 rounded-xl"
                style={{ background: 'var(--oc-surface-2)', border: '1px solid var(--oc-border)' }}
              >
                <button
                  type="button"
                  role="tab"
                  data-testid="gallery-filter-all"
                  aria-selected={filter === 'all'}
                  onClick={() => onChangeFilter('all')}
                  className="h-7 px-3 rounded-lg text-[12px] font-medium cursor-pointer"
                  style={{
                    background: filter === 'all' ? 'var(--oc-surface)' : 'transparent',
                    color: filter === 'all' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  }}
                >
                  All boards
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="gallery-filter-starred"
                  aria-selected={filter === 'starred'}
                  onClick={() => onChangeFilter('starred')}
                  className="h-7 px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  style={{
                    background: filter === 'starred' ? 'var(--oc-surface)' : 'transparent',
                    color: filter === 'starred' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  }}
                >
                  <span>Starred</span>
                  <span className="font-mono text-[11px] tabular-nums opacity-75">
                    {starredCount}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    data-testid="gallery-sort-btn"
                    aria-expanded={sortMenuOpen}
                    onClick={() => setSortMenuOpen((v) => !v)}
                    className="h-8 px-2.5 rounded-xl text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer border"
                    style={{
                      background: 'var(--oc-surface-2)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    <ArrowDownUp
                      className="w-3.5 h-3.5"
                      style={{ color: 'var(--oc-text-muted)' }}
                    />
                    <span>{SORT_LABELS[sort]}</span>
                  </button>
                  {sortMenuOpen && (
                    <div
                      data-testid="gallery-sort-menu"
                      className="absolute right-0 top-9 w-40 rounded-xl p-1 z-30 shadow-lg border"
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
                            color: sort === option ? 'var(--oc-text)' : 'var(--oc-text-muted)',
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
                  className="inline-flex items-center p-0.5 rounded-xl border"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                  }}
                >
                  <button
                    type="button"
                    data-testid="gallery-view-grid"
                    aria-pressed={viewMode === 'grid'}
                    aria-label="Grid view"
                    onClick={() => onChangeViewMode('grid')}
                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer"
                    style={{
                      background: viewMode === 'grid' ? 'var(--oc-surface)' : 'transparent',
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
                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer"
                    style={{
                      background: viewMode === 'list' ? 'var(--oc-surface)' : 'transparent',
                      color: viewMode === 'list' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Empty States */}
          {visibleBoards.length === 0 ? (
            <div
              data-testid="gallery-empty-state"
              className="rounded-2xl border p-8 sm:p-10 text-center max-w-lg mx-auto my-8 space-y-4"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
              }}
            >
              {boards.length === 0 ? (
                <>
                  <h2 className="text-[17px] font-semibold">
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
                    {onOpenInteractiveDemo && (
                      <button
                        type="button"
                        data-testid="workspace-home-empty-try-demo-btn"
                        onClick={onOpenInteractiveDemo}
                        className="h-9 px-4 rounded-xl text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer border"
                        style={{
                          background: 'var(--oc-surface-2)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      >
                        <Sparkles className="w-4 h-4" style={{ color: 'var(--oc-accent)' }} />
                        <span>Interactive Demo</span>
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
                  <h2 className="text-[16px] font-semibold">No matching boards</h2>
                  <p className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Try another board name or clear your search filter.
                  </p>
                </>
              )}
            </div>
          ) : viewMode === 'grid' ? (
            <div
              data-testid="gallery-boards-grid"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
            >
              {visibleBoards.map((board) => {
                const count = board.artboardCount ?? 0;
                const isStarred = starredIds.has(board.id);
                const isActive = board.id === activeBoardId;
                const menuOpen = openBoardMenuId === board.id;

                return (
                  <article
                    key={board.id}
                    data-testid={`gallery-board-card-${board.id}`}
                    className="group relative rounded-2xl border p-3 flex flex-col gap-3 transition-colors"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: isActive ? 'var(--oc-brand)' : 'var(--oc-border)',
                    }}
                  >
                    <button
                      type="button"
                      data-testid={`gallery-open-board-${board.id}`}
                      onClick={() => onOpenBoard(board.id)}
                      className="text-left space-y-3 cursor-pointer"
                    >
                      <BoardPreviewThumbnail
                        board={board}
                        assetBaseUrl={assetBaseUrl}
                        cloudCsp={cloudCsp}
                      />

                      <div className="pr-14 space-y-0.5">
                        <div className="text-[14px] font-semibold truncate">{board.name}</div>
                        <div className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                          {count === 0 ? 'Empty' : `${count} ${count === 1 ? 'screen' : 'screens'}`}{' '}
                          · {formatRelativeBoardTime(board.updatedAt)}
                        </div>
                      </div>
                    </button>

                    <div
                      className="absolute bottom-3 right-3 flex items-center gap-1"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        data-testid={`gallery-star-btn-${board.id}`}
                        aria-label={`Star ${board.name}`}
                        aria-pressed={isStarred}
                        onClick={() => onToggleStar(board.id)}
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)]"
                        style={{
                          color: isStarred ? 'var(--oc-accent)' : 'var(--oc-text-subtle)',
                        }}
                      >
                        <Star className="w-3.5 h-3.5" fill={isStarred ? 'currentColor' : 'none'} />
                      </button>

                      {!isViewer && (
                        <div className="relative">
                          <button
                            type="button"
                            data-testid={`gallery-board-more-${board.id}`}
                            aria-label={`Options for ${board.name}`}
                            aria-expanded={menuOpen}
                            onClick={() => setOpenBoardMenuId(menuOpen ? null : board.id)}
                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)]"
                            style={{ color: 'var(--oc-text-muted)' }}
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                          {menuOpen && (
                            <div
                              data-testid={`gallery-board-menu-${board.id}`}
                              className="absolute right-0 bottom-8 w-40 rounded-xl p-1 z-30 shadow-lg border"
                              style={{
                                background: 'var(--oc-surface)',
                                borderColor: 'var(--oc-border-strong)',
                              }}
                            >
                              <button
                                type="button"
                                data-testid={`gallery-rename-btn-${board.id}`}
                                onClick={() => {
                                  setOpenBoardMenuId(null);
                                  setRenameTarget(board);
                                  setRenameValue(board.name);
                                  setDialogError(null);
                                }}
                                className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Rename</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`gallery-delete-btn-${board.id}`}
                                onClick={() => {
                                  setOpenBoardMenuId(null);
                                  setDeleteTarget(board);
                                  setDialogError(null);
                                }}
                                className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer hover:bg-[var(--oc-active)]"
                                style={{ color: 'var(--oc-danger)' }}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete board…</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div
              data-testid="gallery-boards-list"
              className="rounded-2xl border divide-y"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
              }}
            >
              {visibleBoards.map((board) => {
                const count = board.artboardCount ?? 0;
                const isStarred = starredIds.has(board.id);
                const menuOpen = openBoardMenuId === board.id;

                return (
                  <div
                    key={board.id}
                    data-testid={`gallery-board-card-${board.id}`}
                    className="px-4 py-2.5 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      data-testid={`gallery-open-board-${board.id}`}
                      onClick={() => onOpenBoard(board.id)}
                      className="flex-1 min-w-0 flex items-center justify-between gap-4 text-left cursor-pointer"
                    >
                      <span className="text-[13.5px] font-semibold truncate">{board.name}</span>
                      <span
                        className="flex items-center gap-4 shrink-0 text-[12px]"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        <span className="w-20 text-right">
                          {count === 0 ? 'Empty' : `${count} ${count === 1 ? 'screen' : 'screens'}`}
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
                      <button
                        type="button"
                        data-testid={`gallery-star-btn-${board.id}`}
                        aria-label={`Star ${board.name}`}
                        aria-pressed={isStarred}
                        onClick={() => onToggleStar(board.id)}
                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer"
                        style={{
                          color: isStarred ? 'var(--oc-accent)' : 'var(--oc-text-subtle)',
                        }}
                      >
                        <Star className="w-3.5 h-3.5" fill={isStarred ? 'currentColor' : 'none'} />
                      </button>
                      {!isViewer && (
                        <div className="relative">
                          <button
                            type="button"
                            data-testid={`gallery-board-more-${board.id}`}
                            aria-label={`Options for ${board.name}`}
                            aria-expanded={menuOpen}
                            onClick={() => setOpenBoardMenuId(menuOpen ? null : board.id)}
                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer"
                            style={{ color: 'var(--oc-text-muted)' }}
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                          {menuOpen && (
                            <div
                              data-testid={`gallery-board-menu-${board.id}`}
                              className="absolute right-0 top-8 w-40 rounded-xl p-1 z-30 shadow-lg border"
                              style={{
                                background: 'var(--oc-surface)',
                                borderColor: 'var(--oc-border-strong)',
                              }}
                            >
                              <button
                                type="button"
                                data-testid={`gallery-rename-btn-${board.id}`}
                                onClick={() => {
                                  setOpenBoardMenuId(null);
                                  setRenameTarget(board);
                                  setRenameValue(board.name);
                                  setDialogError(null);
                                }}
                                className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Rename</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`gallery-delete-btn-${board.id}`}
                                onClick={() => {
                                  setOpenBoardMenuId(null);
                                  setDeleteTarget(board);
                                  setDialogError(null);
                                }}
                                className="w-full h-8 px-2.5 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer"
                                style={{ color: 'var(--oc-danger)' }}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete board…</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Create Board Dialog */}
      {createDialogOpen && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-4"
          style={{ background: 'var(--oc-backdrop)' }}
          onPointerDown={() => setCreateDialogOpen(false)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="New board"
            data-testid="gallery-create-board-dialog"
            onPointerDown={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleCreateSubmit(e)}
            className="w-full max-w-sm rounded-2xl p-5 space-y-4 border shadow-xl"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <h2 className="text-[16px] font-semibold">New board</h2>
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
      {renameTarget && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-4"
          style={{ background: 'var(--oc-backdrop)' }}
          onPointerDown={() => setRenameTarget(null)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Rename board"
            data-testid="gallery-rename-board-dialog"
            onPointerDown={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleRenameSubmit(e)}
            className="w-full max-w-sm rounded-2xl p-5 space-y-4 border shadow-xl"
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
      {deleteTarget && (
        <ConfirmDialog
          title="Delete board?"
          description={`Remove “${deleteTarget.name}” from ${workspaceName}? This cannot be undone.`}
          confirmLabel="Delete"
          destructive
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void handleDeleteConfirm()}
        />
      )}
    </div>
  );
}
