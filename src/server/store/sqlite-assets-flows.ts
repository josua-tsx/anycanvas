import { randomUUID } from 'node:crypto';
import {
  type BoardFont,
  type BoardReference,
  type BoardReferenceKind,
  type BoardReferenceStatus,
  type CreateBoardFontInput,
  type CreateBoardReferenceInput,
  type CreateFlowInput,
  type Flow,
  MAX_FLOWS_PER_BOARD,
  StoreError,
  type UpdateFlowInput,
} from '../../shared/types.js';
import {
  type BoardFontRow,
  type BoardReferenceRow,
  type FlowRow,
  mapBoardFont,
  mapBoardReference,
  mapFlow,
} from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import {
  validateBoardTextSize,
  validateFlowLabel,
  validateFlowTransition,
  validateFlowTriggerSelector,
  validateFlowTriggerSnippet,
  validateFontFamily,
  validateFontFormat,
  validateFontStyle,
  validateFontWeight,
  validateNonEmpty,
  validatePositive,
  validateReferenceRole,
} from './store-validators.js';

export function createAssetsFlowsOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async listBoardReferences(boardId: string): Promise<BoardReference[]> {
      const rows = db
        .prepare(
          'SELECT * FROM board_references WHERE board_id = ? ORDER BY created_at ASC, id ASC',
        )
        .all(boardId) as unknown as BoardReferenceRow[];
      return rows.map(mapBoardReference);
    },

    async getBoardReference(referenceId: string): Promise<BoardReference | null> {
      const row = db.prepare('SELECT * FROM board_references WHERE id = ?').get(referenceId) as
        | BoardReferenceRow
        | undefined;
      return row ? mapBoardReference(row) : null;
    },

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

      const ref = withTransaction(() => {
        const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(input.boardId) as
          | { id: string }
          | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }
        db.prepare(
          `INSERT INTO board_references (
             id, board_id, filename, role, kind, mime_type, bytes,
             asset_key, extracted_text, preview_asset_keys_json, status, status_note, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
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

      emit('reference:changed', ref.boardId, ref.id, ts);
      return ref;
    },

    async deleteBoardReference(referenceId: string): Promise<void> {
      const ts = nowIso();
      const boardId = withTransaction(() => {
        const existing = db
          .prepare('SELECT board_id FROM board_references WHERE id = ?')
          .get(referenceId) as { board_id: string } | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Reference not found: ${referenceId}`);
        }
        db.prepare('DELETE FROM board_references WHERE id = ?').run(referenceId);
        return existing.board_id;
      });
      emit('reference:deleted', boardId, referenceId, ts);
    },

    async listBoardFonts(boardId: string): Promise<BoardFont[]> {
      const rows = db
        .prepare('SELECT * FROM board_fonts WHERE board_id = ? ORDER BY created_at ASC, id ASC')
        .all(boardId) as unknown as BoardFontRow[];
      return rows.map(mapBoardFont);
    },

    async getBoardFont(fontId: string): Promise<BoardFont | null> {
      const row = db.prepare('SELECT * FROM board_fonts WHERE id = ?').get(fontId) as
        | BoardFontRow
        | undefined;
      return row ? mapBoardFont(row) : null;
    },

    async createBoardFont(input: CreateBoardFontInput): Promise<BoardFont> {
      const family = validateFontFamily(input.family);
      const format = validateFontFormat(input.format);
      const weight = validateFontWeight(input.weight);
      const style = validateFontStyle(input.style);
      const assetKey = validateNonEmpty(input.assetKey, 'assetKey');
      const bytes = validatePositive(input.bytes, 'bytes');
      const id = randomUUID();
      const ts = nowIso();

      const font = withTransaction(() => {
        const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(input.boardId) as
          | { id: string }
          | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }
        db.prepare(
          `INSERT INTO board_fonts (
             id, board_id, family, format, weight, style, asset_key, bytes, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, input.boardId, family, format, weight, style, assetKey, bytes, ts);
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

      emit('font:changed', font.boardId, font.id, ts);
      return font;
    },

    async deleteBoardFont(fontId: string): Promise<void> {
      const ts = nowIso();
      const boardId = withTransaction(() => {
        const existing = db.prepare('SELECT board_id FROM board_fonts WHERE id = ?').get(fontId) as
          | { board_id: string }
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Font not found: ${fontId}`);
        }
        db.prepare('DELETE FROM board_fonts WHERE id = ?').run(fontId);
        return existing.board_id;
      });
      emit('font:deleted', boardId, fontId, ts);
    },

    async listFlows(boardId: string): Promise<Flow[]> {
      const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
        | { id: string }
        | undefined;
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
      }
      const rows = db
        .prepare('SELECT * FROM flows WHERE board_id = ? ORDER BY created_at ASC, rowid ASC')
        .all(boardId) as unknown as FlowRow[];
      return rows.map(mapFlow);
    },

    async getFlow(flowId: string): Promise<Flow | null> {
      const row = db.prepare('SELECT * FROM flows WHERE id = ?').get(flowId) as FlowRow | undefined;
      return row ? mapFlow(row) : null;
    },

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

      const flow = withTransaction(() => {
        const board = db
          .prepare('SELECT id, workspace_id FROM boards WHERE id = ?')
          .get(input.boardId) as { id: string; workspace_id: string } | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }
        const fromArt = db
          .prepare(
            'SELECT a.id, a.board_id, b.workspace_id FROM artboards a JOIN boards b ON b.id = a.board_id WHERE a.id = ?',
          )
          .get(fromArtboardId) as
          | { id: string; board_id: string; workspace_id: string }
          | undefined;
        if (!fromArt || fromArt.workspace_id !== board.workspace_id) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${fromArtboardId}`);
        }
        if (fromArt.board_id !== input.boardId) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `Artboard ${fromArtboardId} does not belong to board ${input.boardId}`,
          );
        }
        const toArt = db
          .prepare(
            'SELECT a.id, a.board_id, b.workspace_id FROM artboards a JOIN boards b ON b.id = a.board_id WHERE a.id = ?',
          )
          .get(toArtboardId) as { id: string; board_id: string; workspace_id: string } | undefined;
        if (!toArt || toArt.workspace_id !== board.workspace_id) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${toArtboardId}`);
        }
        if (toArt.board_id !== input.boardId) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `Artboard ${toArtboardId} does not belong to board ${input.boardId}`,
          );
        }

        const countRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM flows WHERE board_id = ?')
          .get(input.boardId) as { cnt: number };
        if (Number(countRow.cnt) >= MAX_FLOWS_PER_BOARD) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `Board ${input.boardId} has reached the maximum of ${MAX_FLOWS_PER_BOARD} flows`,
          );
        }

        if (triggerSelector !== null) {
          const dup = db
            .prepare('SELECT id FROM flows WHERE from_artboard_id = ? AND trigger_selector = ?')
            .get(fromArtboardId, triggerSelector) as { id: string } | undefined;
          if (dup) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `A flow already exists for trigger "${triggerSelector}" on artboard ${fromArtboardId}`,
            );
          }
        } else {
          const dup = db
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

        db.prepare(
          `INSERT INTO flows (
             id, board_id, from_artboard_id, to_artboard_id,
             trigger_selector, trigger_snippet, label, transition,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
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

        const row = db.prepare('SELECT * FROM flows WHERE id = ?').get(id) as unknown as FlowRow;
        return mapFlow(row);
      });

      emit('flow:changed', flow.boardId, flow.id, ts);
      return flow;
    },

    async updateFlow(flowId: string, input: UpdateFlowInput): Promise<Flow> {
      const ts = nowIso();
      const updated = withTransaction(() => {
        const existing = db
          .prepare(
            'SELECT f.*, b.workspace_id FROM flows f JOIN boards b ON b.id = f.board_id WHERE f.id = ?',
          )
          .get(flowId) as (FlowRow & { workspace_id: string }) | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Flow not found: ${flowId}`);
        }

        let toArtboardId = existing.to_artboard_id;
        if (input.toArtboardId !== undefined) {
          const candidateId = validateNonEmpty(input.toArtboardId, 'toArtboardId');
          if (candidateId === existing.from_artboard_id) {
            throw new StoreError('VALIDATION_ERROR', 'Flow cannot target the same artboard');
          }
          const toArt = db
            .prepare(
              'SELECT a.id, a.board_id, b.workspace_id FROM artboards a JOIN boards b ON b.id = a.board_id WHERE a.id = ?',
            )
            .get(candidateId) as { id: string; board_id: string; workspace_id: string } | undefined;
          if (!toArt || toArt.workspace_id !== existing.workspace_id) {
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
          const dup = db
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
          const dup = db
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

        db.prepare(
          `UPDATE flows
           SET to_artboard_id = ?, trigger_selector = ?, trigger_snippet = ?, label = ?, transition = ?, updated_at = ?
           WHERE id = ?`,
        ).run(toArtboardId, triggerSelector, triggerSnippet, label, transition, ts, flowId);

        const row = db
          .prepare('SELECT * FROM flows WHERE id = ?')
          .get(flowId) as unknown as FlowRow;
        return mapFlow(row);
      });

      emit('flow:changed', updated.boardId, updated.id, ts);
      return updated;
    },

    async deleteFlow(flowId: string): Promise<void> {
      const ts = nowIso();
      const boardId = withTransaction(() => {
        const existing = db.prepare('SELECT board_id FROM flows WHERE id = ?').get(flowId) as
          | { board_id: string }
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Flow not found: ${flowId}`);
        }
        db.prepare('DELETE FROM flows WHERE id = ?').run(flowId);
        return existing.board_id;
      });
      emit('flow:deleted', boardId, flowId, ts);
    },
  };
}
