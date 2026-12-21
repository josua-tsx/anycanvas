import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  type BoardNote,
  DEFAULT_NOTE_HEIGHT,
  DEFAULT_NOTE_WIDTH,
  MIN_NOTE_HEIGHT,
  MIN_NOTE_WIDTH,
  type UpdateBoardNoteInput,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import type { BoardMeta } from '../lib/board-meta.js';
import { allocateHistoryEntryId, type HistoryCommand, snapshotBoardNote } from '../lib/history.js';

export interface UseBoardNotesOptions {
  activeBoardId: string | null;
  activePageIdRef?: MutableRefObject<string | null>;
  loadedBoardId: string | null;
  notes: BoardNote[];
  setNotes: Dispatch<SetStateAction<BoardNote[]>>;
  boardMeta: BoardMeta;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  showToast: (
    text: string,
    opts?: { undoHistoryEntryId?: number; variant?: 'success' | 'info' | 'error' },
  ) => void;
  zoomRef: MutableRefObject<number>;
}

export type NoteResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

function upsertNotes(prev: BoardNote[], incoming: BoardNote[]): BoardNote[] {
  const next = [...prev];
  for (const item of incoming) {
    const idx = next.findIndex((n) => n.id === item.id);
    if (idx >= 0) {
      next[idx] = item;
    } else {
      next.push(item);
    }
  }
  return next;
}

