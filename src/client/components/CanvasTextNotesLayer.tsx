import { Trash2 } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { type CanvasTextNote, TEXT_NOTE_COLORS } from '../lib/board-meta.js';

export interface CanvasTextNotesLayerProps {
  notes: CanvasTextNote[];
  invZoom: number;
  selectedTextNoteId: string | null;
  editingTextNoteId: string | null;
  onPointerDownNote: (note: CanvasTextNote, e: ReactPointerEvent<HTMLDivElement>) => void;
  onBeginEditNote: (noteId: string) => void;
  onCancelEditNote: () => void;
  onCommitTextChange: (note: CanvasTextNote, nextText: string) => void;
  onChangeFontSize: (note: CanvasTextNote, fontSize: 16 | 24 | 36) => void;
  onChangeColor: (note: CanvasTextNote, color: string) => void;
  onDeleteNote: (noteId: string) => void;
}

export function CanvasTextNotesLayer({
  notes,
  invZoom,
  selectedTextNoteId,
  editingTextNoteId,
  onPointerDownNote,
  onBeginEditNote,
  onCancelEditNote,
  onCommitTextChange,
  onChangeFontSize,
  onChangeColor,
  onDeleteNote,
}: CanvasTextNotesLayerProps) {
  return (
    <>
      {notes.map((note) => {
        const isSelected = selectedTextNoteId === note.id;
        const isEditing = editingTextNoteId === note.id;

        return (
          <div
            key={note.id}
            data-text-note-id={note.id}
            data-testid={`canvas-text-note-${note.id}`}
            onPointerDown={(e) => onPointerDownNote(note, e)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onBeginEditNote(note.id);
            }}
            style={{
              left: `${note.x}px`,
              top: `${note.y}px`,
              minWidth: '90px',
              maxWidth: '520px',
            }}
            className={`absolute rounded-lg px-2.5 py-1.5 select-none ${
              isEditing ? 'cursor-text' : 'cursor-grab active:cursor-grabbing'
            }`}
          >
            {isSelected && !isEditing && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                style={{
                  transform: `scale(${invZoom})`,
                  transformOrigin: 'bottom left',
                  background: 'var(--oc-surface)',
                  border: '1px solid var(--oc-dock-line)',
                }}
                className="absolute -top-9 left-0 flex items-center gap-1 rounded-lg px-1.5 py-1 shadow-xl z-20"
              >
                {([16, 24, 36] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    aria-label={`Text size ${sz}`}
                    onClick={() => onChangeFontSize(note, sz)}
                    className="px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer transition-colors"
                    style={
                      note.fontSize === sz
                        ? { background: 'var(--oc-surface-2)', color: 'var(--oc-text)' }
                        : { color: 'var(--oc-text-muted)' }
                    }
                  >
                    {sz === 16 ? 'S' : sz === 24 ? 'M' : 'L'}
                  </button>
                ))}
                <span
                  className="w-px h-3.5 mx-0.5"
                  style={{ background: 'var(--oc-border-strong)' }}
                />
                {TEXT_NOTE_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    aria-label={`Text color ${col}`}
                    onClick={() => onChangeColor(note, col)}
                    className="w-3.5 h-3.5 rounded-full cursor-pointer"
                    style={{
                      background: col,
                      border: '1px solid var(--oc-border-strong)',
                      outline: note.color === col ? '2px solid var(--oc-text)' : 'none',
                    }}
                  />
                ))}
                <span
                  className="w-px h-3.5 mx-0.5"
                  style={{ background: 'var(--oc-border-strong)' }}
                />
                <button
                  type="button"
                  aria-label="Delete text note"
                  onClick={() => onDeleteNote(note.id)}
                  className="p-0.5 text-rose-400 hover:text-rose-200 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {isEditing ? (
              <textarea
                autoFocus
                defaultValue={note.text}
                rows={Math.max(1, note.text.split('\n').length)}
                onPointerDown={(e) => e.stopPropagation()}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => onCommitTextChange(note, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    onCancelEditNote();
                  } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
                style={{
                  fontSize: `${note.fontSize}px`,
                  lineHeight: 1.25,
                  color: note.color,
                  minWidth: '160px',
                }}
                className="bg-black/50 border border-[var(--oc-accent)] rounded-md px-2 py-1 font-medium focus:outline-none resize"
              />
            ) : (
              <div
                style={{
                  fontSize: `${note.fontSize}px`,
                  lineHeight: 1.25,
                  color: note.color,
                  outline: isSelected
                    ? `${Math.max(1.5, 1.5 * invZoom)}px solid var(--oc-accent)`
                    : 'none',
                  outlineOffset: '3px',
                }}
                className="whitespace-pre-wrap font-medium rounded-sm"
              >
                {note.text}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
