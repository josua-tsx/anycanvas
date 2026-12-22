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
  if (mode !== 'canvas' && mode !== 'prototype' && mode !== 'app') {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Invalid share defaultMode: ${String(mode)}. Expected 'canvas', 'prototype', or 'app'.`,
    );
  }
  return mode;
}

function validateOptionalTargetId(value: unknown, field: string): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', `${field} must be a non-empty string or null`);
  }
  return value.trim();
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
      if (input.allowCanvas !== undefined && typeof input.allowCanvas !== 'boolean') {
        throw new StoreError('VALIDATION_ERROR', 'allowCanvas must be a boolean');
      }
      const startPageId =
        input.startPageId !== undefined
          ? validateOptionalTargetId(input.startPageId, 'startPageId')
          : undefined;
      const startFlowStartId =
        input.startFlowStartId !== undefined
          ? validateOptionalTargetId(input.startFlowStartId, 'startFlowStartId')
          : undefined;

      const ts = nowIso();
      return withTransaction(() => {
        const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
          | { id: string }
          | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }

        if (startPageId !== undefined && startPageId !== null) {
          const page = db
            .prepare('SELECT id FROM board_pages WHERE id = ? AND board_id = ?')
            .get(startPageId, boardId) as { id: string } | undefined;
          if (!page) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Invalid startPageId for board ${boardId}: ${startPageId}`,
            );
          }
        }

        if (startFlowStartId !== undefined && startFlowStartId !== null) {
          const flowStart = db
            .prepare('SELECT id FROM board_flow_starts WHERE id = ? AND board_id = ?')
            .get(startFlowStartId, boardId) as { id: string } | undefined;
          if (!flowStart) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Invalid startFlowStartId for board ${boardId}: ${startFlowStartId}`,
            );
          }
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
          const allowCanvas =
            input.allowCanvas !== undefined ? input.allowCanvas : defaultMode === 'prototype';

          db.prepare(
            `INSERT INTO board_shares (
               id, board_id, token, enabled, default_mode, allow_comments, allow_canvas,
               start_page_id, start_flow_start_id, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            id,
            boardId,
            token,
            enabled ? 1 : 0,
            defaultMode,
            allowComments ? 1 : 0,
            allowCanvas ? 1 : 0,
            startPageId ?? null,
            startFlowStartId ?? null,
            ts,
            ts,
          );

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
        const nextAllowCanvas =
          input.allowCanvas !== undefined
            ? input.allowCanvas
              ? 1
              : 0
            : input.defaultMode === 'app' && existing.default_mode !== 'app'
              ? 0
              : (existing.allow_canvas ?? 0);
        const nextStartPageId =
          startPageId !== undefined ? startPageId : (existing.start_page_id ?? null);
        const nextStartFlowStartId =
          startFlowStartId !== undefined
            ? startFlowStartId
            : (existing.start_flow_start_id ?? null);

        db.prepare(
          `UPDATE board_shares
           SET enabled = ?, default_mode = ?, allow_comments = ?, allow_canvas = ?,
               start_page_id = ?, start_flow_start_id = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          nextEnabled,
          nextMode,
          nextAllowComments,
          nextAllowCanvas,
          nextStartPageId,
          nextStartFlowStartId,
          ts,
          existing.id,
        );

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
