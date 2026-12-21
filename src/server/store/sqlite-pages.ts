import { randomUUID } from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import {
  type BoardPage,
  type CreateBoardPageInput,
  StoreError,
  type UpdateBoardPageInput,
} from '../../shared/types.js';
import {
  normalizeFlowStartPositions,
  syncLegacyPrototypeStartFromFlowStarts,
} from './sqlite-flow-starts.js';
import { type BoardPageRow, mapBoardPage } from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import { validateNonEmpty, validatePageName, validatePagePosition } from './store-validators.js';

/**
 * Resolves a board's target `page_id` inside an active transaction.
 * When `requestedPageId` is provided, verifies it exists in the same workspace and belongs to `boardId`.
 * When omitted, returns the board's first page (creating `Page 1` defensively if missing).
 */
export function resolveBoardPageId(
  db: DatabaseSyncType,
  boardId: string,
  boardWorkspaceId: string,
  requestedPageId: string | undefined,
  ts: string,
): string {
  if (requestedPageId !== undefined) {
    const trimmed = validateNonEmpty(requestedPageId, 'pageId');
    const row = db
      .prepare(
        `SELECT bp.id, bp.board_id, b.workspace_id
         FROM board_pages bp
         JOIN boards b ON b.id = bp.board_id
         WHERE bp.id = ?`,
      )
      .get(trimmed) as { id: string; board_id: string; workspace_id: string } | undefined;
    if (!row || row.workspace_id !== boardWorkspaceId) {
      throw new StoreError('NOT_FOUND', `Page not found: ${trimmed}`);
    }
    if (row.board_id !== boardId) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `Page ${trimmed} does not belong to board ${boardId}`,
      );
    }
    return row.id;
  }

  const first = db
    .prepare(
      `SELECT id FROM board_pages
       WHERE board_id = ?
       ORDER BY position ASC, created_at ASC, rowid ASC
       LIMIT 1`,
    )
    .get(boardId) as { id: string } | undefined;
  if (first) {
    return first.id;
  }

  const createdId = randomUUID();
  db.prepare(
    `INSERT INTO board_pages (id, board_id, name, position, created_at, updated_at)
     VALUES (?, ?, 'Page 1', 0, ?, ?)`,
  ).run(createdId, boardId, ts, ts);
  return createdId;
}

