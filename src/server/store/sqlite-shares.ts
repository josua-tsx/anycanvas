import { randomBytes, randomUUID } from 'node:crypto';
import {
  type BoardShare,
  type ShareDefaultMode,
  StoreError,
  type UpdateBoardShareInput,
} from '../../shared/types.js';
import { type BoardShareRow, mapBoardShare } from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';

function validateShareDefaultMode(mode: unknown): ShareDefaultMode {
  if (mode !== 'canvas' && mode !== 'prototype') {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Invalid share defaultMode: ${String(mode)}. Expected 'canvas' or 'prototype'.`,
    );
  }
  return mode;
}

function generateShareToken(): string {
  return randomBytes(32).toString('base64url');
}

export function createShareOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, nowIso } = ctx;

  return {
    async getBoardShare(boardId: string): Promise<BoardShare | null> {
      const row = db
        .prepare('SELECT * FROM board_shares WHERE board_id = ?')
        .get(boardId) as unknown as BoardShareRow | undefined;
      return row ? mapBoardShare(row) : null;
    },

    async getBoardShareByToken(token: string): Promise<BoardShare | null> {
      const trimmed = token.trim();
      if (!trimmed) {
        return null;
      }
      const row = db
        .prepare('SELECT * FROM board_shares WHERE token = ?')
        .get(trimmed) as unknown as BoardShareRow | undefined;
      return row ? mapBoardShare(row) : null;
    },

    async upsertBoardShare(boardId: string, input: UpdateBoardShareInput): Promise<BoardShare> {
      if (input.defaultMode !== undefined) {
        validateShareDefaultMode(input.defaultMode);
      }
      if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
        throw new StoreError('VALIDATION_ERROR', 'enabled must be a boolean');
      }
      if (input.allowComments !== undefined && typeof input.allowComments !== 'boolean') {
        throw new StoreError('VALIDATION_ERROR', 'allowComments must be a boolean');
      }

      const ts = nowIso();
      return withTransaction(() => {
        const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
          | { id: string }
          | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }

        const existing = db
          .prepare('SELECT * FROM board_shares WHERE board_id = ?')
          .get(boardId) as unknown as BoardShareRow | undefined;

        if (!existing) {
          const id = randomUUID();
          const token = generateShareToken();
          const enabled = input.enabled ?? true;
          const defaultMode: ShareDefaultMode = input.defaultMode ?? 'canvas';
          const allowComments = input.allowComments ?? false;

          db.prepare(
            `INSERT INTO board_shares (
               id, board_id, token, enabled, default_mode, allow_comments, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(id, boardId, token, enabled ? 1 : 0, defaultMode, allowComments ? 1 : 0, ts, ts);

          const inserted = db
            .prepare('SELECT * FROM board_shares WHERE id = ?')
            .get(id) as unknown as BoardShareRow;
          return mapBoardShare(inserted);
        }

        const nextEnabled =
          input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled;
        const nextMode =
          input.defaultMode !== undefined ? input.defaultMode : existing.default_mode;
        const nextAllowComments =
          input.allowComments !== undefined
            ? input.allowComments
              ? 1
              : 0
            : existing.allow_comments;

        db.prepare(
          `UPDATE board_shares
           SET enabled = ?, default_mode = ?, allow_comments = ?, updated_at = ?
           WHERE id = ?`,
        ).run(nextEnabled, nextMode, nextAllowComments, ts, existing.id);

        const updated = db
          .prepare('SELECT * FROM board_shares WHERE id = ?')
          .get(existing.id) as unknown as BoardShareRow;
        return mapBoardShare(updated);
      });
    },

    async rotateBoardShareToken(boardId: string): Promise<BoardShare> {
      const ts = nowIso();
      const nextToken = generateShareToken();
      return withTransaction(() => {
        const existing = db
          .prepare('SELECT id FROM board_shares WHERE board_id = ?')
          .get(boardId) as { id: string } | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Share not found for board: ${boardId}`);
        }
        db.prepare('UPDATE board_shares SET token = ?, updated_at = ? WHERE id = ?').run(
          nextToken,
          ts,
          existing.id,
        );
        const updated = db
          .prepare('SELECT * FROM board_shares WHERE id = ?')
          .get(existing.id) as unknown as BoardShareRow;
        return mapBoardShare(updated);
      });
    },

    async deleteBoardShare(boardId: string): Promise<void> {
      withTransaction(() => {
        db.prepare('DELETE FROM board_shares WHERE board_id = ?').run(boardId);
      });
    },
  };
}
