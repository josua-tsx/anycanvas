import { randomUUID } from 'node:crypto';
import {
  type BoardNote,
  type CreateBoardNoteInput,
  DEFAULT_NOTE_HEIGHT,
  DEFAULT_NOTE_WIDTH,
  LOCAL_WORKSPACE_ID,
  StoreError,
  type UpdateBoardNoteInput,
} from '../../shared/types.js';
import { resolveBoardPageId } from './sqlite-pages.js';
import { type BoardNoteRow, mapBoardNote } from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import {
  validateFinite,
  validateNoteColor,
  validateNoteDimension,
  validateNoteFontSize,
  validateNoteText,
} from './store-validators.js';

export function createNotesOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async listBoardNotes(boardId: string): Promise<BoardNote[]> {
      const rows = db
        .prepare('SELECT * FROM board_notes WHERE board_id = ? ORDER BY created_at ASC, rowid ASC')
        .all(boardId) as unknown as BoardNoteRow[];
      return rows.map(mapBoardNote);
    },

    async getBoardNote(noteId: string): Promise<BoardNote | null> {
      const row = db.prepare('SELECT * FROM board_notes WHERE id = ?').get(noteId) as
        | BoardNoteRow
        | undefined;
      return row ? mapBoardNote(row) : null;
    },

    async createBoardNote(input: CreateBoardNoteInput): Promise<BoardNote> {
      const title = input.title !== undefined ? validateNoteText(input.title, 'title') : '';
      const body = input.body !== undefined ? validateNoteText(input.body, 'body') : '';
      const x = validateFinite(input.x, 'x');
      const y = validateFinite(input.y, 'y');
      const width =
        input.width !== undefined
          ? validateNoteDimension(input.width, 'width')
          : DEFAULT_NOTE_WIDTH;
      const height =
        input.height !== undefined
          ? validateNoteDimension(input.height, 'height')
          : DEFAULT_NOTE_HEIGHT;
      const color = input.color !== undefined ? validateNoteColor(input.color) : 'paper';
      const fontSize = input.fontSize !== undefined ? validateNoteFontSize(input.fontSize) : 'md';
      const id = randomUUID();
      const ts = nowIso();

      const note = withTransaction(() => {
        const board = db
          .prepare('SELECT id, workspace_id FROM boards WHERE id = ?')
          .get(input.boardId) as { id: string; workspace_id: string } | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }
        const pageId = resolveBoardPageId(
          db,
          input.boardId,
          board.workspace_id ?? LOCAL_WORKSPACE_ID,
          input.pageId,
          ts,
        );
        db.prepare(
          `INSERT INTO board_notes (
             id, board_id, page_id, title, body, x, y, width, height, color, font_size, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, input.boardId, pageId, title, body, x, y, width, height, color, fontSize, ts, ts);
        const row = db
          .prepare('SELECT * FROM board_notes WHERE id = ?')
          .get(id) as unknown as BoardNoteRow;
        return mapBoardNote(row);
      });

      emit('note:created', note.boardId, note.id, ts);
      return note;
    },

    async updateBoardNote(noteId: string, input: UpdateBoardNoteInput): Promise<BoardNote> {
      const ts = nowIso();
      const note = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM board_notes WHERE id = ?').get(noteId) as
          | BoardNoteRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Note not found: ${noteId}`);
        }
        const title =
          input.title !== undefined ? validateNoteText(input.title, 'title') : existing.title;
        const body =
          input.body !== undefined ? validateNoteText(input.body, 'body') : existing.body;
        const x = input.x !== undefined ? validateFinite(input.x, 'x') : existing.x;
        const y = input.y !== undefined ? validateFinite(input.y, 'y') : existing.y;
        const width =
          input.width !== undefined ? validateNoteDimension(input.width, 'width') : existing.width;
        const height =
          input.height !== undefined
            ? validateNoteDimension(input.height, 'height')
            : existing.height;
        const color = input.color !== undefined ? validateNoteColor(input.color) : existing.color;
        const fontSize =
          input.fontSize !== undefined ? validateNoteFontSize(input.fontSize) : existing.font_size;
        let nextPageId = existing.page_id ?? null;
        if (input.pageId !== undefined) {
          const boardRow = db
            .prepare('SELECT workspace_id FROM boards WHERE id = ?')
            .get(existing.board_id) as { workspace_id: string } | undefined;
          nextPageId = resolveBoardPageId(
            db,
            existing.board_id,
            boardRow?.workspace_id ?? LOCAL_WORKSPACE_ID,
            input.pageId,
            ts,
          );
        }

        db.prepare(
          `UPDATE board_notes
           SET page_id = ?, title = ?, body = ?, x = ?, y = ?, width = ?, height = ?, color = ?, font_size = ?, updated_at = ?
           WHERE id = ?`,
        ).run(nextPageId, title, body, x, y, width, height, color, fontSize, ts, noteId);

        const row = db
          .prepare('SELECT * FROM board_notes WHERE id = ?')
          .get(noteId) as unknown as BoardNoteRow;
        return mapBoardNote(row);
      });

      emit('note:updated', note.boardId, note.id, ts);
      return note;
    },

    async deleteBoardNote(noteId: string): Promise<void> {
      const ts = nowIso();
      const deleted = withTransaction(() => {
        const existing = db
          .prepare('SELECT id, board_id FROM board_notes WHERE id = ?')
          .get(noteId) as { id: string; board_id: string } | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Note not found: ${noteId}`);
        }
        db.prepare('DELETE FROM board_notes WHERE id = ?').run(noteId);
        return existing;
      });

      emit('note:deleted', deleted.board_id, deleted.id, ts);
    },
  };
}
