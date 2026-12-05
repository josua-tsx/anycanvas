import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Board } from '../../shared/types.js';

export interface SidebarProps {
  boards: Board[];
  activeBoardId: string | null;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
}

export function Sidebar({
  boards,
  activeBoardId,
  onSelectBoard,
  onCreateBoard,
  onRenameBoard,
  onDeleteBoard,
}: SidebarProps) {
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingBoardId, setEditingBoardId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || creating) {
      return;
    }
    setCreating(true);
    try {
      await onCreateBoard(trimmed);
      setNewName('');
    } finally {
      setCreating(false);
    }
  };

  const startRename = (board: Board) => {
    setEditingBoardId(board.id);
    setEditValue(board.name);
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

  return (
    <aside
      data-testid="boards-sidebar"
      className="w-64 shrink-0 border-r border-slate-800 bg-slate-900/95 flex flex-col h-full"
    >
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <div>
          <h1 className="text-sm font-semibold tracking-tight text-slate-100">Open Canvas</h1>
          <p className="text-[11px] text-slate-400">Local MCP Workspace</p>
        </div>
      </div>

      <form onSubmit={handleCreate} className="p-3 border-b border-slate-800 flex gap-1.5">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New board name..."
          aria-label="New board name"
          className="flex-1 min-w-0 rounded-md bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
        />
        <button
          type="submit"
          disabled={creating || !newName.trim()}
          aria-label="Create board"
          className="inline-flex items-center gap-1 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-2.5 py-1.5 text-xs font-medium text-white cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Add
        </button>
      </form>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {boards.length === 0 ? (
          <p className="px-2 py-4 text-xs text-slate-500 text-center">No boards yet</p>
        ) : (
          boards.map((board) => {
            const isActive = board.id === activeBoardId;
            const isEditing = editingBoardId === board.id;

            return (
              <div
                key={board.id}
                data-testid={`board-item-${board.id}`}
                className={`group flex items-center gap-1 rounded-md px-2 py-1.5 text-xs transition-colors ${
                  isActive
                    ? 'bg-indigo-600/20 text-indigo-200 border border-indigo-500/40'
                    : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
                }`}
              >
                {isEditing ? (
                  <div className="flex-1 flex items-center gap-1 min-w-0">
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
                      className="flex-1 min-w-0 rounded bg-slate-950 border border-indigo-500 px-1.5 py-0.5 text-xs text-slate-100 focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Confirm rename board"
                      onClick={() => void submitRename(board.id)}
                      className="p-1 text-emerald-400 hover:text-emerald-300 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel rename board"
                      onClick={() => setEditingBoardId(null)}
                      className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onSelectBoard(board.id)}
                      className="flex-1 text-left truncate py-0.5 font-medium cursor-pointer"
                    >
                      {board.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`Rename ${board.name}`}
                      onClick={() => startRename(board)}
                      className="p-1 text-slate-400 hover:text-slate-100 opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${board.name}`}
                      onClick={() => void onDeleteBoard(board.id)}
                      className="p-1 text-slate-400 hover:text-rose-400 opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
