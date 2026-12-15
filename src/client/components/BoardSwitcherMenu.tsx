import { Check, ChevronDown, ClipboardCopy, Pencil, Plus, Trash2, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Board } from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { ActiveFloatingMenu } from '../lib/canvas-menus.js';

export interface BoardSwitcherMenuProps {
  boards: Board[];
  activeBoard: Board | null;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  compact?: boolean;
  crestMode?: boolean;
  v5Title?: boolean;
  screenCount?: number;
  readOnly?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  floatingMenuId?: ActiveFloatingMenu;
}

export function BoardSwitcherMenu({
  boards,
  activeBoard,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
  compact = false,
  crestMode = false,
  v5Title = false,
  screenCount,
  readOnly = false,
  open: controlledOpen,
  onOpenChange,
  floatingMenuId = 'sidebar-board',
}: BoardSwitcherMenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const boardMenuOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setBoardMenuOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(boardMenuOpen) : next;
    if (onOpenChange) {
      onOpenChange(resolved);
    } else {
      setInternalOpen(resolved);
    }
  };
  const isControlled = controlledOpen !== undefined;
  const menuPresence = useAnimatedPresence(boardMenuOpen, 140);
  const [newBoardName, setNewBoardName] = useState('');
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [copiedBoardId, setCopiedBoardId] = useState(false);
  const [fallbackBoardId, setFallbackBoardId] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; minWidth: number } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const updateMenuPosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) {
      return;
    }
    const rect = btn.getBoundingClientRect();
    const minWidth = Math.max(256, Math.round(rect.width));
    const maxLeft = Math.max(12, window.innerWidth - minWidth - 12);
    setMenuPos({
      left: Math.min(Math.max(12, Math.round(rect.left)), maxLeft),
      top: Math.round(rect.bottom + 6),
      minWidth,
    });
  }, []);

  useEffect(() => {
    if (!boardMenuOpen) {
      return;
    }
    updateMenuPosition();
    window.addEventListener('resize', updateMenuPosition);
    if (isControlled) {
      return () => {
        window.removeEventListener('resize', updateMenuPosition);
      };
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setInternalOpen(false);
        setEditingBoardId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInternalOpen(false);
        setEditingBoardId(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', updateMenuPosition);
    };
  }, [boardMenuOpen, isControlled, updateMenuPosition]);

  const handleCreateBoard = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newBoardName.trim();
    if (!trimmed || creatingBoard) {
      return;
    }
    setCreatingBoard(true);
    try {
      await onCreateBoard(trimmed);
      setNewBoardName('');
      setBoardMenuOpen(false);
    } finally {
      setCreatingBoard(false);
    }
  };

  const submitRename = async (boardId: string) => {
    const trimmed = editValue.trim();
    if (!trimmed) {
      setEditingBoardId(null);
      return;
    }
    await onRenameBoard(boardId, trimmed);
    setEditingBoardId(null);
  };

  const dropdownNode =
    menuPresence.mounted && menuPos
      ? createPortal(
          <div
            ref={popoverRef}
            data-testid="board-switcher-menu"
            data-state={menuPresence.state}
            data-origin="top-left"
            data-floating-menu={floatingMenuId}
            onPointerDown={(e) => e.stopPropagation()}
            className="oc-glass-panel oc-popover-surface oc-menu-frosted fixed rounded-2xl p-2 z-[90] select-none border"
            style={{
              left: `${menuPos.left}px`,
              top: `${menuPos.top}px`,
              width: `${menuPos.minWidth}px`,
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            {!readOnly && (
              <form onSubmit={handleCreateBoard} className="flex items-center gap-1.5 mb-2">
                <input
                  type="text"
                  value={newBoardName}
                  onChange={(e) => setNewBoardName(e.target.value)}
                  placeholder="New board name..."
                  aria-label="New board name"
                  className="flex-1 h-7 rounded-lg px-2 text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                />
                <button
                  type="submit"
                  disabled={creatingBoard || !newBoardName.trim()}
                  aria-label="Create board"
                  className="h-7 px-2 rounded-lg inline-flex items-center justify-center text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                  style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            <div className="oc-menu-cascade max-h-64 overflow-y-auto flex flex-col gap-0.5">
              {boards.map((board) => {
                const isActive = activeBoard?.id === board.id;
                const isEditing = editingBoardId === board.id;
                return (
                  <div
                    key={board.id}
                    data-testid={`board-item-${board.id}`}
                    className="group flex items-center justify-between gap-1 rounded-lg px-2 h-8"
                    style={{
                      background: isActive ? 'var(--oc-surface-2)' : 'transparent',
                    }}
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1 flex-1">
                        <input
                          type="text"
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              void submitRename(board.id);
                            } else if (e.key === 'Escape') {
                              setEditingBoardId(null);
                            }
                          }}
                          aria-label="Rename board input"
                          autoFocus
                          className="flex-1 h-6 rounded px-1.5 text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border-strong)',
                            color: 'var(--oc-text)',
                          }}
                        />
                        <button
                          type="button"
                          aria-label="Confirm rename board"
                          onClick={() => void submitRename(board.id)}
                          className="p-1 cursor-pointer"
                          style={{ color: 'var(--oc-success)' }}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel rename board"
                          onClick={() => setEditingBoardId(null)}
                          className="p-1 cursor-pointer"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectBoard(board.id);
                            setBoardMenuOpen(false);
                          }}
                          className="flex-1 text-left text-[12px] truncate cursor-pointer"
                          style={{
                            color: isActive ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                            fontWeight: isActive ? 600 : 400,
                          }}
                        >
                          {board.name}
                        </button>
                        {!readOnly && (
                          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              aria-label={`Rename ${board.name}`}
                              onClick={() => {
                                setEditingBoardId(board.id);
                                setEditValue(board.name);
                              }}
                              className="p-1 rounded cursor-pointer"
                              style={{ color: 'var(--oc-text-muted)' }}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${board.name}`}
                              onClick={() => void onDeleteBoard(board.id)}
                              className="p-1 rounded cursor-pointer"
                              style={{ color: 'var(--oc-danger)' }}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {activeBoard && (
              <div
                className="mt-1.5 pt-1.5 space-y-1"
                style={{ borderTop: '1px solid var(--oc-border)' }}
              >
                <button
                  type="button"
                  data-testid="board-menu-copy-id-btn"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(activeBoard.id);
                      setFallbackBoardId(null);
                      setCopiedBoardId(true);
                      window.setTimeout(() => setCopiedBoardId(false), 2000);
                    } catch {
                      setFallbackBoardId(activeBoard.id);
                    }
                  }}
                  className="w-full h-7 px-2 rounded-lg text-[11.5px] font-medium flex items-center justify-between cursor-pointer hover:bg-[var(--oc-active)]"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {copiedBoardId ? (
                      <Check className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />
                    ) : (
                      <ClipboardCopy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedBoardId ? 'Copied Board ID' : 'Copy Board ID'}</span>
                  </span>
                </button>
                {fallbackBoardId !== null && (
                  <input
                    type="text"
                    readOnly
                    value={fallbackBoardId}
                    aria-label="Selectable Board ID"
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded border px-2 py-1 text-[10.5px] font-mono"
                    style={{
                      background: 'var(--oc-bg)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                )}
              </div>
            )}
          </div>,
          document.body,
        )
      : null;

  return (
    <div data-floating-menu={floatingMenuId} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="board-switcher-button"
        aria-expanded={boardMenuOpen}
        onClick={() => setBoardMenuOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 cursor-pointer transition-colors min-w-0 ${
          v5Title
            ? 'w-full justify-between px-[7px] py-1 rounded-xl text-left hover:bg-[var(--oc-active)]'
            : crestMode
              ? 'w-full justify-between px-2.5 py-2 rounded-[12px] text-left'
              : compact
                ? 'h-8 px-2.5 rounded-full max-w-full hover:bg-[var(--oc-active)]'
                : 'h-8 px-2.5 rounded-full w-full justify-between'
        }`}
        style={
          v5Title
            ? { color: 'var(--oc-text)' }
            : compact
              ? {
                  color: 'var(--oc-text)',
                  background: boardMenuOpen ? 'var(--oc-active)' : undefined,
                }
              : {
                  background: crestMode ? 'var(--oc-switcher-bg)' : 'var(--oc-orb)',
                  border: '1px solid var(--oc-border)',
                  color: 'var(--oc-text)',
                }
        }
      >
        {v5Title ? (
          <>
            <span
              data-testid="active-board-title"
              className="text-[18px] font-semibold truncate leading-tight tracking-[-0.6px]"
            >
              {activeBoard ? activeBoard.name : 'Untitled board'}
            </span>
            <span
              className="text-[18px] leading-none shrink-0"
              style={{ color: 'var(--oc-text-subtle)' }}
              aria-hidden="true"
            >
              ···
            </span>
          </>
        ) : crestMode ? (
          <span className="min-w-0 flex flex-col gap-0.5">
            <span
              data-testid="active-board-title"
              className="text-[12.5px] font-semibold truncate leading-tight tracking-[-0.01em]"
            >
              {activeBoard ? activeBoard.name : 'No board selected'}
            </span>
            {typeof screenCount === 'number' && (
              <span
                className="oc-font-mono tabular-nums text-[10.5px] leading-tight"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                {screenCount} {screenCount === 1 ? 'screen' : 'screens'}
              </span>
            )}
          </span>
        ) : (
          <span
            data-testid="active-board-title"
            className={`${compact ? 'text-[12.5px] font-semibold' : 'text-[12px] font-medium'} truncate tracking-[-0.01em]`}
          >
            {activeBoard ? activeBoard.name : 'No board selected'}
          </span>
        )}
        {!v5Title && (
          <ChevronDown className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-text-muted)' }} />
        )}
      </button>

      {dropdownNode}
    </div>
  );
}
