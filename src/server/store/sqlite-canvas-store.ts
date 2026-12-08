import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import { applyArtboardHtmlEdits } from '../../shared/artboard-html-patch.js';
import {
  type Artboard,
  type ArtboardVersion,
  AUTO_STAGGER_GAP_PX,
  type Board,
  type BoardBrief,
  type BoardFont,
  type BoardReference,
  type BoardReferenceKind,
  type BoardReferenceStatus,
  type BriefStatus,
  type Comment,
  type CreateArtboardInput,
  type CreateBoardBriefInput,
  type CreateBoardFontInput,
  type CreateBoardInput,
  type CreateBoardReferenceInput,
  type CreateCommentInput,
  type CreateFlowInput,
  DEFAULT_ARTBOARD_HEIGHT,
  type Flow,
  MAX_FLOWS_PER_BOARD,
  type ResolveFeedbackBatchInput,
  type ResolveFeedbackBatchResult,
  type StoreChangeEvent,
  StoreError,
  type UpdateArtboardInput,
  type UpdateArtboardLayoutInput,
  type UpdateBoardBriefInput,
  type UpdateBoardInput,
  type UpdateFlowInput,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import type { CanvasStore, ListCommentsOptions } from './canvas-store.js';
import {
  type ArtboardRow,
  type ArtboardVersionRow,
  type BoardBriefRow,
  type BoardFontRow,
  type BoardReferenceRow,
  type BoardRow,
  type CommentRow,
  type FlowRow,
  initializeSqliteSchema,
  mapArtboard,
  mapBoard,
  mapBoardBrief,
  mapBoardFont,
  mapBoardReference,
  mapComment,
  mapFlow,
  mapVersion,
} from './sqlite-schema.js';
import {
  normalizeSource,
  validateBoardTextSize,
  validateBriefFidelity,
  validateBriefIntent,
  validateBriefPrompt,
  validateBriefStatus,
  validateCommentRegion,
  validateCommentTag,
  validateFinite,
  validateFlowLabel,
  validateFlowTransition,
  validateFlowTriggerSelector,
  validateFlowTriggerSnippet,
  validateFontFamily,
  validateFontFormat,
  validateFontStyle,
  validateFontWeight,
  validateHtmlSize,
  validateNonEmpty,
  validatePercentCoord,
  validatePositive,
  validateReferenceRole,
  validateTweakControls,
  validateViewportPreset,
} from './store-validators.js';

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Local SQLite (WAL) implementation of the Convex-shaped CanvasStore contract.
 */
export class SqliteCanvasStore implements CanvasStore {
  private readonly db: DatabaseSyncType;
  private readonly listeners = new Set<(event: StoreChangeEvent) => void>();
  private closed = false;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    try {
      initializeSqliteSchema(this.db);
    } catch (err) {
      this.db.close();
      throw err;
    }
  }

  private withTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if transaction was already aborted.
      }
      throw err;
    }
  }

  private emit(
    type: StoreChangeEvent['type'],
    boardId: string,
    entityId: string,
    timestamp = nowIso(),
  ): void {
    const event: StoreChangeEvent = { type, boardId, entityId, timestamp };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber failures so committed writes still return and other listeners fire.
      }
    }
  }

  subscribe(listener: (event: StoreChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }

  async listBoards(): Promise<Board[]> {
    const rows = this.db
      .prepare('SELECT * FROM boards ORDER BY created_at ASC, id ASC')
      .all() as unknown as BoardRow[];
    return rows.map(mapBoard);
  }

  async getBoard(boardId: string): Promise<Board | null> {
    const row = this.db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as
      | BoardRow
      | undefined;
    return row ? mapBoard(row) : null;
  }

  async createBoard(input: CreateBoardInput): Promise<Board> {
    const name = validateNonEmpty(input.name, 'name');
    const designMd = validateBoardTextSize(input.designMd ?? '', 'designMd');
    const tokensCss = validateBoardTextSize(input.tokensCss ?? '', 'tokensCss');
    const linkedDesignMdPath = input.linkedDesignMdPath ?? null;
    const id = randomUUID();
    const ts = nowIso();

    const board = this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, name, designMd, linkedDesignMdPath, tokensCss, ts, ts);
      const row = this.db
        .prepare('SELECT * FROM boards WHERE id = ?')
        .get(id) as unknown as BoardRow;
      return mapBoard(row);
    });

    this.emit('board:changed', board.id, board.id, ts);
    return board;
  }

  async updateBoard(boardId: string, input: UpdateBoardInput): Promise<Board> {
    const ts = nowIso();
    const updated = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as
        | BoardRow
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
      }

      const name = input.name !== undefined ? validateNonEmpty(input.name, 'name') : existing.name;
      const designMd =
        input.designMd !== undefined
          ? validateBoardTextSize(input.designMd, 'designMd')
          : existing.design_md;
      const tokensCss =
        input.tokensCss !== undefined
          ? validateBoardTextSize(input.tokensCss, 'tokensCss')
          : existing.tokens_css;
      const linkedDesignMdPath =
        input.linkedDesignMdPath !== undefined
          ? input.linkedDesignMdPath
          : existing.linked_design_md_path;

      let decidedArtboardId = existing.decided_artboard_id ?? null;
      if (input.decidedArtboardId !== undefined) {
        if (input.decidedArtboardId === null) {
          decidedArtboardId = null;
        } else {
          const candidateId = validateNonEmpty(input.decidedArtboardId, 'decidedArtboardId');
          const targetArt = this.db
            .prepare('SELECT id, board_id FROM artboards WHERE id = ?')
            .get(candidateId) as { id: string; board_id: string } | undefined;
          if (!targetArt || targetArt.board_id !== boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Artboard ${candidateId} does not belong to board ${boardId}`,
            );
          }
          decidedArtboardId = candidateId;
        }
      }

      let prototypeStartArtboardId = existing.prototype_start_artboard_id ?? null;
      if (input.prototypeStartArtboardId !== undefined) {
        if (input.prototypeStartArtboardId === null) {
          prototypeStartArtboardId = null;
        } else {
          const candidateId = validateNonEmpty(
            input.prototypeStartArtboardId,
            'prototypeStartArtboardId',
          );
          const targetArt = this.db
            .prepare('SELECT id, board_id FROM artboards WHERE id = ?')
            .get(candidateId) as { id: string; board_id: string } | undefined;
          if (!targetArt || targetArt.board_id !== boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Artboard ${candidateId} does not belong to board ${boardId}`,
            );
          }
          prototypeStartArtboardId = candidateId;
        }
      }

      this.db
        .prepare(
          `UPDATE boards
           SET name = ?, design_md = ?, linked_design_md_path = ?, tokens_css = ?, decided_artboard_id = ?, prototype_start_artboard_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          name,
          designMd,
          linkedDesignMdPath,
          tokensCss,
          decidedArtboardId,
          prototypeStartArtboardId,
          ts,
          boardId,
        );

      const row = this.db
        .prepare('SELECT * FROM boards WHERE id = ?')
        .get(boardId) as unknown as BoardRow;
      return mapBoard(row);
    });

    this.emit('board:changed', updated.id, updated.id, ts);
    return updated;
  }

  async deleteBoard(boardId: string): Promise<void> {
    const ts = nowIso();
    this.withTransaction(() => {
      const res = this.db.prepare('DELETE FROM boards WHERE id = ?').run(boardId);
      if (res.changes === 0) {
        throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
      }
    });
    this.emit('board:deleted', boardId, boardId, ts);
  }

  async listArtboards(boardId: string): Promise<Artboard[]> {
    const rows = this.db
      .prepare('SELECT * FROM artboards WHERE board_id = ? ORDER BY created_at ASC, id ASC')
      .all(boardId) as unknown as ArtboardRow[];
    return rows.map(mapArtboard);
  }

  async getArtboard(artboardId: string): Promise<Artboard | null> {
    const row = this.db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
      | ArtboardRow
      | undefined;
    return row ? mapArtboard(row) : null;
  }

  async createArtboard(input: CreateArtboardInput): Promise<Artboard> {
    const title = validateNonEmpty(input.title, 'title');
    validateHtmlSize(input.html);
    const viewportPreset = validateViewportPreset(input.viewportPreset ?? 'desktop');
    const width =
      input.width !== undefined
        ? validatePositive(input.width, 'width')
        : VIEWPORT_WIDTHS[viewportPreset];
    const height =
      input.height !== undefined
        ? validatePositive(input.height, 'height')
        : DEFAULT_ARTBOARD_HEIGHT;
    const idempotencyKey =
      typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;
    const tokensCss = input.tokensCss ?? null;
    const tweakControlsJson = JSON.stringify(
      input.tweakControls !== undefined ? validateTweakControls(input.tweakControls) : [],
    );
    const source = normalizeSource(input.source);
    const sourceJson = JSON.stringify(source);
    const note = input.note ?? null;
    const ts = nowIso();

    const { artboard, created } = this.withTransaction(() => {
      const boardExists = this.db
        .prepare('SELECT id FROM boards WHERE id = ?')
        .get(input.boardId) as { id: string } | undefined;
      if (!boardExists) {
        throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
      }

      if (idempotencyKey !== null) {
        const existing = this.db
          .prepare('SELECT * FROM artboards WHERE board_id = ? AND idempotency_key = ?')
          .get(input.boardId, idempotencyKey) as ArtboardRow | undefined;
        if (existing) {
          return { artboard: mapArtboard(existing), created: false };
        }
      }

      let x: number;
      if (input.x !== undefined) {
        x = validateFinite(input.x, 'x');
      } else {
        const rightRow = this.db
          .prepare('SELECT MAX(x + width) AS max_right FROM artboards WHERE board_id = ?')
          .get(input.boardId) as { max_right: number | null } | undefined;
        x = rightRow && rightRow.max_right !== null ? rightRow.max_right + AUTO_STAGGER_GAP_PX : 0;
      }

      const y = input.y !== undefined ? validateFinite(input.y, 'y') : 0;

      const artboardId = randomUUID();
      const versionId = randomUUID();

      this.db
        .prepare(
          `INSERT INTO artboards (
             id, board_id, idempotency_key, title, html, tokens_css, tweak_controls_json,
             x, y, width, height, viewport_preset, source_json,
             current_version_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          artboardId,
          input.boardId,
          idempotencyKey,
          title,
          input.html,
          tokensCss,
          tweakControlsJson,
          x,
          y,
          width,
          height,
          viewportPreset,
          sourceJson,
          versionId,
          ts,
          ts,
        );

      this.db
        .prepare(
          `INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(versionId, artboardId, 1, input.html, note, sourceJson, ts);

      const row = this.db
        .prepare('SELECT * FROM artboards WHERE id = ?')
        .get(artboardId) as unknown as ArtboardRow;
      return { artboard: mapArtboard(row), created: true };
    });

    if (created) {
      this.emit('artboard:changed', artboard.boardId, artboard.id, ts);
    }
    return artboard;
  }

  async updateArtboard(artboardId: string, input: UpdateArtboardInput): Promise<Artboard> {
    if (input.html !== undefined && input.edits !== undefined) {
      throw new StoreError('VALIDATION_ERROR', 'Provide either html or edits, not both.');
    }
    if (input.html !== undefined) {
      validateHtmlSize(input.html);
    }
    const nextTweakControlsJson =
      input.tweakControls === undefined
        ? undefined
        : input.tweakControls === null
          ? '[]'
          : JSON.stringify(validateTweakControls(input.tweakControls));
    const ts = nowIso();

    const updated = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
        | ArtboardRow
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }

      const title =
        input.title !== undefined ? validateNonEmpty(input.title, 'title') : existing.title;
      const viewportPreset =
        input.viewportPreset !== undefined
          ? validateViewportPreset(input.viewportPreset)
          : (existing.viewport_preset as ViewportPreset);
      const width =
        input.width !== undefined
          ? validatePositive(input.width, 'width')
          : input.viewportPreset !== undefined
            ? VIEWPORT_WIDTHS[viewportPreset]
            : existing.width;
      const height =
        input.height !== undefined ? validatePositive(input.height, 'height') : existing.height;
      const tokensCss = input.tokensCss !== undefined ? input.tokensCss : existing.tokens_css;
      const tweakControlsJson =
        nextTweakControlsJson !== undefined
          ? nextTweakControlsJson
          : (existing.tweak_controls_json ?? '[]');
      const sourceJson =
        input.source !== undefined
          ? JSON.stringify(normalizeSource(input.source))
          : existing.source_json;

      let html = existing.html;
      let currentVersionId = existing.current_version_id;

      const nextHtml =
        input.edits !== undefined
          ? (() => {
              const patched = applyArtboardHtmlEdits(existing.html, input.edits).html;
              validateHtmlSize(patched);
              return patched;
            })()
          : input.html;

      if (nextHtml !== undefined) {
        html = nextHtml;
        const maxRow = this.db
          .prepare(
            'SELECT MAX(version_number) AS max_ver FROM artboard_versions WHERE artboard_id = ?',
          )
          .get(artboardId) as { max_ver: number | null };
        const nextVersionNumber = (maxRow.max_ver ?? 0) + 1;
        currentVersionId = randomUUID();

        this.db
          .prepare(
            `INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            currentVersionId,
            artboardId,
            nextVersionNumber,
            html,
            input.note ?? null,
            sourceJson,
            ts,
          );
      }

      this.db
        .prepare(
          `UPDATE artboards
           SET title = ?, html = ?, tokens_css = ?, tweak_controls_json = ?, width = ?, height = ?,
               viewport_preset = ?, source_json = ?, current_version_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          title,
          html,
          tokensCss,
          tweakControlsJson,
          width,
          height,
          viewportPreset,
          sourceJson,
          currentVersionId,
          ts,
          artboardId,
        );

      const row = this.db
        .prepare('SELECT * FROM artboards WHERE id = ?')
        .get(artboardId) as unknown as ArtboardRow;
      return mapArtboard(row);
    });

    this.emit('artboard:changed', updated.boardId, updated.id, ts);
    return updated;
  }

  async updateArtboardLayout(
    artboardId: string,
    input: UpdateArtboardLayoutInput,
  ): Promise<Artboard> {
    const ts = nowIso();
    const updated = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
        | ArtboardRow
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }

      const x = input.x !== undefined ? validateFinite(input.x, 'x') : existing.x;
      const y = input.y !== undefined ? validateFinite(input.y, 'y') : existing.y;
      const viewportPreset =
        input.viewportPreset !== undefined
          ? validateViewportPreset(input.viewportPreset)
          : (existing.viewport_preset as ViewportPreset);
      const width =
        input.width !== undefined
          ? validatePositive(input.width, 'width')
          : input.viewportPreset !== undefined
            ? VIEWPORT_WIDTHS[viewportPreset]
            : existing.width;
      const height =
        input.height !== undefined ? validatePositive(input.height, 'height') : existing.height;

      this.db
        .prepare(
          `UPDATE artboards
           SET x = ?, y = ?, width = ?, height = ?, viewport_preset = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(x, y, width, height, viewportPreset, ts, artboardId);

      const row = this.db
        .prepare('SELECT * FROM artboards WHERE id = ?')
        .get(artboardId) as unknown as ArtboardRow;
      return mapArtboard(row);
    });

    this.emit('artboard:changed', updated.boardId, updated.id, ts);
    return updated;
  }

  async deleteArtboard(artboardId: string): Promise<void> {
    const ts = nowIso();
    const { boardId, clearedBoardRef, deletedFlowIds } = this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT board_id FROM artboards WHERE id = ?')
        .get(artboardId) as { board_id: string } | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const flowRows = this.db
        .prepare('SELECT id FROM flows WHERE from_artboard_id = ? OR to_artboard_id = ?')
        .all(artboardId, artboardId) as Array<{ id: string }>;
      const clearDecidedRes = this.db
        .prepare(
          `UPDATE boards
           SET decided_artboard_id = NULL, updated_at = ?
           WHERE id = ? AND decided_artboard_id = ?`,
        )
        .run(ts, existing.board_id, artboardId);
      const clearStartRes = this.db
        .prepare(
          `UPDATE boards
           SET prototype_start_artboard_id = NULL, updated_at = ?
           WHERE id = ? AND prototype_start_artboard_id = ?`,
        )
        .run(ts, existing.board_id, artboardId);
      this.db.prepare('DELETE FROM artboards WHERE id = ?').run(artboardId);
      return {
        boardId: existing.board_id,
        clearedBoardRef: Number(clearDecidedRes.changes) > 0 || Number(clearStartRes.changes) > 0,
        deletedFlowIds: flowRows.map((r) => r.id),
      };
    });
    this.emit('artboard:deleted', boardId, artboardId, ts);
    if (clearedBoardRef) {
      this.emit('board:changed', boardId, boardId, ts);
    }
    for (const flowId of deletedFlowIds) {
      this.emit('flow:deleted', boardId, flowId, ts);
    }
  }

  async listArtboardVersions(artboardId: string): Promise<ArtboardVersion[]> {
    const rows = this.db
      .prepare('SELECT * FROM artboard_versions WHERE artboard_id = ? ORDER BY version_number ASC')
      .all(artboardId) as unknown as ArtboardVersionRow[];
    return rows.map(mapVersion);
  }

  async getArtboardVersion(versionId: string): Promise<ArtboardVersion | null> {
    const row = this.db.prepare('SELECT * FROM artboard_versions WHERE id = ?').get(versionId) as
      | ArtboardVersionRow
      | undefined;
    return row ? mapVersion(row) : null;
  }

  async revertArtboardVersion(artboardId: string, versionId: string): Promise<Artboard> {
    const ts = nowIso();
    const reverted = this.withTransaction(() => {
      const artboard = this.db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
        | ArtboardRow
        | undefined;
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }

      const targetVersion = this.db
        .prepare('SELECT * FROM artboard_versions WHERE id = ? AND artboard_id = ?')
        .get(versionId, artboardId) as ArtboardVersionRow | undefined;
      if (!targetVersion) {
        throw new StoreError(
          'NOT_FOUND',
          `Version ${versionId} not found for artboard ${artboardId}`,
        );
      }

      const maxRow = this.db
        .prepare(
          'SELECT MAX(version_number) AS max_ver FROM artboard_versions WHERE artboard_id = ?',
        )
        .get(artboardId) as { max_ver: number | null };
      const nextVersionNumber = (maxRow.max_ver ?? 0) + 1;
      const newVersionId = randomUUID();
      const note = `Reverted to v${targetVersion.version_number}`;

      this.db
        .prepare(
          `INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          newVersionId,
          artboardId,
          nextVersionNumber,
          targetVersion.html,
          note,
          targetVersion.source_json,
          ts,
        );

      this.db
        .prepare(
          `UPDATE artboards
           SET html = ?, source_json = ?, current_version_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(targetVersion.html, targetVersion.source_json, newVersionId, ts, artboardId);

      const row = this.db
        .prepare('SELECT * FROM artboards WHERE id = ?')
        .get(artboardId) as unknown as ArtboardRow;
      return mapArtboard(row);
    });

    this.emit('artboard:changed', reverted.boardId, reverted.id, ts);
    return reverted;
  }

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
    const rows = this.db.prepare(sql).all(...params) as unknown as CommentRow[];
    return rows.map(mapComment);
  }

  async createComment(input: CreateCommentInput): Promise<Comment> {
    const body = validateNonEmpty(input.body, 'body');
    const selector = typeof input.selector === 'string' ? input.selector : '';
    const elementSnippet = typeof input.elementSnippet === 'string' ? input.elementSnippet : '';
    const xPct = validatePercentCoord(input.xPct, 'xPct');
    const yPct = validatePercentCoord(input.yPct, 'yPct');
    const tag = validateCommentTag(input.tag);
    const { wPct, hPct } = validateCommentRegion(xPct, yPct, input.wPct, input.hPct);
    const id = randomUUID();
    const ts = nowIso();

    const comment = this.withTransaction(() => {
      const artboard = this.db
        .prepare('SELECT board_id FROM artboards WHERE id = ?')
        .get(input.artboardId) as { board_id: string } | undefined;
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${input.artboardId}`);
      }

      this.db
        .prepare(
          `INSERT INTO comments (
             id, board_id, artboard_id, selector, element_snippet,
             x_pct, y_pct, tag, w_pct, h_pct, body, status, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL)`,
        )
        .run(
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
          ts,
        );

      const row = this.db
        .prepare('SELECT * FROM comments WHERE id = ?')
        .get(id) as unknown as CommentRow;
      return mapComment(row);
    });

    this.emit('comment:changed', comment.boardId, comment.id, ts);
    return comment;
  }

  async resolveComment(commentId: string): Promise<Comment> {
    const ts = nowIso();
    const result = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as
        | CommentRow
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
      }
      if (existing.status === 'resolved') {
        return { comment: mapComment(existing), changed: false };
      }

      this.db
        .prepare(`UPDATE comments SET status = 'resolved', resolved_at = ? WHERE id = ?`)
        .run(ts, commentId);

      const row = this.db
        .prepare('SELECT * FROM comments WHERE id = ?')
        .get(commentId) as unknown as CommentRow;
      return { comment: mapComment(row), changed: true };
    });

    if (result.changed) {
      this.emit('comment:changed', result.comment.boardId, result.comment.id, ts);
    }
    return result.comment;
  }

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
    const transitions = this.withTransaction(() => {
      const commentRows: CommentRow[] = [];
      for (const commentId of commentIds) {
        const existing = this.db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as
          | CommentRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
        }
        commentRows.push(existing);
      }

      const briefRows: BoardBriefRow[] = [];
      for (const briefId of briefIds) {
        const existing = this.db.prepare('SELECT * FROM board_briefs WHERE id = ?').get(briefId) as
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

      const updateCommentStmt = this.db.prepare(
        `UPDATE comments SET status = 'resolved', resolved_at = ? WHERE id = ?`,
      );
      for (const row of commentRows) {
        if (row.status !== 'resolved') {
          updateCommentStmt.run(ts, row.id);
          emitted.push({ type: 'comment:changed', boardId: row.board_id, entityId: row.id });
        }
      }

      const updateBriefStmt = this.db.prepare(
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
      this.emit(ev.type, ev.boardId, ev.entityId, ts);
    }

    return {
      resolvedCommentIds: commentIds,
      completedBriefIds: briefIds,
    };
  }

  async deleteComment(commentId: string): Promise<void> {
    const ts = nowIso();
    const boardId = this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT board_id FROM comments WHERE id = ?')
        .get(commentId) as { board_id: string } | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
      }
      this.db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
      return existing.board_id;
    });

    this.emit('comment:deleted', boardId, commentId, ts);
  }

  async listBoardReferences(boardId: string): Promise<BoardReference[]> {
    const rows = this.db
      .prepare('SELECT * FROM board_references WHERE board_id = ? ORDER BY created_at ASC, id ASC')
      .all(boardId) as unknown as BoardReferenceRow[];
    return rows.map(mapBoardReference);
  }

  async getBoardReference(referenceId: string): Promise<BoardReference | null> {
    const row = this.db.prepare('SELECT * FROM board_references WHERE id = ?').get(referenceId) as
      | BoardReferenceRow
      | undefined;
    return row ? mapBoardReference(row) : null;
  }

  async createBoardReference(input: CreateBoardReferenceInput): Promise<BoardReference> {
    const filename = validateNonEmpty(input.filename, 'filename');
    const role = validateReferenceRole(input.role);
    const kind: BoardReferenceKind = input.kind;
    if (kind !== 'image' && kind !== 'pdf' && kind !== 'doc') {
      throw new StoreError('VALIDATION_ERROR', `Invalid reference kind: ${String(kind)}`);
    }
    const mimeType = validateNonEmpty(input.mimeType, 'mimeType');
    const bytes = validatePositive(input.bytes, 'bytes');
    const assetKey = input.assetKey ?? null;
    const extractedText =
      input.extractedText !== undefined && input.extractedText !== null
        ? validateBoardTextSize(input.extractedText, 'extractedText')
        : null;
    const previewAssetKeys = Array.isArray(input.previewAssetKeys) ? input.previewAssetKeys : [];
    const status: BoardReferenceStatus = input.status ?? 'ready';
    const statusNote = input.statusNote ?? null;
    const id = randomUUID();
    const ts = nowIso();

    const ref = this.withTransaction(() => {
      const board = this.db.prepare('SELECT id FROM boards WHERE id = ?').get(input.boardId) as
        | { id: string }
        | undefined;
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
      }
      this.db
        .prepare(
          `INSERT INTO board_references (
             id, board_id, filename, role, kind, mime_type, bytes,
             asset_key, extracted_text, preview_asset_keys_json, status, status_note, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.boardId,
          filename,
          role,
          kind,
          mimeType,
          bytes,
          assetKey,
          extractedText,
          JSON.stringify(previewAssetKeys),
          status,
          statusNote,
          ts,
        );
      return {
        id,
        boardId: input.boardId,
        filename,
        role,
        kind,
        mimeType,
        bytes,
        assetKey,
        extractedText,
        previewAssetKeys,
        status,
        statusNote,
        createdAt: ts,
      };
    });

    this.emit('reference:changed', ref.boardId, ref.id, ts);
    return ref;
  }

  async deleteBoardReference(referenceId: string): Promise<void> {
    const ts = nowIso();
    const boardId = this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT board_id FROM board_references WHERE id = ?')
        .get(referenceId) as { board_id: string } | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Reference not found: ${referenceId}`);
      }
      this.db.prepare('DELETE FROM board_references WHERE id = ?').run(referenceId);
      return existing.board_id;
    });
    this.emit('reference:deleted', boardId, referenceId, ts);
  }

  async listBoardFonts(boardId: string): Promise<BoardFont[]> {
    const rows = this.db
      .prepare('SELECT * FROM board_fonts WHERE board_id = ? ORDER BY created_at ASC, id ASC')
      .all(boardId) as unknown as BoardFontRow[];
    return rows.map(mapBoardFont);
  }

  async getBoardFont(fontId: string): Promise<BoardFont | null> {
    const row = this.db.prepare('SELECT * FROM board_fonts WHERE id = ?').get(fontId) as
      | BoardFontRow
      | undefined;
    return row ? mapBoardFont(row) : null;
  }

  async createBoardFont(input: CreateBoardFontInput): Promise<BoardFont> {
    const family = validateFontFamily(input.family);
    const format = validateFontFormat(input.format);
    const weight = validateFontWeight(input.weight);
    const style = validateFontStyle(input.style);
    const assetKey = validateNonEmpty(input.assetKey, 'assetKey');
    const bytes = validatePositive(input.bytes, 'bytes');
    const id = randomUUID();
    const ts = nowIso();

    const font = this.withTransaction(() => {
      const board = this.db.prepare('SELECT id FROM boards WHERE id = ?').get(input.boardId) as
        | { id: string }
        | undefined;
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
      }
      this.db
        .prepare(
          `INSERT INTO board_fonts (
             id, board_id, family, format, weight, style, asset_key, bytes, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, input.boardId, family, format, weight, style, assetKey, bytes, ts);
      return {
        id,
        boardId: input.boardId,
        family,
        format,
        weight,
        style,
        assetKey,
        bytes,
        createdAt: ts,
      };
    });

    this.emit('font:changed', font.boardId, font.id, ts);
    return font;
  }

  async deleteBoardFont(fontId: string): Promise<void> {
    const ts = nowIso();
    const boardId = this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT board_id FROM board_fonts WHERE id = ?')
        .get(fontId) as { board_id: string } | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Font not found: ${fontId}`);
      }
      this.db.prepare('DELETE FROM board_fonts WHERE id = ?').run(fontId);
      return existing.board_id;
    });
    this.emit('font:deleted', boardId, fontId, ts);
  }

  async listBoardBriefs(boardId: string, status?: BriefStatus): Promise<BoardBrief[]> {
    const board = this.db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
      | { id: string }
      | undefined;
    if (!board) {
      throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
    }
    if (status !== undefined) {
      validateBriefStatus(status);
      const rows = this.db
        .prepare(
          'SELECT * FROM board_briefs WHERE board_id = ? AND status = ? ORDER BY created_at DESC, rowid DESC',
        )
        .all(boardId, status) as unknown as BoardBriefRow[];
      return rows.map(mapBoardBrief);
    }
    const rows = this.db
      .prepare('SELECT * FROM board_briefs WHERE board_id = ? ORDER BY created_at DESC, rowid DESC')
      .all(boardId) as unknown as BoardBriefRow[];
    return rows.map(mapBoardBrief);
  }

  async getBoardBrief(briefId: string): Promise<BoardBrief | null> {
    const row = this.db.prepare('SELECT * FROM board_briefs WHERE id = ?').get(briefId) as
      | BoardBriefRow
      | undefined;
    return row ? mapBoardBrief(row) : null;
  }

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

    const brief = this.withTransaction(() => {
      const board = this.db.prepare('SELECT id FROM boards WHERE id = ?').get(input.boardId) as
        | { id: string }
        | undefined;
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
      }
      for (const artboardId of targetArtboardIds) {
        const ab = this.db.prepare('SELECT board_id FROM artboards WHERE id = ?').get(artboardId) as
          | { board_id: string }
          | undefined;
        if (!ab || ab.board_id !== input.boardId) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `targetArtboardIds entry "${artboardId}" does not belong to board ${input.boardId}`,
          );
        }
      }

      this.db
        .prepare(
          `INSERT INTO board_briefs (
             id, board_id, intent, fidelity, prompt, target_artboard_ids, status, created_at, completed_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`,
        )
        .run(id, input.boardId, intent, fidelity, prompt, JSON.stringify(targetArtboardIds), ts);

      const row = this.db
        .prepare('SELECT * FROM board_briefs WHERE id = ?')
        .get(id) as unknown as BoardBriefRow;
      return mapBoardBrief(row);
    });

    this.emit('brief:changed', brief.boardId, brief.id, ts);
    return brief;
  }

  async updateBoardBrief(briefId: string, input: UpdateBoardBriefInput): Promise<BoardBrief> {
    const nextStatus = validateBriefStatus(input.status);
    const ts = nowIso();

    const result = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT * FROM board_briefs WHERE id = ?').get(briefId) as
        | BoardBriefRow
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Brief not found: ${briefId}`);
      }
      if (existing.status === nextStatus) {
        return { brief: mapBoardBrief(existing), changed: false };
      }

      const completedAt = nextStatus === 'done' ? ts : null;
      this.db
        .prepare('UPDATE board_briefs SET status = ?, completed_at = ? WHERE id = ?')
        .run(nextStatus, completedAt, briefId);

      const row = this.db
        .prepare('SELECT * FROM board_briefs WHERE id = ?')
        .get(briefId) as unknown as BoardBriefRow;
      return { brief: mapBoardBrief(row), changed: true };
    });

    if (result.changed) {
      this.emit('brief:changed', result.brief.boardId, result.brief.id, ts);
    }
    return result.brief;
  }

  async deleteBoardBrief(briefId: string): Promise<void> {
    const ts = nowIso();
    const boardId = this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT board_id FROM board_briefs WHERE id = ?')
        .get(briefId) as { board_id: string } | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Brief not found: ${briefId}`);
      }
      this.db.prepare('DELETE FROM board_briefs WHERE id = ?').run(briefId);
      return existing.board_id;
    });
    this.emit('brief:deleted', boardId, briefId, ts);
  }

  async listFlows(boardId: string): Promise<Flow[]> {
    const board = this.db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
      | { id: string }
      | undefined;
    if (!board) {
      throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
    }
    const rows = this.db
      .prepare('SELECT * FROM flows WHERE board_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(boardId) as unknown as FlowRow[];
    return rows.map(mapFlow);
  }

  async getFlow(flowId: string): Promise<Flow | null> {
    const row = this.db.prepare('SELECT * FROM flows WHERE id = ?').get(flowId) as
      | FlowRow
      | undefined;
    return row ? mapFlow(row) : null;
  }

  async createFlow(input: CreateFlowInput): Promise<Flow> {
    const fromArtboardId = validateNonEmpty(input.fromArtboardId, 'fromArtboardId');
    const toArtboardId = validateNonEmpty(input.toArtboardId, 'toArtboardId');
    if (fromArtboardId === toArtboardId) {
      throw new StoreError('VALIDATION_ERROR', 'Flow cannot target the same artboard');
    }
    const triggerSelector = validateFlowTriggerSelector(input.triggerSelector);
    const triggerSnippet = validateFlowTriggerSnippet(input.triggerSnippet);
    const label = validateFlowLabel(input.label);
    const transition = validateFlowTransition(input.transition);
    const id = randomUUID();
    const ts = nowIso();

    const flow = this.withTransaction(() => {
      const board = this.db.prepare('SELECT id FROM boards WHERE id = ?').get(input.boardId) as
        | { id: string }
        | undefined;
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
      }
      const fromArt = this.db
        .prepare('SELECT id, board_id FROM artboards WHERE id = ?')
        .get(fromArtboardId) as { id: string; board_id: string } | undefined;
      if (!fromArt) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${fromArtboardId}`);
      }
      if (fromArt.board_id !== input.boardId) {
        throw new StoreError(
          'VALIDATION_ERROR',
          `Artboard ${fromArtboardId} does not belong to board ${input.boardId}`,
        );
      }
      const toArt = this.db
        .prepare('SELECT id, board_id FROM artboards WHERE id = ?')
        .get(toArtboardId) as { id: string; board_id: string } | undefined;
      if (!toArt) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${toArtboardId}`);
      }
      if (toArt.board_id !== input.boardId) {
        throw new StoreError(
          'VALIDATION_ERROR',
          `Artboard ${toArtboardId} does not belong to board ${input.boardId}`,
        );
      }

      const countRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM flows WHERE board_id = ?')
        .get(input.boardId) as { cnt: number };
      if (Number(countRow.cnt) >= MAX_FLOWS_PER_BOARD) {
        throw new StoreError(
          'VALIDATION_ERROR',
          `Board ${input.boardId} has reached the maximum of ${MAX_FLOWS_PER_BOARD} flows`,
        );
      }

      if (triggerSelector !== null) {
        const dup = this.db
          .prepare('SELECT id FROM flows WHERE from_artboard_id = ? AND trigger_selector = ?')
          .get(fromArtboardId, triggerSelector) as { id: string } | undefined;
        if (dup) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `A flow already exists for trigger "${triggerSelector}" on artboard ${fromArtboardId}`,
          );
        }
      } else {
        const dup = this.db
          .prepare(
            'SELECT id FROM flows WHERE from_artboard_id = ? AND to_artboard_id = ? AND trigger_selector IS NULL',
          )
          .get(fromArtboardId, toArtboardId) as { id: string } | undefined;
        if (dup) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `A screen-level flow from ${fromArtboardId} to ${toArtboardId} already exists`,
          );
        }
      }

      this.db
        .prepare(
          `INSERT INTO flows (
             id, board_id, from_artboard_id, to_artboard_id,
             trigger_selector, trigger_snippet, label, transition,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.boardId,
          fromArtboardId,
          toArtboardId,
          triggerSelector,
          triggerSnippet,
          label,
          transition,
          ts,
          ts,
        );

      const row = this.db.prepare('SELECT * FROM flows WHERE id = ?').get(id) as unknown as FlowRow;
      return mapFlow(row);
    });

    this.emit('flow:changed', flow.boardId, flow.id, ts);
    return flow;
  }

  async updateFlow(flowId: string, input: UpdateFlowInput): Promise<Flow> {
    const ts = nowIso();
    const updated = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT * FROM flows WHERE id = ?').get(flowId) as
        | FlowRow
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Flow not found: ${flowId}`);
      }

      let toArtboardId = existing.to_artboard_id;
      if (input.toArtboardId !== undefined) {
        const candidateId = validateNonEmpty(input.toArtboardId, 'toArtboardId');
        if (candidateId === existing.from_artboard_id) {
          throw new StoreError('VALIDATION_ERROR', 'Flow cannot target the same artboard');
        }
        const toArt = this.db
          .prepare('SELECT id, board_id FROM artboards WHERE id = ?')
          .get(candidateId) as { id: string; board_id: string } | undefined;
        if (!toArt) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${candidateId}`);
        }
        if (toArt.board_id !== existing.board_id) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `Artboard ${candidateId} does not belong to board ${existing.board_id}`,
          );
        }
        toArtboardId = candidateId;
      }

      const triggerSelector =
        input.triggerSelector !== undefined
          ? validateFlowTriggerSelector(input.triggerSelector)
          : existing.trigger_selector;
      const triggerSnippet =
        input.triggerSnippet !== undefined
          ? validateFlowTriggerSnippet(input.triggerSnippet)
          : existing.trigger_snippet;
      const label = input.label !== undefined ? validateFlowLabel(input.label) : existing.label;
      const transition =
        input.transition !== undefined
          ? validateFlowTransition(input.transition)
          : (existing.transition as Flow['transition']);

      if (triggerSelector !== null) {
        const dup = this.db
          .prepare(
            'SELECT id FROM flows WHERE from_artboard_id = ? AND trigger_selector = ? AND id != ?',
          )
          .get(existing.from_artboard_id, triggerSelector, flowId) as { id: string } | undefined;
        if (dup) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `A flow already exists for trigger "${triggerSelector}" on artboard ${existing.from_artboard_id}`,
          );
        }
      } else {
        const dup = this.db
          .prepare(
            'SELECT id FROM flows WHERE from_artboard_id = ? AND to_artboard_id = ? AND trigger_selector IS NULL AND id != ?',
          )
          .get(existing.from_artboard_id, toArtboardId, flowId) as { id: string } | undefined;
        if (dup) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `A screen-level flow from ${existing.from_artboard_id} to ${toArtboardId} already exists`,
          );
        }
      }

      this.db
        .prepare(
          `UPDATE flows
           SET to_artboard_id = ?, trigger_selector = ?, trigger_snippet = ?, label = ?, transition = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(toArtboardId, triggerSelector, triggerSnippet, label, transition, ts, flowId);

      const row = this.db
        .prepare('SELECT * FROM flows WHERE id = ?')
        .get(flowId) as unknown as FlowRow;
      return mapFlow(row);
    });

    this.emit('flow:changed', updated.boardId, updated.id, ts);
    return updated;
  }

  async deleteFlow(flowId: string): Promise<void> {
    const ts = nowIso();
    const boardId = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT board_id FROM flows WHERE id = ?').get(flowId) as
        | { board_id: string }
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Flow not found: ${flowId}`);
      }
      this.db.prepare('DELETE FROM flows WHERE id = ?').run(flowId);
      return existing.board_id;
    });
    this.emit('flow:deleted', boardId, flowId, ts);
  }
}
