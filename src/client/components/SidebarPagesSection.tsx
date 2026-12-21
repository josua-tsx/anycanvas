import { ArrowDown, ArrowRightLeft, ArrowUp, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BoardPage } from '../../shared/types.js';
import type { SidebarPagesControl } from '../hooks/useBoardPages.js';

export interface SidebarPagesSectionProps {
  control: SidebarPagesControl;
  selectedArtboardIds: string[];
  disabled?: boolean;
  readOnly?: boolean;
}

export function SidebarPagesSection({
  control,
  selectedArtboardIds,
  disabled = false,
  readOnly = false,
}: SidebarPagesSectionProps) {
  const {
    pages,
    activePageId,
    screenCountByPageId,
    onSelectPage,
    onCreatePage,
    onRenamePage,
    onReorderPages,
    onRequestDeletePage,
    onMoveArtboardsToPage,
  } = control;

  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dragOverPageId, setDragOverPageId] = useState<string | null>(null);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const committingRef = useRef(false);
  const moveMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moveMenuOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (moveMenuRef.current && !moveMenuRef.current.contains(e.target as Node)) {
        setMoveMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoveMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moveMenuOpen]);

  useEffect(() => {
    if (selectedArtboardIds.length === 0 || pages.length <= 1) {
      setMoveMenuOpen(false);
    }
  }, [pages.length, selectedArtboardIds.length]);

  const startRename = (page: BoardPage) => {
    if (readOnly) return;
    committingRef.current = false;
    setEditingPageId(page.id);
    setRenameDraft(page.name);
  };

  const commitRename = async (page: BoardPage) => {
    if (committingRef.current) return;
    committingRef.current = true;
    const trimmed = renameDraft.trim();
    setEditingPageId(null);
    if (trimmed && trimmed !== page.name) {
      await onRenamePage(page.id, trimmed);
    }
    committingRef.current = false;
  };

  const movePageByDelta = (pageId: string, delta: -1 | 1) => {
    const idx = pages.findIndex((p) => p.id === pageId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= pages.length) {
      return;
    }
    const ids = pages.map((p) => p.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(targetIdx, 0, moved!);
    void onReorderPages(ids);
  };

  const handleDropOnPage = (targetPageId: string) => {
    const sourceId = draggedPageId;
    setDraggedPageId(null);
    setDragOverPageId(null);
    if (!sourceId || sourceId === targetPageId) {
      return;
    }
    const ids = pages.map((p) => p.id);
    const fromIdx = ids.indexOf(sourceId);
    const toIdx = ids.indexOf(targetPageId);
    if (fromIdx < 0 || toIdx < 0) {
      return;
    }
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved!);
    void onReorderPages(ids);
  };

  const isLastPage = pages.length <= 1;
  const otherPages = pages.filter((p) => p.id !== activePageId);
  const canMoveSelected = !readOnly && otherPages.length > 0 && selectedArtboardIds.length > 0;

  return (
    <div
      data-testid="sidebar-pages-section"
      className="relative z-10 mt-3 pb-2.5 flex flex-col gap-1.5 shrink-0"
      style={{ borderBottom: '1px solid var(--oc-border)' }}
    >
      <div className="flex items-center justify-between px-[7px]">
        <span className="text-[12px] font-semibold" style={{ color: 'var(--oc-text-muted)' }}>
          {pages.length > 0 ? `Pages (${pages.length})` : 'Pages'}
        </span>
        {!readOnly && (
          <button
            type="button"
            data-testid="sidebar-add-page-btn"
            aria-label="Add page"
            title="Add page"
            disabled={disabled}
            onClick={() => void onCreatePage()}
            className="w-6 h-6 rounded-lg inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-[var(--oc-active)] disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="oc-thin-scroll max-h-[156px] overflow-y-auto flex flex-col gap-0.5">
        {pages.map((page, index) => {
          const isActive = page.id === activePageId;
          const isEditing = editingPageId === page.id;
          const screenCount = screenCountByPageId[page.id] ?? 0;
          const isDropTarget = dragOverPageId === page.id && draggedPageId !== page.id;

          if (isEditing) {
            return (
              <div
                key={page.id}
                data-testid={`sidebar-page-row-${page.id}`}
                className="w-full h-8 px-2 rounded-[10px] flex items-center"
                style={{ background: 'var(--oc-surface-2)' }}
              >
                <input
                  type="text"
                  autoFocus
                  data-testid={`sidebar-page-rename-input-${page.id}`}
                  aria-label={`Rename ${page.name}`}
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => void commitRename(page)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitRename(page);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      committingRef.current = true;
                      setEditingPageId(null);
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
            );
          }

          return (
            <div
              key={page.id}
              data-testid={`sidebar-page-row-${page.id}`}
              data-active={isActive ? 'true' : 'false'}
              draggable={!readOnly && pages.length > 1}
              onDragStart={(e) => {
                setDraggedPageId(page.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', page.id);
              }}
              onDragOver={(e) => {
                if (draggedPageId && draggedPageId !== page.id) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverPageId(page.id);
                }
              }}
              onDragLeave={() => {
                setDragOverPageId((curr) => (curr === page.id ? null : curr));
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDropOnPage(page.id);
              }}
              onDragEnd={() => {
                setDraggedPageId(null);
                setDragOverPageId(null);
              }}
              className="oc-tree-row group w-full min-h-[32px] px-2 py-1 rounded-[10px] flex items-center justify-between gap-1"
              style={
                isDropTarget
                  ? {
                      boxShadow: 'inset 0 2px 0 0 var(--oc-accent)',
                    }
                  : undefined
              }
            >
              <button
                type="button"
                data-testid={`sidebar-page-btn-${page.id}`}
                onClick={() => onSelectPage(page.id)}
                onDoubleClick={() => startRename(page)}
                className="flex-1 min-w-0 flex items-center gap-2 text-left text-[12.5px] cursor-pointer"
                style={{
                  color: isActive ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                  fontWeight: isActive ? 650 : 500,
                }}
              >
                <FileText className="w-3.5 h-3.5 shrink-0 opacity-80" />
                <span className="truncate">{page.name}</span>
              </button>

              <span className="flex items-center gap-0.5 shrink-0">
                {!readOnly && pages.length > 1 && (
                  <>
                    <button
                      type="button"
                      data-testid={`sidebar-page-move-up-${page.id}`}
                      aria-label={`Move ${page.name} up`}
                      title="Move page up"
                      disabled={index === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        movePageByDelta(page.id, -1);
                      }}
                      className="w-5 h-5 rounded-md inline-flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-25 cursor-pointer disabled:cursor-not-allowed transition-opacity hover:bg-[var(--oc-active)]"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      data-testid={`sidebar-page-move-down-${page.id}`}
                      aria-label={`Move ${page.name} down`}
                      title="Move page down"
                      disabled={index === pages.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        movePageByDelta(page.id, 1);
                      }}
                      className="w-5 h-5 rounded-md inline-flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-25 cursor-pointer disabled:cursor-not-allowed transition-opacity hover:bg-[var(--oc-active)]"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </>
                )}

                {!readOnly && (
                  <>
                    <button
                      type="button"
                      data-testid={`sidebar-page-rename-btn-${page.id}`}
                      aria-label={`Rename ${page.name}`}
                      title="Rename page"
                      onClick={(e) => {
                        e.stopPropagation();
                        startRename(page);
                      }}
                      className="w-5 h-5 rounded-md inline-flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer transition-opacity hover:bg-[var(--oc-active)]"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      data-testid={`sidebar-page-delete-btn-${page.id}`}
                      aria-label={`Delete ${page.name}`}
                      aria-disabled={isLastPage}
                      disabled={isLastPage}
                      title={isLastPage ? 'Cannot delete the last page' : `Delete ${page.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isLastPage) {
                          onRequestDeletePage(page);
                        }
                      }}
                      className="w-5 h-5 rounded-md inline-flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-opacity hover:bg-[var(--oc-active)]"
                      style={{
                        color: isLastPage ? 'var(--oc-text-subtle)' : 'var(--oc-text-muted)',
                      }}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </>
                )}

                <span
                  className="oc-font-mono tabular-nums text-[10.5px] min-w-[16px] text-right"
                  style={{ color: isActive ? 'var(--oc-accent)' : 'var(--oc-text-subtle)' }}
                >
                  {screenCount}
                </span>
              </span>
            </div>
          );
        })}
      </div>

      {canMoveSelected && (
        <div ref={moveMenuRef} className="relative px-1 pt-0.5">
          <button
            type="button"
            data-testid="sidebar-move-to-page-btn"
            aria-expanded={moveMenuOpen}
            onClick={() => setMoveMenuOpen((prev) => !prev)}
            className="w-full h-7 px-2 rounded-lg text-[11.5px] font-medium flex items-center justify-between gap-1.5 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
            style={{
              background: 'var(--oc-surface-2)',
              color: 'var(--oc-text)',
            }}
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <ArrowRightLeft className="w-3 h-3 shrink-0" style={{ color: 'var(--oc-accent)' }} />
              <span className="truncate">
                Move {selectedArtboardIds.length}{' '}
                {selectedArtboardIds.length === 1 ? 'screen' : 'screens'} to page
              </span>
            </span>
          </button>

          {moveMenuOpen && (
            <div
              data-testid="sidebar-move-to-page-menu"
              className="mt-1 rounded-xl p-1 flex flex-col gap-0.5 border"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border-strong)',
              }}
            >
              {otherPages.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  data-testid={`sidebar-move-to-page-option-${target.id}`}
                  onClick={() => {
                    setMoveMenuOpen(false);
                    void onMoveArtboardsToPage(selectedArtboardIds, target.id);
                  }}
                  className="w-full h-7 px-2 rounded-lg text-left text-[12px] flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <FileText
                    className="w-3 h-3 shrink-0"
                    style={{ color: 'var(--oc-text-muted)' }}
                  />
                  <span className="truncate">{target.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