export function useBoardNotes({
  activeBoardId,
  activePageIdRef,
  loadedBoardId,
  notes,
  setNotes,
  boardMeta,
  updateBoardMeta,
  recordHistory,
  showToast,
  zoomRef,
}: UseBoardNotesOptions) {
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [resizingNoteId, setResizingNoteId] = useState<string | null>(null);
  const migratedBoardsRef = useRef<Set<string>>(new Set());
  const notesRef = useRef<BoardNote[]>(notes);
  notesRef.current = notes;
  const activeBoardIdRef = useRef<string | null>(activeBoardId);
  activeBoardIdRef.current = activeBoardId;
  const pointerCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
    };
  }, []);

  // One-time non-destructive migration of legacy localStorage textNotes -> SQLite board_notes
  useEffect(() => {
    if (!activeBoardId || loadedBoardId !== activeBoardId) return;
    if (migratedBoardsRef.current.has(activeBoardId)) return;
    if (boardMeta.textNotes.length === 0) return;

    const targetBoardId = activeBoardId;
    migratedBoardsRef.current.add(targetBoardId);
    const legacyNotes = [...boardMeta.textNotes];
    void (async () => {
      try {
        const created: BoardNote[] = [];
        for (const legacy of legacyNotes) {
          const note = await api.createBoardNote(targetBoardId, {
            title: '',
            body: legacy.text,
            x: legacy.x,
            y: legacy.y,
            width: DEFAULT_NOTE_WIDTH,
            height: DEFAULT_NOTE_HEIGHT,
            color: 'paper',
            fontSize: 'md',
          });
          created.push(note);
        }
        if (activeBoardIdRef.current !== targetBoardId) {
          return;
        }
        setNotes((prev) => upsertNotes(prev, created));
        updateBoardMeta((prev) => ({ ...prev, textNotes: [] }));
      } catch {
        migratedBoardsRef.current.delete(targetBoardId);
      }
    })();
  }, [activeBoardId, loadedBoardId, boardMeta.textNotes, setNotes, updateBoardMeta]);

  // Clear selection if selected note is deleted externally
  useEffect(() => {
    if (selectedNoteId && !notes.some((n) => n.id === selectedNoteId)) {
      setSelectedNoteId(null);
      setEditingNoteId(null);
    }
  }, [notes, selectedNoteId]);

  const createNoteAt = useCallback(
    async (worldX: number, worldY: number): Promise<BoardNote | null> => {
      if (!activeBoardId) return null;
      const entryId = allocateHistoryEntryId();
      try {
        const pageId = (activePageIdRef ? activePageIdRef.current : null) ?? undefined;
        const created = await api.createBoardNote(activeBoardId, {
          ...(pageId ? { pageId } : {}),
          title: '',
          body: '',
          x: Math.round(worldX),
          y: Math.round(worldY),
          width: DEFAULT_NOTE_WIDTH,
          height: DEFAULT_NOTE_HEIGHT,
          color: 'paper',
          fontSize: 'md',
        });
        setNotes((prev) => upsertNotes(prev, [created]));
        setSelectedNoteId(created.id);
        setEditingNoteId(created.id);
        recordHistory({
          type: 'note-create',
          label: 'Note',
          noteId: created.id,
          snapshot: snapshotBoardNote(created),
          entryId,
        });
        showToast('Added Note', { undoHistoryEntryId: entryId });
        return created;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to create note', {
          variant: 'error',
        });
        return null;
      }
    },
    [activeBoardId, activePageIdRef, recordHistory, setNotes, showToast],
  );

  const commitNotePatch = useCallback(
    async (
      noteId: string,
      patch: UpdateBoardNoteInput,
      historyLabel = 'Edit note',
      beforeSnapshot?: ReturnType<typeof snapshotBoardNote>,
    ) => {
      const existing = notesRef.current.find((n) => n.id === noteId);
      if (!existing && !beforeSnapshot) return;
      const before = beforeSnapshot ?? snapshotBoardNote(existing!);
      const optimistic: BoardNote = {
        ...(existing ?? {
          id: noteId,
          boardId: activeBoardId ?? '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          ...before,
        }),
        ...patch,
      };

      const changed =
        before.title !== optimistic.title ||
        before.body !== optimistic.body ||
        before.x !== optimistic.x ||
        before.y !== optimistic.y ||
        before.width !== optimistic.width ||
        before.height !== optimistic.height ||
        before.color !== optimistic.color ||
        before.fontSize !== optimistic.fontSize;

      if (!changed) return;

      setNotes((prev) => prev.map((n) => (n.id === noteId ? optimistic : n)));
      try {
        const updated = await api.updateBoardNote(noteId, patch);
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        const entryId = allocateHistoryEntryId();
        recordHistory({
          type: 'note-update',
          label: historyLabel,
          noteId: updated.id,
          before,
          after: snapshotBoardNote(updated),
          entryId,
        });
      } catch (err) {
        setNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, ...before } : n)));
        showToast(err instanceof Error ? err.message : 'Failed to update note', {
          variant: 'error',
        });
      }
    },
    [activeBoardId, recordHistory, setNotes, showToast],
  );

  const duplicateNote = useCallback(
    async (note: BoardNote) => {
      if (!activeBoardId) return;
      const entryId = allocateHistoryEntryId();
      try {
        const pageId =
          note.pageId ?? (activePageIdRef ? activePageIdRef.current : null) ?? undefined;
        const created = await api.createBoardNote(activeBoardId, {
          ...(pageId ? { pageId } : {}),
          title: note.title,
          body: note.body,
          x: Math.round(note.x + 28),
          y: Math.round(note.y + 28),
          width: note.width,
          height: note.height,
          color: note.color,
          fontSize: note.fontSize,
        });
        setNotes((prev) => upsertNotes(prev, [created]));
        setSelectedNoteId(created.id);
        recordHistory({
          type: 'note-create',
          label: 'Duplicate note',
          noteId: created.id,
          snapshot: snapshotBoardNote(created),
          entryId,
        });
        showToast('Duplicated Note', { undoHistoryEntryId: entryId });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to duplicate note', {
          variant: 'error',
        });
      }
    },
    [activeBoardId, activePageIdRef, recordHistory, setNotes, showToast],
  );

  const deleteNote = useCallback(
    async (note: BoardNote) => {
      const snapshot = snapshotBoardNote(note);
      const entryId = allocateHistoryEntryId();
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      if (selectedNoteId === note.id) setSelectedNoteId(null);
      if (editingNoteId === note.id) setEditingNoteId(null);
      try {
        await api.deleteBoardNote(note.id);
        recordHistory({
          type: 'note-delete',
          label: 'Delete note',
          noteId: note.id,
          snapshot,
          entryId,
        });
        showToast('Deleted Note', { undoHistoryEntryId: entryId });
      } catch (err) {
        setNotes((prev) => upsertNotes(prev, [note]));
        showToast(err instanceof Error ? err.message : 'Failed to delete note', {
          variant: 'error',
        });
      }
    },
    [editingNoteId, recordHistory, selectedNoteId, setNotes, showToast],
  );

  const startMoveNote = useCallback(
    (note: BoardNote, startEvent: React.PointerEvent) => {
      startEvent.stopPropagation();
      setSelectedNoteId(note.id);
      const startClientX = startEvent.clientX;
      const startClientY = startEvent.clientY;
      const before = snapshotBoardNote(note);
      let latestX = note.x;
      let latestY = note.y;
      let moved = false;

      const onMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - startClientX) / zoomRef.current;
        const dy = (ev.clientY - startClientY) / zoomRef.current;
        if (!moved && Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 6) {
          return;
        }
        moved = true;
        latestX = Math.round(before.x + dx);
        latestY = Math.round(before.y + dy);
        setNotes((prev) =>
          prev.map((n) => (n.id === note.id ? { ...n, x: latestX, y: latestY } : n)),
        );
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (pointerCleanupRef.current === cleanup) {
          pointerCleanupRef.current = null;
        }
      };

      const onUp = () => {
        cleanup();
        if (moved) {
          void commitNotePatch(note.id, { x: latestX, y: latestY }, 'Move note', before);
        }
      };

      pointerCleanupRef.current?.();
      pointerCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [commitNotePatch, setNotes, zoomRef],
  );

  const startResizeNote = useCallback(
    (note: BoardNote, corner: NoteResizeCorner, startEvent: React.PointerEvent) => {
      startEvent.stopPropagation();
      startEvent.preventDefault();
      setSelectedNoteId(note.id);
      setResizingNoteId(note.id);
      const startClientX = startEvent.clientX;
      const startClientY = startEvent.clientY;
      const before = snapshotBoardNote(note);
      let latest = { x: before.x, y: before.y, width: before.width, height: before.height };
      let resized = false;

      const onMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - startClientX) / zoomRef.current;
        const dy = (ev.clientY - startClientY) / zoomRef.current;
        if (!resized && Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) < 2) {
          return;
        }
        resized = true;
        let nextX = before.x;
        let nextY = before.y;
        let nextW = before.width;
        let nextH = before.height;

        if (corner === 'se' || corner === 'ne') {
          nextW = Math.max(MIN_NOTE_WIDTH, Math.round(before.width + dx));
        } else {
          const clampedW = Math.max(MIN_NOTE_WIDTH, Math.round(before.width - dx));
          nextX = Math.round(before.x + (before.width - clampedW));
          nextW = clampedW;
        }

        if (corner === 'se' || corner === 'sw') {
          nextH = Math.max(MIN_NOTE_HEIGHT, Math.round(before.height + dy));
        } else {
          const clampedH = Math.max(MIN_NOTE_HEIGHT, Math.round(before.height - dy));
          nextY = Math.round(before.y + (before.height - clampedH));
          nextH = clampedH;
        }

        latest = { x: nextX, y: nextY, width: nextW, height: nextH };
        setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, ...latest } : n)));
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setResizingNoteId(null);
        if (pointerCleanupRef.current === cleanup) {
          pointerCleanupRef.current = null;
        }
      };

      const onUp = () => {
        cleanup();
        if (resized) {
          void commitNotePatch(note.id, latest, 'Resize note', before);
        }
      };

      pointerCleanupRef.current?.();
      pointerCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [commitNotePatch, setNotes, zoomRef],
  );

  return {
    selectedNoteId,
    setSelectedNoteId,
    editingNoteId,
    setEditingNoteId,
    resizingNoteId,
    createNoteAt,
    commitNotePatch,
    duplicateNote,
    deleteNote,
    startMoveNote,
    startResizeNote,
  };
}
