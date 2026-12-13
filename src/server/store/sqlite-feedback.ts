import { randomUUID } from 'node:crypto';
import {
  type BoardBrief,
  type BriefStatus,
  type Comment,
  type CommentAuthorType,
  type CreateBoardBriefInput,
  type CreateCommentInput,
  type ResolveFeedbackBatchInput,
  type ResolveFeedbackBatchResult,
  StoreError,
  type UpdateBoardBriefInput,
} from '../../shared/types.js';
import { quotaLimitMessage } from '../quota-messages.js';
import type { ListCommentsOptions } from './canvas-store.js';
import { type BoardBriefRow, type CommentRow, mapBoardBrief, mapComment } from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import {
  validateBriefFidelity,
  validateBriefIntent,
  validateBriefPrompt,
  validateBriefStatus,
  validateCommentRegion,
  validateCommentTag,
  validateNonEmpty,
  validatePercentCoord,
} from './store-validators.js';

export function createFeedbackOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async getComment(commentId: string): Promise<Comment | null> {
      const row = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as
        | CommentRow
        | undefined;
      return row ? mapComment(row) : null;
    },

    async listComments(boardId: string, options?: ListCommentsOptions): Promise<Comment[]> {
      const conditions = ['board_id = ?'];
      const params: string[] = [boardId];

      if (options?.artboardId !== undefined) {
        conditions.push('artboard_id = ?');
        params.push(options.artboardId);
      }
      if (options?.status !== undefined) {
        conditions.push('status = ?');
        params.push(options.status);
      }

      const sql = `SELECT * FROM comments WHERE ${conditions.join(' AND ')} ORDER BY created_at ASC, id ASC`;
      const rows = db.prepare(sql).all(...params) as unknown as CommentRow[];
      return rows.map(mapComment);
    },

    async createComment(input: CreateCommentInput): Promise<Comment> {
      const body = validateNonEmpty(input.body, 'body');
      if (body.length > 4000) {
        throw new StoreError('VALIDATION_ERROR', 'body must be at most 4000 characters');
      }
      const selector = typeof input.selector === 'string' ? input.selector : '';
      if (selector.length > 512) {
        throw new StoreError('VALIDATION_ERROR', 'selector must be at most 512 characters');
      }
      const elementSnippet = typeof input.elementSnippet === 'string' ? input.elementSnippet : '';
      if (elementSnippet.length > 200) {
        throw new StoreError('VALIDATION_ERROR', 'elementSnippet must be at most 200 characters');
      }
      const rawAuthorType = input.authorType ?? 'owner';
      if (
        rawAuthorType !== 'owner' &&
        rawAuthorType !== 'member' &&
        rawAuthorType !== 'stakeholder'
      ) {
        throw new StoreError('VALIDATION_ERROR', `Invalid authorType: ${String(rawAuthorType)}`);
      }
      const authorType: CommentAuthorType = rawAuthorType;
      let authorName: string | null = null;
      if (authorType === 'stakeholder') {
        if (typeof input.authorName !== 'string' || input.authorName.trim().length === 0) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'authorName is required for stakeholder comments',
          );
        }
        const trimmedName = input.authorName.trim();
        if (trimmedName.length > 60) {
          throw new StoreError('VALIDATION_ERROR', 'authorName must be at most 60 characters');
        }
        authorName = trimmedName;
      } else if (typeof input.authorName === 'string' && input.authorName.trim().length > 0) {
        authorName = input.authorName.trim().slice(0, 60);
      }
      const authorUserId =
        typeof input.authorUserId === 'string' && input.authorUserId.length > 0
          ? input.authorUserId
          : null;

      const xPct = validatePercentCoord(input.xPct, 'xPct');
      const yPct = validatePercentCoord(input.yPct, 'yPct');
      const tag = validateCommentTag(input.tag);
      const { wPct, hPct } = validateCommentRegion(xPct, yPct, input.wPct, input.hPct);
      const id = randomUUID();
      const ts = nowIso();

      const comment = withTransaction(() => {
        const artboard = db
          .prepare('SELECT board_id FROM artboards WHERE id = ?')
          .get(input.artboardId) as { board_id: string } | undefined;
        if (!artboard) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${input.artboardId}`);
        }

        if (input.maxOpenComments !== undefined) {
          const openRow = db
            .prepare("SELECT COUNT(*) AS cnt FROM comments WHERE board_id = ? AND status = 'open'")
            .get(artboard.board_id) as { cnt: number };
          if (openRow.cnt >= input.maxOpenComments) {
            throw new StoreError(
              'QUOTA_EXCEEDED',
              quotaLimitMessage({
                subject: 'Board open comment',
                unit: 'open comments',
                current: openRow.cnt,
                limit: input.maxOpenComments,
                remedy: 'resolve some comments',
              }),
            );
          }
        }

        db.prepare(
          `INSERT INTO comments (
             id, board_id, artboard_id, selector, element_snippet,
             x_pct, y_pct, tag, w_pct, h_pct, body, author_user_id, author_name, author_type, status, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL)`,
        ).run(
          id,
          artboard.board_id,
          input.artboardId,
          selector,
          elementSnippet,
          xPct,
          yPct,
          tag,
          wPct,
          hPct,
          body,
          authorUserId,
          authorName,
          authorType,
          ts,
        );

        const row = db
          .prepare('SELECT * FROM comments WHERE id = ?')
          .get(id) as unknown as CommentRow;
        return mapComment(row);
      });

      emit('comment:changed', comment.boardId, comment.id, ts);
      return comment;
    },

    async resolveComment(commentId: string): Promise<Comment> {
      const ts = nowIso();
      const result = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as
          | CommentRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
        }
        if (existing.status === 'resolved') {
          return { comment: mapComment(existing), changed: false };
        }

        db.prepare(`UPDATE comments SET status = 'resolved', resolved_at = ? WHERE id = ?`).run(
          ts,
          commentId,
        );

        const row = db
          .prepare('SELECT * FROM comments WHERE id = ?')
          .get(commentId) as unknown as CommentRow;
        return { comment: mapComment(row), changed: true };
      });

      if (result.changed) {
        emit('comment:changed', result.comment.boardId, result.comment.id, ts);
      }
      return result.comment;
    },

    async reopenComment(commentId: string): Promise<Comment> {
      const ts = nowIso();
      const result = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as
          | CommentRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
        }
        if (existing.status === 'open') {
          return { comment: mapComment(existing), changed: false };
        }

        db.prepare(`UPDATE comments SET status = 'open', resolved_at = NULL WHERE id = ?`).run(
          commentId,
        );

        const row = db
          .prepare('SELECT * FROM comments WHERE id = ?')
          .get(commentId) as unknown as CommentRow;
        return { comment: mapComment(row), changed: true };
      });

      if (result.changed) {
        emit('comment:changed', result.comment.boardId, result.comment.id, ts);
      }
      return result.comment;
    },

    async resolveFeedbackBatch(
      input: ResolveFeedbackBatchInput,
    ): Promise<ResolveFeedbackBatchResult> {
      const dedupIds = (ids: string[] | undefined, fieldName: string): string[] => {
        if (ids === undefined) {
          return [];
        }
        const seen = new Set<string>();
        const out: string[] = [];
        for (const rawId of ids) {
          const id = validateNonEmpty(rawId, fieldName);
          if (!seen.has(id)) {
            seen.add(id);
            out.push(id);
          }
        }
        return out;
      };

      const commentIds = dedupIds(input.commentIds, 'commentIds[]');
      const briefIds = dedupIds(input.briefIds, 'briefIds[]');
      if (commentIds.length === 0 && briefIds.length === 0) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'resolveFeedbackBatch requires at least one commentId or briefId',
        );
      }

      const ts = nowIso();
      const transitions = withTransaction(() => {
        const commentRows: CommentRow[] = [];
        for (const commentId of commentIds) {
          const existing = db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as
            | CommentRow
            | undefined;
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
          }
          commentRows.push(existing);
        }

        const briefRows: BoardBriefRow[] = [];
        for (const briefId of briefIds) {
          const existing = db.prepare('SELECT * FROM board_briefs WHERE id = ?').get(briefId) as
            | BoardBriefRow
            | undefined;
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Brief not found: ${briefId}`);
          }
          briefRows.push(existing);
        }

        const emitted: Array<{
          type: 'comment:changed' | 'brief:changed';
          boardId: string;
          entityId: string;
        }> = [];

        const updateCommentStmt = db.prepare(
          `UPDATE comments SET status = 'resolved', resolved_at = ? WHERE id = ?`,
        );
        for (const row of commentRows) {
          if (row.status !== 'resolved') {
            updateCommentStmt.run(ts, row.id);
            emitted.push({ type: 'comment:changed', boardId: row.board_id, entityId: row.id });
          }
        }

        const updateBriefStmt = db.prepare(
          `UPDATE board_briefs SET status = 'done', completed_at = ? WHERE id = ?`,
        );
        for (const row of briefRows) {
          if (row.status !== 'done') {
            updateBriefStmt.run(ts, row.id);
            emitted.push({ type: 'brief:changed', boardId: row.board_id, entityId: row.id });
          }
        }

        return emitted;
      });

      for (const ev of transitions) {
        emit(ev.type, ev.boardId, ev.entityId, ts);
      }

      return {
        resolvedCommentIds: commentIds,
        completedBriefIds: briefIds,
      };
    },

    async deleteComment(commentId: string): Promise<void> {
      const ts = nowIso();
      const boardId = withTransaction(() => {
        const existing = db.prepare('SELECT board_id FROM comments WHERE id = ?').get(commentId) as
          | { board_id: string }
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
        }
        db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
        return existing.board_id;
      });

      emit('comment:deleted', boardId, commentId, ts);
    },

    async listBoardBriefs(boardId: string, status?: BriefStatus): Promise<BoardBrief[]> {
      const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
        | { id: string }
        | undefined;
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
      }
      if (status !== undefined) {
        validateBriefStatus(status);
        const rows = db
          .prepare(
            'SELECT * FROM board_briefs WHERE board_id = ? AND status = ? ORDER BY created_at DESC, rowid DESC',
          )
          .all(boardId, status) as unknown as BoardBriefRow[];
        return rows.map(mapBoardBrief);
      }
      const rows = db
        .prepare(
          'SELECT * FROM board_briefs WHERE board_id = ? ORDER BY created_at DESC, rowid DESC',
        )
        .all(boardId) as unknown as BoardBriefRow[];
      return rows.map(mapBoardBrief);
    },

    async getBoardBrief(briefId: string): Promise<BoardBrief | null> {
      const row = db.prepare('SELECT * FROM board_briefs WHERE id = ?').get(briefId) as
        | BoardBriefRow
        | undefined;
      return row ? mapBoardBrief(row) : null;
    },

    async createBoardBrief(input: CreateBoardBriefInput): Promise<BoardBrief> {
      const intent = validateBriefIntent(input.intent);
      const fidelity = validateBriefFidelity(input.fidelity, intent);
      const prompt = validateBriefPrompt(input.prompt);
      const rawTargets = input.targetArtboardIds ?? [];
      if (
        !Array.isArray(rawTargets) ||
        rawTargets.some((id) => typeof id !== 'string' || !id.trim())
      ) {
        throw new StoreError(
          'VALIDATION_ERROR',
          'targetArtboardIds must be an array of artboard IDs',
        );
      }
      const targetArtboardIds = [...new Set(rawTargets.map((id) => id.trim()))];
      const id = randomUUID();
      const ts = nowIso();

      const brief = withTransaction(() => {
        const board = db
          .prepare('SELECT id, workspace_id FROM boards WHERE id = ?')
          .get(input.boardId) as { id: string; workspace_id: string } | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }
        for (const artboardId of targetArtboardIds) {
          const ab = db
            .prepare(
              'SELECT a.board_id, b.workspace_id FROM artboards a JOIN boards b ON b.id = a.board_id WHERE a.id = ?',
            )
            .get(artboardId) as { board_id: string; workspace_id: string } | undefined;
          if (ab && ab.workspace_id !== board.workspace_id) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
          if (!ab || ab.board_id !== input.boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `targetArtboardIds entry "${artboardId}" does not belong to board ${input.boardId}`,
            );
          }
        }

        db.prepare(
          `INSERT INTO board_briefs (
             id, board_id, intent, fidelity, prompt, target_artboard_ids, status, created_at, completed_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`,
        ).run(id, input.boardId, intent, fidelity, prompt, JSON.stringify(targetArtboardIds), ts);

        const row = db
          .prepare('SELECT * FROM board_briefs WHERE id = ?')
          .get(id) as unknown as BoardBriefRow;
        return mapBoardBrief(row);
      });

      emit('brief:changed', brief.boardId, brief.id, ts);
      return brief;
    },

    async updateBoardBrief(briefId: string, input: UpdateBoardBriefInput): Promise<BoardBrief> {
      if (input.status === undefined && input.prompt === undefined) {
        throw new StoreError('VALIDATION_ERROR', 'updateBoardBrief requires status or prompt');
      }
      const nextStatusInput =
        input.status !== undefined ? validateBriefStatus(input.status) : undefined;
      const nextPromptInput =
        input.prompt !== undefined ? validateBriefPrompt(input.prompt) : undefined;
      const ts = nowIso();

      const result = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM board_briefs WHERE id = ?').get(briefId) as
          | BoardBriefRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Brief not found: ${briefId}`);
        }
        const statusChanged = nextStatusInput !== undefined && nextStatusInput !== existing.status;
        const promptChanged = nextPromptInput !== undefined && nextPromptInput !== existing.prompt;
        if (!statusChanged && !promptChanged) {
          return { brief: mapBoardBrief(existing), changed: false };
        }

        const nextStatus = nextStatusInput ?? (existing.status as BriefStatus);
        const nextPrompt = nextPromptInput ?? existing.prompt;
        const completedAt = statusChanged
          ? nextStatus === 'done'
            ? ts
            : null
          : existing.completed_at;
        db.prepare(
          'UPDATE board_briefs SET status = ?, prompt = ?, completed_at = ? WHERE id = ?',
        ).run(nextStatus, nextPrompt, completedAt, briefId);

        const row = db
          .prepare('SELECT * FROM board_briefs WHERE id = ?')
          .get(briefId) as unknown as BoardBriefRow;
        return { brief: mapBoardBrief(row), changed: true };
      });

      if (result.changed) {
        emit('brief:changed', result.brief.boardId, result.brief.id, ts);
      }
      return result.brief;
    },

    async deleteBoardBrief(briefId: string): Promise<void> {
      const ts = nowIso();
      const boardId = withTransaction(() => {
        const existing = db
          .prepare('SELECT board_id FROM board_briefs WHERE id = ?')
          .get(briefId) as { board_id: string } | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Brief not found: ${briefId}`);
        }
        db.prepare('DELETE FROM board_briefs WHERE id = ?').run(briefId);
        return existing.board_id;
      });
      emit('brief:deleted', boardId, briefId, ts);
    },
  };
}
