import { randomUUID } from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import {
  type BoardFlowStart,
  type CreateBoardFlowStartInput,
  LOCAL_WORKSPACE_ID,
  MAX_FLOW_START_NAME_LENGTH,
  StoreError,
  type UpdateBoardFlowStartInput,
} from '../../shared/types.js';
import { type BoardFlowStartRow, mapBoardFlowStart } from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import {
  validateFlowStartName,
  validateFlowStartPosition,
  validateNonEmpty,
} from './store-validators.js';

function defaultFlowStartName(artboardTitle: string): string {
  const trimmed = artboardTitle.trim().slice(0, MAX_FLOW_START_NAME_LENGTH);
  return trimmed.length > 0 ? trimmed : 'Flow 1';
}

export function normalizeFlowStartPositions(db: DatabaseSyncType, boardId: string): void {
  const rows = db
    .prepare(
      `SELECT id FROM board_flow_starts
       WHERE board_id = ?
       ORDER BY position ASC, created_at ASC, rowid ASC`,
    )
    .all(boardId) as Array<{ id: string }>;
  const stmt = db.prepare('UPDATE board_flow_starts SET position = ? WHERE id = ?');
  for (let idx = 0; idx < rows.length; idx += 1) {
    stmt.run(idx, rows[idx]!.id);
  }
}

/**
 * Syncs legacy `boards.prototype_start_artboard_id` to the board's lowest-position flow start
 * (or `NULL` when none remain). Returns true if `boards.prototype_start_artboard_id` changed.
 */
export function syncLegacyPrototypeStartFromFlowStarts(
  db: DatabaseSyncType,
  boardId: string,
  ts: string,
): boolean {
  const first = db
    .prepare(
      `SELECT artboard_id FROM board_flow_starts
       WHERE board_id = ?
       ORDER BY position ASC, created_at ASC, rowid ASC
       LIMIT 1`,
    )
    .get(boardId) as { artboard_id: string } | undefined;
  const nextStartId = first?.artboard_id ?? null;
  const boardRow = db
    .prepare('SELECT prototype_start_artboard_id FROM boards WHERE id = ?')
    .get(boardId) as { prototype_start_artboard_id: string | null } | undefined;
  if (!boardRow || (boardRow.prototype_start_artboard_id ?? null) === nextStartId) {
    return false;
  }
  db.prepare('UPDATE boards SET prototype_start_artboard_id = ?, updated_at = ? WHERE id = ?').run(
    nextStartId,
    ts,
    boardId,
  );
  return true;
}

/**
 * Bidirectional sync helper for legacy `prototypeStartArtboardId` / `prototypeStartRef` writes.
 * Upserts a `board_flow_starts` row for `(boardId, artboardId)` and places it at position 0.
 */
export function upsertFlowStartFromLegacyPrototypeStart(
  db: DatabaseSyncType,
  boardId: string,
  artboardId: string,
  ts: string,
): string {
  const existing = db
    .prepare('SELECT id FROM board_flow_starts WHERE board_id = ? AND artboard_id = ?')
    .get(boardId, artboardId) as { id: string } | undefined;
  if (existing) {
    db.prepare('UPDATE board_flow_starts SET position = -1, updated_at = ? WHERE id = ?').run(
      ts,
      existing.id,
    );
    normalizeFlowStartPositions(db, boardId);
    return existing.id;
  }

  const artRow = db.prepare('SELECT title FROM artboards WHERE id = ?').get(artboardId) as
    | { title: string }
    | undefined;
  const id = randomUUID();
  const name = defaultFlowStartName(artRow?.title ?? '');
  db.prepare(
    `INSERT INTO board_flow_starts (id, board_id, artboard_id, name, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, -1, ?, ?)`,
  ).run(id, boardId, artboardId, name, ts, ts);
  normalizeFlowStartPositions(db, boardId);
  return id;
}

/**
 * Bidirectional sync helper when legacy `prototypeStartArtboardId` is explicitly set to `null`.
 * Deletes the `board_flow_starts` row matching `priorArtboardId` (if any) and returns its ID.
 */
