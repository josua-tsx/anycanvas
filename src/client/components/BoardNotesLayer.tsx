import { Copy, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  BoardNote,
  NoteColor,
  NoteFontSize,
  UpdateBoardNoteInput,
} from '../../shared/types.js';
import type { NoteResizeCorner } from '../hooks/useBoardNotes.js';

export interface BoardNotesLayerProps {
  notes: BoardNote[];
  selectedNoteId: string | null;
  editingNoteId: string | null;
  resizingNoteId: string | null;
  onSelectNote: (noteId: string) => void;
  onStartEditNote: (noteId: string) => void;
  onStopEditNote: () => void;
  onCommitPatch: (noteId: string, patch: UpdateBoardNoteInput, label?: string) => Promise<void>;
  onDuplicateNote: (note: BoardNote) => Promise<void>;
  onDeleteNote: (note: BoardNote) => Promise<void>;
  onStartMoveNote: (note: BoardNote, e: React.PointerEvent) => void;
  onStartResizeNote: (note: BoardNote, corner: NoteResizeCorner, e: React.PointerEvent) => void;
}

const NOTE_SWATCHES: Array<{ id: NoteColor; label: string; bgVar: string }> = [
  { id: 'paper', label: 'Cloud White', bgVar: 'var(--oc-note-paper)' },
  { id: 'cream', label: 'Warm Paper', bgVar: 'var(--oc-note-cream)' },
  { id: 'sky', label: 'Sky Wash', bgVar: 'var(--oc-note-sky)' },
  { id: 'mint', label: 'Mint Note', bgVar: 'var(--oc-note-mint)' },
];

const FONT_SIZES: Array<{
  id: NoteFontSize;
  label: string;
  bodyClass: string;
  titleClass: string;
}> = [
  { id: 'sm', label: 'S', bodyClass: 'text-[12px] leading-[1.45]', titleClass: 'text-[13px]' },
  { id: 'md', label: 'M', bodyClass: 'text-[13.5px] leading-[1.5]', titleClass: 'text-[14.5px]' },
  { id: 'lg', label: 'L', bodyClass: 'text-[15px] leading-[1.55]', titleClass: 'text-[16px]' },
];

const CORNERS: Array<{ id: NoteResizeCorner; posClass: string; cursorClass: string }> = [
  { id: 'nw', posClass: '-top-1.5 -left-1.5', cursorClass: 'cursor-nwse-resize' },
  { id: 'ne', posClass: '-top-1.5 -right-1.5', cursorClass: 'cursor-nesw-resize' },
  { id: 'sw', posClass: '-bottom-1.5 -left-1.5', cursorClass: 'cursor-nesw-resize' },
  { id: 'se', posClass: '-bottom-1.5 -right-1.5', cursorClass: 'cursor-nwse-resize' },
];

