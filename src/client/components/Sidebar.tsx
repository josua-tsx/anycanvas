import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type { Board } from '../../shared/types.js';

export interface SidebarProps {
  boards: Board[];
  activeBoardId: string | null;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (name: string) => Promise<void>;
  onRenameBoard: (boardId: string, name: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
}

function boardInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed[0]!.toUpperCase() : '?';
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
      className="w-12 shrink-0 flex flex-col items-center py-3 gap-2 h-full relative"
      style={{ background: 'var(--oc-rail)', borderRight: '1px solid var(--oc-rail-line)' }}
    >
      <span className="w-2.5 h-2.5 mb-1" style={{ background: 'var(--oc-brand)' }} />

      <form onSubmit={handleCreate} className="flex flex-col items-center gap-1 px-1 w-full">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="+"
          aria-label="New board name"
          className="w-9 rounded-sm bg-transparent border border-[#3a322c] px-0.5 py-0.5 text-[9px] text-center text-[#ece7df] placeholder-[#8a847c] focus:outline-none"
        />
        <button
          type="submit"
          disabled={creating || !newName.trim()}
          aria-label="Create board"
          className="w-7 h-7 rounded-sm flex items-center justify-center text-[#c4b8a8] disabled:opacity-40 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </form>

      <div className="flex-1 overflow-y-auto w-full flex flex-col items-center gap-1.5 py-1">
        {boards.map((board) => {
          const isActive = board.id === activeBoardId;
          const isEditing = editingBoardId === board.id;

          return (
            <div
              key={board.id}
              data-testid={`board-item-${board.id}`}
              className="group relative flex flex-col items-center"
            >
              {isEditing ? (
                <div className="absolute left-12 top-0 z-40 flex items-center gap-1 rounded-md px-1.5 py-1 oc-dock">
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
                    className="w-36 rounded bg-black/30 border border-[#3a322c] px-1.5 py-0.5 text-xs text-[#ece7df] focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Confirm rename board"
                    onClick={() => void submitRename(board.id)}
                    className="p-1 text-emerald-400 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Cancel rename board"
                    onClick={() => setEditingBoardId(null)}
                    className="p-1 text-[#8a847c] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : null}
              <button
                type="button"
                aria-label={board.name}
                onClick={() => onSelectBoard(board.id)}
                className="w-7 h-7 rounded-sm text-[10px] font-semibold cursor-pointer"
                style={
                  isActive
                    ? { background: 'var(--oc-brand)', color: '#1f1a16' }
                    : { color: '#c4b8a8' }
                }
              >
                {boardInitial(board.name)}
              </button>
              <button
                type="button"
                aria-label={`Rename ${board.name}`}
                onClick={() => startRename(board)}
                className="absolute -right-5 top-0 p-0.5 text-[#8a847c] opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label={`Delete ${board.name}`}
                onClick={() => void onDeleteBoard(board.id)}
                className="absolute -right-5 top-4 p-0.5 text-[#8a847c] opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" title="Workspace ready" />
    </aside>
  );
}