export function createPagesOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async listBoardPages(boardId: string): Promise<BoardPage[]> {
      const rows = db
        .prepare(
          `SELECT * FROM board_pages
           WHERE board_id = ?
           ORDER BY position ASC, created_at ASC, rowid ASC`,
        )
        .all(boardId) as unknown as BoardPageRow[];
      return rows.map(mapBoardPage);
    },

    async getBoardPage(pageId: string): Promise<BoardPage | null> {
      const row = db.prepare('SELECT * FROM board_pages WHERE id = ?').get(pageId) as
        | BoardPageRow
        | undefined;
      return row ? mapBoardPage(row) : null;
    },

    async createBoardPage(input: CreateBoardPageInput): Promise<BoardPage> {
      const name = validatePageName(input.name);
      const explicitPosition =
        input.position !== undefined ? validatePagePosition(input.position) : null;
      const id = randomUUID();
      const ts = nowIso();

      const page = withTransaction(() => {
        const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(input.boardId) as
          | { id: string }
          | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }

        const position =
          explicitPosition !== null
            ? explicitPosition
            : (() => {
                const maxRow = db
                  .prepare('SELECT MAX(position) AS max_pos FROM board_pages WHERE board_id = ?')
                  .get(input.boardId) as { max_pos: number | null };
                return maxRow.max_pos !== null ? Number(maxRow.max_pos) + 1 : 0;
              })();

        db.prepare(
          `INSERT INTO board_pages (id, board_id, name, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(id, input.boardId, name, position, ts, ts);
        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, input.boardId);

        const row = db
          .prepare('SELECT * FROM board_pages WHERE id = ?')
          .get(id) as unknown as BoardPageRow;
        return mapBoardPage(row);
      });

      emit('page:created', page.boardId, page.id, ts);
      return page;
    },

    async updateBoardPage(pageId: string, input: UpdateBoardPageInput): Promise<BoardPage> {
      const ts = nowIso();
      const page = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM board_pages WHERE id = ?').get(pageId) as
          | BoardPageRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Page not found: ${pageId}`);
        }
        const name = input.name !== undefined ? validatePageName(input.name) : existing.name;
        const position =
          input.position !== undefined
            ? validatePagePosition(input.position)
            : Number(existing.position);

        db.prepare(
          `UPDATE board_pages
           SET name = ?, position = ?, updated_at = ?
           WHERE id = ?`,
        ).run(name, position, ts, pageId);
        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, existing.board_id);

        const row = db
          .prepare('SELECT * FROM board_pages WHERE id = ?')
          .get(pageId) as unknown as BoardPageRow;
        return mapBoardPage(row);
      });

      emit('page:updated', page.boardId, page.id, ts);
      return page;
    },

    async reorderBoardPages(boardId: string, pageIds: string[]): Promise<BoardPage[]> {
      if (!Array.isArray(pageIds) || pageIds.length === 0) {
        throw new StoreError('VALIDATION_ERROR', 'pageIds must be a non-empty array of page IDs');
      }
      const trimmedIds = pageIds.map((id) => validateNonEmpty(id, 'pageIds[]'));
      const uniqueIds = new Set(trimmedIds);
      if (uniqueIds.size !== trimmedIds.length) {
        throw new StoreError('VALIDATION_ERROR', 'pageIds must not contain duplicate IDs');
      }

      const ts = nowIso();
      const ordered = withTransaction(() => {
        const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
          | { id: string }
          | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }

        const existingRows = db
          .prepare('SELECT id FROM board_pages WHERE board_id = ?')
          .all(boardId) as Array<{ id: string }>;
        if (existingRows.length !== trimmedIds.length) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `pageIds must include every page on board ${boardId}`,
          );
        }
        const existingSet = new Set(existingRows.map((r) => r.id));
        for (const id of trimmedIds) {
          if (!existingSet.has(id)) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Page ${id} does not belong to board ${boardId}`,
            );
          }
        }

        const updateStmt = db.prepare(
          'UPDATE board_pages SET position = ?, updated_at = ? WHERE id = ?',
        );
        for (let idx = 0; idx < trimmedIds.length; idx += 1) {
          updateStmt.run(idx, ts, trimmedIds[idx]!);
        }
        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, boardId);

        const rows = db
          .prepare(
            `SELECT * FROM board_pages
             WHERE board_id = ?
             ORDER BY position ASC, created_at ASC, rowid ASC`,
          )
          .all(boardId) as unknown as BoardPageRow[];
        return rows.map(mapBoardPage);
      });

      emit('page:updated', boardId, ordered[0]!.id, ts);
      return ordered;
    },

    async deleteBoardPage(pageId: string): Promise<void> {
      const ts = nowIso();
      const { boardId, clearedBoardRef, deletedFlowStartIds } = withTransaction(() => {
        const existing = db
          .prepare('SELECT id, board_id FROM board_pages WHERE id = ?')
          .get(pageId) as { id: string; board_id: string } | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Page not found: ${pageId}`);
        }

        const countRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM board_pages WHERE board_id = ?')
          .get(existing.board_id) as { cnt: number };
        if (Number(countRow.cnt) <= 1) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'Cannot delete the last remaining page on a board',
          );
        }

        const flowStartRows = db
          .prepare(
            `SELECT bfs.id FROM board_flow_starts bfs
             INNER JOIN artboards a ON a.id = bfs.artboard_id
             WHERE a.page_id = ?`,
          )
          .all(pageId) as Array<{ id: string }>;

        const clearDecidedRes = db
          .prepare(
            `UPDATE boards
             SET decided_artboard_id = NULL, updated_at = ?
             WHERE id = ? AND decided_artboard_id IN (SELECT id FROM artboards WHERE page_id = ?)`,
          )
          .run(ts, existing.board_id, pageId);
        const clearStartRes = db
          .prepare(
            `UPDATE boards
             SET prototype_start_artboard_id = NULL, updated_at = ?
             WHERE id = ? AND prototype_start_artboard_id IN (SELECT id FROM artboards WHERE page_id = ?)`,
          )
          .run(ts, existing.board_id, pageId);

        db.prepare('DELETE FROM board_pages WHERE id = ?').run(pageId);

        normalizeFlowStartPositions(db, existing.board_id);
        const syncedStart = syncLegacyPrototypeStartFromFlowStarts(db, existing.board_id, ts);

        // Normalize remaining page positions to 0..N-1
        const remaining = db
          .prepare(
            `SELECT id FROM board_pages
             WHERE board_id = ?
             ORDER BY position ASC, created_at ASC, rowid ASC`,
          )
          .all(existing.board_id) as Array<{ id: string }>;
        const renumStmt = db.prepare('UPDATE board_pages SET position = ? WHERE id = ?');
        for (let idx = 0; idx < remaining.length; idx += 1) {
          renumStmt.run(idx, remaining[idx]!.id);
        }

        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, existing.board_id);

        return {
          boardId: existing.board_id,
          clearedBoardRef:
            Number(clearDecidedRes.changes) > 0 || Number(clearStartRes.changes) > 0 || syncedStart,
          deletedFlowStartIds: flowStartRows.map((r) => r.id),
        };
      });

      emit('page:deleted', boardId, pageId, ts);
      for (const flowStartId of deletedFlowStartIds) {
        emit('flow-start:deleted', boardId, flowStartId, ts);
      }
      if (clearedBoardRef) {
        emit('board:changed', boardId, boardId, ts);
      }
    },
  };
}