function NoteCard({
  note,
  selected,
  editing,
  resizing,
  onSelectNote,
  onStartEditNote,
  onStopEditNote,
  onCommitPatch,
  onDuplicateNote,
  onDeleteNote,
  onStartMoveNote,
  onStartResizeNote,
}: {
  note: BoardNote;
  selected: boolean;
  editing: boolean;
  resizing: boolean;
  onSelectNote: (noteId: string) => void;
  onStartEditNote: (noteId: string) => void;
  onStopEditNote: () => void;
  onCommitPatch: (noteId: string, patch: UpdateBoardNoteInput, label?: string) => Promise<void>;
  onDuplicateNote: (note: BoardNote) => Promise<void>;
  onDeleteNote: (note: BoardNote) => Promise<void>;
  onStartMoveNote: (note: BoardNote, e: React.PointerEvent) => void;
  onStartResizeNote: (note: BoardNote, corner: NoteResizeCorner, e: React.PointerEvent) => void;
}) {
  const [draftTitle, setDraftTitle] = useState(note.title);
  const [draftBody, setDraftBody] = useState(note.body);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const prevEditingRef = useRef(false);
  const lastClickRef = useRef<{ time: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const wasEditing = prevEditingRef.current;
    prevEditingRef.current = editing;
    if (!editing) {
      setDraftTitle(note.title);
      setDraftBody(note.body);
      return;
    }
    if (!wasEditing) {
      const focusEditor = () => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      };
      focusEditor();
      const raf = window.requestAnimationFrame(() => {
        if (
          document.activeElement !== textareaRef.current &&
          document.activeElement !== titleInputRef.current
        ) {
          focusEditor();
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [editing, note.title, note.body]);

  const swatch = NOTE_SWATCHES.find((s) => s.id === note.color) ?? NOTE_SWATCHES[0]!;
  const sizeSpec = FONT_SIZES.find((s) => s.id === note.fontSize) ?? FONT_SIZES[1]!;

  const commitDraft = () => {
    void onCommitPatch(note.id, { title: draftTitle, body: draftBody }, 'Edit note');
    onStopEditNote();
  };

  return (
    <div
      data-text-note-id={note.id}
      data-testid={`board-note-${note.id}`}
      onPointerDown={(e) => {
        if (editing) {
          e.stopPropagation();
          return;
        }
        onStartMoveNote(note, e);
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (editing) {
          return;
        }
        const now = e.timeStamp;
        const prev = lastClickRef.current;
        const isRapidRepeat =
          prev !== null &&
          now - prev.time <= 450 &&
          Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= 16;
        if (e.detail >= 2 || isRapidRepeat) {
          lastClickRef.current = null;
          onSelectNote(note.id);
          onStartEditNote(note.id);
          return;
        }
        lastClickRef.current = { time: now, x: e.clientX, y: e.clientY };
        onSelectNote(note.id);
      }}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        lastClickRef.current = null;
        onSelectNote(note.id);
        onStartEditNote(note.id);
      }}
      className="pointer-events-auto absolute rounded-[20px] px-[22px] pt-5 pb-4 flex flex-col gap-2 transition-shadow select-none"
      style={{
        left: note.x,
        top: note.y,
        width: note.width,
        height: note.height,
        background: swatch.bgVar,
        color: 'var(--oc-text)',
        border: selected ? '2px solid var(--oc-brand)' : '1px solid var(--oc-border-strong)',
        boxShadow: selected
          ? '0 0 0 4px var(--oc-accent-soft), var(--oc-shadow-lg)'
          : 'var(--oc-shadow)',
      }}
    >
      {/* Floating Liquid Glass Toolbar when selected */}
      {selected && (
        <div
          data-testid={`note-toolbar-${note.id}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="oc-glass-pill oc-pop-in absolute -top-[46px] left-0 h-[38px] px-2.5 rounded-full flex items-center gap-1.5 z-30 whitespace-nowrap"
        >
          <div className="flex items-center gap-1.5 pr-1">
            {NOTE_SWATCHES.map((s) => (
              <button
                key={s.id}
                type="button"
                data-testid={`note-swatch-${note.id}-${s.id}`}
                aria-label={s.label}
                title={s.label}
                onClick={() => void onCommitPatch(note.id, { color: s.id }, 'Note tint')}
                className="w-5 h-5 rounded-full cursor-pointer transition-transform hover:scale-110"
                style={{
                  background: s.bgVar,
                  border:
                    note.color === s.id
                      ? '2px solid var(--oc-brand)'
                      : '1px solid var(--oc-border-strong)',
                }}
              />
            ))}
          </div>

          <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />

          <div className="flex items-center gap-0.5">
            {FONT_SIZES.map((sz) => (
              <button
                key={sz.id}
                type="button"
                data-testid={`note-fontsize-${note.id}-${sz.id}`}
                onClick={() => void onCommitPatch(note.id, { fontSize: sz.id }, 'Note size')}
                className="h-6 px-2 rounded-full text-[11px] font-semibold cursor-pointer"
                style={{
                  background: note.fontSize === sz.id ? 'var(--oc-accent-soft)' : 'transparent',
                  color: note.fontSize === sz.id ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                }}
              >
                {sz.label}
              </button>
            ))}
          </div>

          <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />

          <button
            type="button"
            data-testid={`note-duplicate-${note.id}`}
            aria-label="Duplicate note"
            title="Duplicate note"
            onClick={() => void onDuplicateNote(note)}
            className="w-6 h-6 rounded-full inline-flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid={`note-delete-${note.id}`}
            aria-label="Delete note"
            title="Delete note"
            onClick={() => void onDeleteNote(note)}
            className="w-6 h-6 rounded-full inline-flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--oc-danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Corner rounded-square resize handles */}
      {selected &&
        CORNERS.map((c) => (
          <div
            key={c.id}
            data-testid={`note-resize-handle-${note.id}-${c.id}`}
            onPointerDown={(e) => onStartResizeNote(note, c.id, e)}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`absolute w-2.5 h-2.5 rounded-[3px] z-20 shadow-sm ${c.posClass} ${c.cursorClass}`}
            style={{
              background: 'var(--oc-surface)',
              border: '2px solid var(--oc-brand)',
            }}
          />
        ))}

      {/* Live tabular W x H px solid-sky pill badge */}
      {(selected || resizing) && (
        <div
          data-testid={`note-size-badge-${note.id}`}
          className="oc-sky-cta absolute -bottom-8 left-1/2 -translate-x-1/2 h-6 px-2.5 rounded-full flex items-center oc-font-mono text-[10.5px] font-semibold tabular-nums whitespace-nowrap pointer-events-none"
        >
          {Math.round(note.width)} × {Math.round(note.height)} px
        </div>
      )}

      {/* Quiet Note Kicker */}
      <div
        className="flex items-center justify-between gap-2 text-[9.5px] oc-font-mono font-semibold uppercase tracking-[0.06em] shrink-0"
        style={{ color: 'var(--oc-text-subtle)' }}
      >
        <span>Note · SQLite</span>
        <span>{swatch.label}</span>
      </div>

      {editing ? (
        <div
          className="flex-1 min-h-0 flex flex-col gap-1.5 select-text"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              commitDraft();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
              e.preventDefault();
              e.stopPropagation();
              commitDraft();
            }
          }}
        >
          <input
            ref={titleInputRef}
            type="text"
            data-testid={`note-title-input-${note.id}`}
            value={draftTitle}
            placeholder="Note title..."
            onChange={(e) => setDraftTitle(e.target.value)}
            className={`w-full bg-transparent outline-none font-bold tracking-[-0.015em] ${sizeSpec.titleClass}`}
            style={{ color: 'var(--oc-text)' }}
          />
          <textarea
            ref={textareaRef}
            data-testid={`note-body-input-${note.id}`}
            autoFocus
            value={draftBody}
            placeholder="Write design rationale, copy notes, or agent instructions..."
            onChange={(e) => setDraftBody(e.target.value)}
            className={`flex-1 min-h-0 w-full bg-transparent outline-none resize-none ${sizeSpec.bodyClass}`}
            style={{ color: 'var(--oc-text)' }}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
          {note.title && (
            <div className={`font-bold tracking-[-0.015em] truncate ${sizeSpec.titleClass}`}>
              {note.title}
            </div>
          )}
          <div
            className={`flex-1 whitespace-pre-wrap break-words overflow-hidden ${sizeSpec.bodyClass}`}
            style={{ color: note.body ? 'var(--oc-text-muted)' : 'var(--oc-text-subtle)' }}
          >
            {note.body || (note.title ? '' : 'Double-click to write a note...')}
          </div>
        </div>
      )}

      {/* Subtle footer hairline */}
      <div
        className="pt-2 flex items-center justify-between text-[10px] oc-font-mono shrink-0"
        style={{ borderTop: '1px solid var(--oc-border)', color: 'var(--oc-text-subtle)' }}
      >
        <span>Agent context</span>
        <span>Saved</span>
      </div>
    </div>
  );
}

export function BoardNotesLayer({
  notes,
  selectedNoteId,
  editingNoteId,
  resizingNoteId,
  onSelectNote,
  onStartEditNote,
  onStopEditNote,
  onCommitPatch,
  onDuplicateNote,
  onDeleteNote,
  onStartMoveNote,
  onStartResizeNote,
}: BoardNotesLayerProps) {
  if (notes.length === 0) return null;

  return (
    <div data-testid="board-notes-layer" className="pointer-events-none absolute inset-0">
      {notes.map((note) => (
        <NoteCard
          key={note.id}
          note={note}
          selected={selectedNoteId === note.id}
          editing={editingNoteId === note.id}
          resizing={resizingNoteId === note.id}
          onSelectNote={onSelectNote}
          onStartEditNote={onStartEditNote}
          onStopEditNote={onStopEditNote}
          onCommitPatch={onCommitPatch}
          onDuplicateNote={onDuplicateNote}
          onDeleteNote={onDeleteNote}
          onStartMoveNote={onStartMoveNote}
          onStartResizeNote={onStartResizeNote}
        />
      ))}
    </div>
  );
}