export function deleteFlowStartForLegacyClear(
  db: DatabaseSyncType,
  boardId: string,
  priorArtboardId: string | null,
): string | null {
  if (!priorArtboardId) {
    return null;
  }
  const existing = db
    .prepare('SELECT id FROM board_flow_starts WHERE board_id = ? AND artboard_id = ?')
    .get(boardId, priorArtboardId) as { id: string } | undefined;
  if (!existing) {
    return null;
  }
  db.prepare('DELETE FROM board_flow_starts WHERE id = ?').run(existing.id);
  normalizeFlowStartPositions(db, boardId);
  return existing.id;
}

export function createFlowStartsOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async listBoardFlowStarts(boardId: string): Promise<BoardFlowStart[]> {
      const rows = db
        .prepare(
          `SELECT bfs.*, a.page_id AS artboard_page_id
           FROM board_flow_starts bfs
           INNER JOIN artboards a ON a.id = bfs.artboard_id
           WHERE bfs.board_id = ?
           ORDER BY bfs.position ASC, bfs.created_at ASC, bfs.rowid ASC`,
        )
        .all(boardId) as unknown as BoardFlowStartRow[];
      return rows.map(mapBoardFlowStart);
    },

    async getBoardFlowStart(flowStartId: string): Promise<BoardFlowStart | null> {
      const row = db
        .prepare(
          `SELECT bfs.*, a.page_id AS artboard_page_id
           FROM board_flow_starts bfs
           INNER JOIN artboards a ON a.id = bfs.artboard_id
           WHERE bfs.id = ?`,
        )
        .get(flowStartId) as BoardFlowStartRow | undefined;
      return row ? mapBoardFlowStart(row) : null;
    },

    async createBoardFlowStart(input: CreateBoardFlowStartInput): Promise<BoardFlowStart> {
      const artboardId = validateNonEmpty(input.artboardId, 'artboardId');
      const explicitName = input.name !== undefined ? validateFlowStartName(input.name) : undefined;
      const explicitPosition =
        input.position !== undefined ? validateFlowStartPosition(input.position) : null;
      const id = randomUUID();
      const ts = nowIso();

      const { flowStart, boardChanged } = withTransaction(() => {
        const board = db
          .prepare('SELECT id, workspace_id FROM boards WHERE id = ?')
          .get(input.boardId) as { id: string; workspace_id: string } | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }
        const boardWorkspaceId = board.workspace_id ?? LOCAL_WORKSPACE_ID;

        const art = db
          .prepare(
            `SELECT a.id, a.board_id, a.title, b.workspace_id
             FROM artboards a
             JOIN boards b ON b.id = a.board_id
             WHERE a.id = ?`,
          )
          .get(artboardId) as
          | { id: string; board_id: string; title: string; workspace_id: string }
          | undefined;
        if (!art || (art.workspace_id ?? LOCAL_WORKSPACE_ID) !== boardWorkspaceId) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
        }
        if (art.board_id !== input.boardId) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `Artboard ${artboardId} does not belong to board ${input.boardId}`,
          );
        }

        const dup = db
          .prepare('SELECT id FROM board_flow_starts WHERE board_id = ? AND artboard_id = ?')
          .get(input.boardId, artboardId) as { id: string } | undefined;
        if (dup) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `Artboard ${artboardId} is already a flow starting point on board ${input.boardId}`,
          );
        }

        const existingIds = (
          db
            .prepare(
              `SELECT id FROM board_flow_starts
               WHERE board_id = ?
               ORDER BY position ASC, created_at ASC, rowid ASC`,
            )
            .all(input.boardId) as Array<{ id: string }>
        ).map((r) => r.id);

        const targetIndex =
          explicitPosition !== null
            ? Math.min(explicitPosition, existingIds.length)
            : existingIds.length;
        const name = explicitName ?? defaultFlowStartName(art.title);

        db.prepare(
          `INSERT INTO board_flow_starts (id, board_id, artboard_id, name, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, input.boardId, artboardId, name, targetIndex, ts, ts);

        const nextOrder = [...existingIds];
        nextOrder.splice(targetIndex, 0, id);
        const posStmt = db.prepare('UPDATE board_flow_starts SET position = ? WHERE id = ?');
        for (let idx = 0; idx < nextOrder.length; idx += 1) {
          posStmt.run(idx, nextOrder[idx]!);
        }

        const didSyncBoard = syncLegacyPrototypeStartFromFlowStarts(db, input.boardId, ts);
        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, input.boardId);

        const row = db
          .prepare(
            `SELECT bfs.*, a.page_id AS artboard_page_id
             FROM board_flow_starts bfs
             INNER JOIN artboards a ON a.id = bfs.artboard_id
             WHERE bfs.id = ?`,
          )
          .get(id) as unknown as BoardFlowStartRow;
        return { flowStart: mapBoardFlowStart(row), boardChanged: didSyncBoard };
      });

      emit('flow-start:changed', flowStart.boardId, flowStart.id, ts);
      if (boardChanged) {
        emit('board:changed', flowStart.boardId, flowStart.boardId, ts);
      }
      return flowStart;
    },

    async updateBoardFlowStart(
      flowStartId: string,
      input: UpdateBoardFlowStartInput,
    ): Promise<BoardFlowStart> {
      const ts = nowIso();
      const { flowStart, boardChanged } = withTransaction(() => {
        const existing = db
          .prepare('SELECT * FROM board_flow_starts WHERE id = ?')
          .get(flowStartId) as BoardFlowStartRow | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Flow start not found: ${flowStartId}`);
        }

        const name = input.name !== undefined ? validateFlowStartName(input.name) : existing.name;
        const requestedPosition =
          input.position !== undefined ? validateFlowStartPosition(input.position) : null;

        db.prepare('UPDATE board_flow_starts SET name = ?, updated_at = ? WHERE id = ?').run(
          name,
          ts,
          flowStartId,
        );

        if (requestedPosition !== null) {
          const others = (
            db
              .prepare(
                `SELECT id FROM board_flow_starts
                 WHERE board_id = ? AND id != ?
                 ORDER BY position ASC, created_at ASC, rowid ASC`,
              )
              .all(existing.board_id, flowStartId) as Array<{ id: string }>
          ).map((r) => r.id);
          const clampedPos = Math.min(requestedPosition, others.length);
          others.splice(clampedPos, 0, flowStartId);
          const posStmt = db.prepare('UPDATE board_flow_starts SET position = ? WHERE id = ?');
          for (let idx = 0; idx < others.length; idx += 1) {
            posStmt.run(idx, others[idx]!);
          }
        }

        const didSyncBoard = syncLegacyPrototypeStartFromFlowStarts(db, existing.board_id, ts);
        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, existing.board_id);

        const row = db
          .prepare(
            `SELECT bfs.*, a.page_id AS artboard_page_id
             FROM board_flow_starts bfs
             INNER JOIN artboards a ON a.id = bfs.artboard_id
             WHERE bfs.id = ?`,
          )
          .get(flowStartId) as unknown as BoardFlowStartRow;
        return { flowStart: mapBoardFlowStart(row), boardChanged: didSyncBoard };
      });

      emit('flow-start:changed', flowStart.boardId, flowStart.id, ts);
      if (boardChanged) {
        emit('board:changed', flowStart.boardId, flowStart.boardId, ts);
      }
      return flowStart;
    },

    async deleteBoardFlowStart(flowStartId: string): Promise<void> {
      const ts = nowIso();
      const { boardId, boardChanged } = withTransaction(() => {
        const existing = db
          .prepare('SELECT id, board_id FROM board_flow_starts WHERE id = ?')
          .get(flowStartId) as { id: string; board_id: string } | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Flow start not found: ${flowStartId}`);
        }
        db.prepare('DELETE FROM board_flow_starts WHERE id = ?').run(flowStartId);
        normalizeFlowStartPositions(db, existing.board_id);
        const didSyncBoard = syncLegacyPrototypeStartFromFlowStarts(db, existing.board_id, ts);
        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, existing.board_id);
        return { boardId: existing.board_id, boardChanged: didSyncBoard };
      });

      emit('flow-start:deleted', boardId, flowStartId, ts);
      if (boardChanged) {
        emit('board:changed', boardId, boardId, ts);
      }
    },
  };
}
