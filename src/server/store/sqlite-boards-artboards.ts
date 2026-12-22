import { randomUUID } from 'node:crypto';
import { applyArtboardHtmlEdits } from '../../shared/artboard-html-patch.js';
import { isDesignSkillId } from '../../shared/design-skills.js';
import {
  isArtboardInSection,
  SECTION_PADDING_BOTTOM,
  SECTION_PADDING_TOP,
  SECTION_PADDING_X,
} from '../../shared/section-geometry.js';
import {
  type Artboard,
  type ArtboardStatus,
  type ArtboardVersion,
  AUTO_STAGGER_GAP_PX,
  type Board,
  type BoardFont,
  type BoardPreviewPayload,
  type BoardVersionEntry,
  type CreateArtboardInput,
  type CreateArtboardsBatchInput,
  type CreateArtboardsBatchResult,
  type CreateBoardInput,
  type Flow,
  LOCAL_WORKSPACE_ID,
  MAX_FLOWS_PER_BOARD,
  MIN_SECTION_HEIGHT,
  MIN_SECTION_WIDTH,
  StoreError,
  type UpdateArtboardInput,
  type UpdateArtboardLayoutInput,
  type UpdateBoardInput,
  VIEWPORT_HEIGHTS,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import { quotaLimitMessage } from '../quota-messages.js';
import {
  deleteFlowStartForLegacyClear,
  normalizeFlowStartPositions,
  syncLegacyPrototypeStartFromFlowStarts,
  upsertFlowStartFromLegacyPrototypeStart,
} from './sqlite-flow-starts.js';
import { resolveBoardPageId } from './sqlite-pages.js';
import {
  type ArtboardRow,
  type ArtboardVersionRow,
  type BoardRow,
  type BoardSectionRow,
  type BoardVersionEntryRow,
  type FlowRow,
  mapArtboard,
  mapBoard,
  mapBoardSection,
  mapBoardVersionEntry,
  mapFlow,
  mapVersion,
} from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import {
  normalizeSource,
  validateArtboardStatus,
  validateBoardTextSize,
  validateFinite,
  validateFlowLabel,
  validateFlowTransition,
  validateFlowTriggerSelector,
  validateFlowTriggerSnippet,
  validateHtmlSize,
  validateNonEmpty,
  validatePositive,
  validateTweakControls,
  validateViewportPreset,
} from './store-validators.js';

export function createBoardsArtboardsOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async listBoards(workspaceId?: string): Promise<Board[]> {
      const rows = (workspaceId !== undefined
        ? db
            .prepare(
              `SELECT boards.*, (SELECT COUNT(*) FROM artboards a WHERE a.board_id = boards.id) AS artboard_count
               FROM boards
               WHERE workspace_id = ?
               ORDER BY created_at ASC, id ASC`,
            )
            .all(workspaceId)
        : db
            .prepare(
              `SELECT boards.*, (SELECT COUNT(*) FROM artboards a WHERE a.board_id = boards.id) AS artboard_count
               FROM boards
               ORDER BY created_at ASC, id ASC`,
            )
            .all()) as unknown as BoardRow[];
      return rows.map(mapBoard);
    },

    async getBoard(boardId: string): Promise<Board | null> {
      const row = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as
        | BoardRow
        | undefined;
      return row ? mapBoard(row) : null;
    },

    async createBoard(input: CreateBoardInput): Promise<Board> {
      const name = validateNonEmpty(input.name, 'name');
      const workspaceId = input.workspaceId ?? LOCAL_WORKSPACE_ID;
      const designMd = validateBoardTextSize(input.designMd ?? '', 'designMd');
      const tokensCss = validateBoardTextSize(input.tokensCss ?? '', 'tokensCss');
      const designSkillId = input.designSkillId ?? 'neutral';
      if (!isDesignSkillId(designSkillId)) {
        throw new StoreError('VALIDATION_ERROR', `Unknown designSkillId: ${String(designSkillId)}`);
      }
      const linkedDesignMdPath = input.linkedDesignMdPath ?? null;
      const id = randomUUID();
      const ts = nowIso();

      const board = withTransaction(() => {
        if (input.maxBoards !== undefined) {
          const countRow = db
            .prepare('SELECT COUNT(*) AS cnt FROM boards WHERE workspace_id = ?')
            .get(workspaceId) as { cnt: number };
          if (countRow.cnt >= input.maxBoards) {
            throw new StoreError(
              'QUOTA_EXCEEDED',
              quotaLimitMessage({
                subject: 'Workspace board',
                unit: 'boards',
                current: countRow.cnt,
                limit: input.maxBoards,
              }),
            );
          }
        }
        db.prepare(
          `INSERT INTO boards (id, workspace_id, name, design_md, linked_design_md_path, tokens_css, design_skill_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          workspaceId,
          name,
          designMd,
          linkedDesignMdPath,
          tokensCss,
          designSkillId,
          ts,
          ts,
        );
        db.prepare(
          `INSERT INTO board_pages (id, board_id, name, position, created_at, updated_at)
           VALUES (?, ?, 'Page 1', 0, ?, ?)`,
        ).run(randomUUID(), id, ts, ts);
        const row = db.prepare('SELECT * FROM boards WHERE id = ?').get(id) as unknown as BoardRow;
        return mapBoard(row);
      });

      emit('board:changed', board.id, board.id, ts);
      return board;
    },

    async updateBoard(boardId: string, input: UpdateBoardInput): Promise<Board> {
      const ts = nowIso();
      let markedDecidedArtboardId: string | null = null;
      let syncedFlowStartId: string | null = null;
      let deletedFlowStartId: string | null = null;
      const updated = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as
          | BoardRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }

        const name =
          input.name !== undefined ? validateNonEmpty(input.name, 'name') : existing.name;
        const designMd =
          input.designMd !== undefined
            ? validateBoardTextSize(input.designMd, 'designMd')
            : existing.design_md;
        const tokensCss =
          input.tokensCss !== undefined
            ? validateBoardTextSize(input.tokensCss, 'tokensCss')
            : existing.tokens_css;
        const designSkillId =
          input.designSkillId !== undefined
            ? input.designSkillId
            : (existing.design_skill_id ?? 'neutral');
        if (!isDesignSkillId(designSkillId)) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `Unknown designSkillId: ${String(designSkillId)}`,
          );
        }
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
            const targetArt = db
              .prepare(
                'SELECT a.id, a.board_id, b.workspace_id FROM artboards a JOIN boards b ON b.id = a.board_id WHERE a.id = ?',
              )
              .get(candidateId) as
              | { id: string; board_id: string; workspace_id: string }
              | undefined;
            if (targetArt && targetArt.workspace_id !== existing.workspace_id) {
              throw new StoreError('NOT_FOUND', `Artboard not found: ${candidateId}`);
            }
            if (!targetArt || targetArt.board_id !== boardId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `Artboard ${candidateId} does not belong to board ${boardId}`,
              );
            }
            decidedArtboardId = candidateId;
            const res = db
              .prepare(
                "UPDATE artboards SET status = 'decided', updated_at = ? WHERE id = ? AND status != 'decided'",
              )
              .run(ts, candidateId);
            if (Number(res.changes) > 0) {
              markedDecidedArtboardId = candidateId;
            }
          }
        }

        let prototypeStartArtboardId = existing.prototype_start_artboard_id ?? null;
        if (input.prototypeStartArtboardId !== undefined) {
          if (input.prototypeStartArtboardId === null) {
            prototypeStartArtboardId = null;
            deletedFlowStartId = deleteFlowStartForLegacyClear(
              db,
              boardId,
              existing.prototype_start_artboard_id ?? null,
            );
          } else {
            const candidateId = validateNonEmpty(
              input.prototypeStartArtboardId,
              'prototypeStartArtboardId',
            );
            const targetArt = db
              .prepare(
                'SELECT a.id, a.board_id, b.workspace_id FROM artboards a JOIN boards b ON b.id = a.board_id WHERE a.id = ?',
              )
              .get(candidateId) as
              | { id: string; board_id: string; workspace_id: string }
              | undefined;
            if (targetArt && targetArt.workspace_id !== existing.workspace_id) {
              throw new StoreError('NOT_FOUND', `Artboard not found: ${candidateId}`);
            }
            if (!targetArt || targetArt.board_id !== boardId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `Artboard ${candidateId} does not belong to board ${boardId}`,
              );
            }
            prototypeStartArtboardId = candidateId;
            syncedFlowStartId = upsertFlowStartFromLegacyPrototypeStart(
              db,
              boardId,
              candidateId,
              ts,
            );
          }
        }

        db.prepare(
          `UPDATE boards
           SET name = ?, design_md = ?, linked_design_md_path = ?, tokens_css = ?, design_skill_id = ?, decided_artboard_id = ?, prototype_start_artboard_id = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          name,
          designMd,
          linkedDesignMdPath,
          tokensCss,
          designSkillId,
          decidedArtboardId,
          prototypeStartArtboardId,
          ts,
          boardId,
        );

        const row = db
          .prepare('SELECT * FROM boards WHERE id = ?')
          .get(boardId) as unknown as BoardRow;
        return mapBoard(row);
      });

      emit('board:changed', updated.id, updated.id, ts);
      if (markedDecidedArtboardId !== null) {
        emit('artboard:changed', updated.id, markedDecidedArtboardId, ts);
      }
      if (syncedFlowStartId !== null) {
        emit('flow-start:changed', updated.id, syncedFlowStartId, ts);
      }
      if (deletedFlowStartId !== null) {
        emit('flow-start:deleted', updated.id, deletedFlowStartId, ts);
      }
      return updated;
    },

    async deleteBoard(boardId: string): Promise<void> {
      const ts = nowIso();
      const workspaceId = withTransaction(() => {
        const existing = db.prepare('SELECT workspace_id FROM boards WHERE id = ?').get(boardId) as
          | { workspace_id: string }
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }
        db.prepare('DELETE FROM boards WHERE id = ?').run(boardId);
        return existing.workspace_id ?? LOCAL_WORKSPACE_ID;
      });
      emit('board:deleted', boardId, boardId, ts, { workspaceId });
    },

    async listArtboards(boardId: string): Promise<Artboard[]> {
      const rows = db
        .prepare('SELECT * FROM artboards WHERE board_id = ? ORDER BY created_at ASC, rowid ASC')
        .all(boardId) as unknown as ArtboardRow[];
      return rows.map(mapArtboard);
    },

    async getArtboard(artboardId: string): Promise<Artboard | null> {
      const row = db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
        | ArtboardRow
        | undefined;
      return row ? mapArtboard(row) : null;
    },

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
          : VIEWPORT_HEIGHTS[viewportPreset];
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
      const status = input.status !== undefined ? validateArtboardStatus(input.status) : 'draft';
      const sectionId =
        input.sectionId !== undefined ? validateNonEmpty(input.sectionId, 'sectionId') : null;
      const note = input.note ?? null;
      const ts = nowIso();

      const { artboard, created, expandedSectionId } = withTransaction(() => {
        const boardExists = db
          .prepare('SELECT id, workspace_id FROM boards WHERE id = ?')
          .get(input.boardId) as { id: string; workspace_id: string } | undefined;
        if (!boardExists) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }

        if (idempotencyKey !== null) {
          const existing = db
            .prepare('SELECT * FROM artboards WHERE board_id = ? AND idempotency_key = ?')
            .get(input.boardId, idempotencyKey) as ArtboardRow | undefined;
          if (existing) {
            return { artboard: mapArtboard(existing), created: false, expandedSectionId: null };
          }
        }

        if (input.maxArtboards !== undefined) {
          const countRow = db
            .prepare('SELECT COUNT(*) AS cnt FROM artboards WHERE board_id = ?')
            .get(input.boardId) as { cnt: number };
          if (countRow.cnt >= input.maxArtboards) {
            throw new StoreError(
              'QUOTA_EXCEEDED',
              quotaLimitMessage({
                subject: 'Board artboard',
                unit: 'artboards',
                current: countRow.cnt,
                limit: input.maxArtboards,
              }),
            );
          }
        }

        let x: number;
        let y: number;
        let pageId: string;
        let expandedSecId: string | null = null;

        if (sectionId !== null) {
          const secRow = db
            .prepare(
              'SELECT s.*, b.workspace_id AS board_workspace_id FROM board_sections s JOIN boards b ON b.id = s.board_id WHERE s.id = ?',
            )
            .get(sectionId) as (BoardSectionRow & { board_workspace_id: string }) | undefined;
          if (!secRow || secRow.board_workspace_id !== boardExists.workspace_id) {
            throw new StoreError('NOT_FOUND', `Section not found: ${sectionId}`);
          }
          if (secRow.board_id !== input.boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Section ${sectionId} does not belong to board ${input.boardId}`,
            );
          }
          const sectionPageId =
            secRow.page_id ??
            resolveBoardPageId(db, input.boardId, boardExists.workspace_id, undefined, ts);
          if (input.pageId !== undefined) {
            const explicitPageId = resolveBoardPageId(
              db,
              input.boardId,
              boardExists.workspace_id,
              input.pageId,
              ts,
            );
            if (explicitPageId !== sectionPageId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `pageId ${explicitPageId} conflicts with section ${sectionId} on page ${sectionPageId}`,
              );
            }
          }
          pageId = sectionPageId;
          const section = mapBoardSection(secRow);
          const boardArtboards = (
            db
              .prepare(
                'SELECT * FROM artboards WHERE board_id = ? AND page_id = ? ORDER BY created_at ASC, rowid ASC',
              )
              .all(input.boardId, pageId) as unknown as ArtboardRow[]
          ).map(mapArtboard);
          const inSection = boardArtboards.filter((a) => isArtboardInSection(a, section));

          if (input.x !== undefined) {
            x = validateFinite(input.x, 'x');
          } else if (inSection.length > 0) {
            x = Math.max(...inSection.map((a) => a.x + a.width)) + AUTO_STAGGER_GAP_PX;
          } else {
            x = section.x + SECTION_PADDING_X;
          }
          y =
            input.y !== undefined ? validateFinite(input.y, 'y') : section.y + SECTION_PADDING_TOP;

          const minLeft = Math.min(section.x, x - SECTION_PADDING_X);
          const minTop = Math.min(section.y, y - SECTION_PADDING_TOP);
          const maxRight = Math.max(section.x + section.width, x + width + SECTION_PADDING_X);
          const maxBottom = Math.max(
            section.y + section.height,
            y + height + SECTION_PADDING_BOTTOM,
          );
          const nextWidth = Math.max(MIN_SECTION_WIDTH, maxRight - minLeft);
          const nextHeight = Math.max(MIN_SECTION_HEIGHT, maxBottom - minTop);

          if (
            minLeft !== section.x ||
            minTop !== section.y ||
            nextWidth !== section.width ||
            nextHeight !== section.height
          ) {
            db.prepare(
              `UPDATE board_sections
               SET x = ?, y = ?, width = ?, height = ?, updated_at = ?
               WHERE id = ?`,
            ).run(minLeft, minTop, nextWidth, nextHeight, ts, section.id);
            expandedSecId = section.id;
          }
        } else {
          pageId = resolveBoardPageId(
            db,
            input.boardId,
            boardExists.workspace_id,
            input.pageId,
            ts,
          );
          if (input.x !== undefined) {
            x = validateFinite(input.x, 'x');
          } else {
            const rightRow = db
              .prepare(
                'SELECT MAX(x + width) AS max_right FROM artboards WHERE board_id = ? AND page_id = ?',
              )
              .get(input.boardId, pageId) as { max_right: number | null } | undefined;
            x =
              rightRow && rightRow.max_right !== null
                ? rightRow.max_right + AUTO_STAGGER_GAP_PX
                : 0;
          }

          y = input.y !== undefined ? validateFinite(input.y, 'y') : 0;
        }

        const artboardId = randomUUID();
        const versionId = randomUUID();

        db.prepare(
          `INSERT INTO artboards (
             id, board_id, page_id, idempotency_key, title, html, tokens_css, tweak_controls_json,
             x, y, width, height, viewport_preset, status, source_json,
             current_version_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          artboardId,
          input.boardId,
          pageId,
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
          status,
          sourceJson,
          versionId,
          ts,
          ts,
        );

        db.prepare(
          `INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(versionId, artboardId, 1, input.html, note, sourceJson, ts);

        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, input.boardId);

        const row = db
          .prepare('SELECT * FROM artboards WHERE id = ?')
          .get(artboardId) as unknown as ArtboardRow;
        return { artboard: mapArtboard(row), created: true, expandedSectionId: expandedSecId };
      });

      if (created) {
        emit('artboard:changed', artboard.boardId, artboard.id, ts);
      }
      if (expandedSectionId !== null) {
        emit('section:updated', artboard.boardId, expandedSectionId, ts);
      }
      return artboard;
    },

    async createArtboardsBatch(
      input: CreateArtboardsBatchInput,
    ): Promise<CreateArtboardsBatchResult> {
      if (!Array.isArray(input.screens) || input.screens.length < 1) {
        throw new StoreError('VALIDATION_ERROR', 'screens must contain at least 1 item.');
      }
      if (input.screens.length > 12) {
        throw new StoreError('VALIDATION_ERROR', 'screens must contain at most 12 items.');
      }

      const refs = new Set<string>();
      const batchKeys = new Set<string>();
      for (const screen of input.screens) {
        validateNonEmpty(screen.title, 'screens[].title');
        validateHtmlSize(screen.html);
        if (screen.ref !== undefined) {
          const ref = validateNonEmpty(screen.ref, 'screens[].ref');
          if (refs.has(ref)) {
            throw new StoreError('VALIDATION_ERROR', `Duplicate screen ref: ${ref}`);
          }
          refs.add(ref);
        }
        const key =
          typeof screen.idempotencyKey === 'string' && screen.idempotencyKey.trim().length > 0
            ? screen.idempotencyKey.trim()
            : null;
        if (key !== null) {
          if (batchKeys.has(key)) {
            throw new StoreError('VALIDATION_ERROR', `Duplicate idempotencyKey in batch: ${key}`);
          }
          batchKeys.add(key);
        }
      }

      const flows = input.flows ?? [];
      for (const flow of flows) {
        const fromCount =
          Number(flow.fromRef !== undefined) + Number(flow.fromArtboardId !== undefined);
        const toCount = Number(flow.toRef !== undefined) + Number(flow.toArtboardId !== undefined);
        if (fromCount !== 1 || toCount !== 1) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'Each flow requires exactly one of fromRef/fromArtboardId and one of toRef/toArtboardId.',
          );
        }
      }

      const ts = nowIso();
      const pendingEmits: Array<{
        type:
          | 'artboard:changed'
          | 'flow:changed'
          | 'flow-start:changed'
          | 'board:changed'
          | 'section:updated';
        boardId: string;
        entityId: string;
      }> = [];

      const result = withTransaction(() => {
        const boardRow = db.prepare('SELECT * FROM boards WHERE id = ?').get(input.boardId) as
          | BoardRow
          | undefined;
        if (!boardRow) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }
        const boardWorkspaceId = boardRow.workspace_id ?? LOCAL_WORKSPACE_ID;

        let batchPageId: string;
        let targetSection: ReturnType<typeof mapBoardSection> | null = null;
        let sectionCursorRight: number | null = null;
        let sectionBounds: { left: number; top: number; right: number; bottom: number } | null =
          null;

        if (input.sectionId !== undefined) {
          const trimmedSectionId = validateNonEmpty(input.sectionId, 'sectionId');
          const secRow = db
            .prepare(
              'SELECT s.*, b.workspace_id AS board_workspace_id FROM board_sections s JOIN boards b ON b.id = s.board_id WHERE s.id = ?',
            )
            .get(trimmedSectionId) as
            | (BoardSectionRow & { board_workspace_id: string })
            | undefined;
          if (!secRow || (secRow.board_workspace_id ?? LOCAL_WORKSPACE_ID) !== boardWorkspaceId) {
            throw new StoreError('NOT_FOUND', `Section not found: ${trimmedSectionId}`);
          }
          if (secRow.board_id !== input.boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Section ${trimmedSectionId} does not belong to board ${input.boardId}`,
            );
          }
          const sectionPageId =
            secRow.page_id ??
            resolveBoardPageId(db, input.boardId, boardWorkspaceId, undefined, ts);
          if (input.pageId !== undefined) {
            const explicitPageId = resolveBoardPageId(
              db,
              input.boardId,
              boardWorkspaceId,
              input.pageId,
              ts,
            );
            if (explicitPageId !== sectionPageId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `pageId ${explicitPageId} conflicts with section ${trimmedSectionId} on page ${sectionPageId}`,
              );
            }
          }
          batchPageId = sectionPageId;
          targetSection = mapBoardSection(secRow);
          const pageArtboards = (
            db
              .prepare(
                'SELECT * FROM artboards WHERE board_id = ? AND page_id = ? ORDER BY created_at ASC, rowid ASC',
              )
              .all(input.boardId, batchPageId) as unknown as ArtboardRow[]
          ).map(mapArtboard);
          const inSection = pageArtboards.filter((a) => isArtboardInSection(a, targetSection!));
          sectionCursorRight =
            inSection.length > 0 ? Math.max(...inSection.map((a) => a.x + a.width)) : null;
          sectionBounds = {
            left: targetSection.x,
            top: targetSection.y,
            right: targetSection.x + targetSection.width,
            bottom: targetSection.y + targetSection.height,
          };
        } else {
          batchPageId = resolveBoardPageId(db, input.boardId, boardWorkspaceId, input.pageId, ts);
        }

        const countRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM artboards WHERE board_id = ?')
          .get(input.boardId) as { cnt: number };
        let liveCount = Number(countRow.cnt);
        const newScreenCount = input.screens.filter((screen) => {
          const key =
            typeof screen.idempotencyKey === 'string' && screen.idempotencyKey.trim().length > 0
              ? screen.idempotencyKey.trim()
              : null;
          if (key === null) {
            return true;
          }
          const existing = db
            .prepare('SELECT id FROM artboards WHERE board_id = ? AND idempotency_key = ?')
            .get(input.boardId, key) as { id: string } | undefined;
          return existing === undefined;
        }).length;
        if (input.maxArtboards !== undefined && liveCount + newScreenCount > input.maxArtboards) {
          throw new StoreError(
            'QUOTA_EXCEEDED',
            quotaLimitMessage({
              subject: 'Board artboard',
              unit: 'artboards',
              current: liveCount,
              limit: input.maxArtboards,
            }),
          );
        }

        const artboards: Artboard[] = [];
        const reusedArtboardIds: string[] = [];
        const refToId = new Map<string, string>();

        for (const screen of input.screens) {
          const decided =
            input.decidedRef !== undefined &&
            screen.ref !== undefined &&
            screen.ref.trim() === input.decidedRef.trim();
          const insertInput: CreateArtboardInput = {
            boardId: input.boardId,
            title: screen.title,
            html: screen.html,
            ...(screen.idempotencyKey !== undefined
              ? { idempotencyKey: screen.idempotencyKey }
              : {}),
            ...(screen.tokensCss !== undefined ? { tokensCss: screen.tokensCss } : {}),
            ...(screen.tweakControls !== undefined ? { tweakControls: screen.tweakControls } : {}),
            ...(screen.x !== undefined ? { x: screen.x } : {}),
            ...(screen.y !== undefined ? { y: screen.y } : {}),
            ...(screen.width !== undefined ? { width: screen.width } : {}),
            ...(screen.height !== undefined ? { height: screen.height } : {}),
            ...(screen.viewportPreset !== undefined
              ? { viewportPreset: screen.viewportPreset }
              : {}),
            status: decided ? 'decided' : screen.status,
            ...(screen.source !== undefined ? { source: screen.source } : {}),
            ...(screen.note !== undefined ? { note: screen.note } : {}),
          };

          const title = validateNonEmpty(insertInput.title, 'title');
          validateHtmlSize(insertInput.html);
          const viewportPreset = validateViewportPreset(insertInput.viewportPreset ?? 'desktop');
          const width =
            insertInput.width !== undefined
              ? validatePositive(insertInput.width, 'width')
              : VIEWPORT_WIDTHS[viewportPreset];
          const height =
            insertInput.height !== undefined
              ? validatePositive(insertInput.height, 'height')
              : VIEWPORT_HEIGHTS[viewportPreset];
          const idempotencyKey =
            typeof insertInput.idempotencyKey === 'string' &&
            insertInput.idempotencyKey.trim().length > 0
              ? insertInput.idempotencyKey.trim()
              : null;
          const tokensCss = insertInput.tokensCss ?? null;
          const tweakControlsJson = JSON.stringify(
            insertInput.tweakControls !== undefined
              ? validateTweakControls(insertInput.tweakControls)
              : [],
          );
          const source = normalizeSource(insertInput.source);
          const sourceJson = JSON.stringify(source);
          const status =
            insertInput.status !== undefined ? validateArtboardStatus(insertInput.status) : 'draft';
          const note = insertInput.note ?? null;

          if (idempotencyKey !== null) {
            const existing = db
              .prepare('SELECT * FROM artboards WHERE board_id = ? AND idempotency_key = ?')
              .get(input.boardId, idempotencyKey) as ArtboardRow | undefined;
            if (existing) {
              const mapped = mapArtboard(existing);
              artboards.push(mapped);
              reusedArtboardIds.push(mapped.id);
              if (screen.ref !== undefined) {
                refToId.set(screen.ref.trim(), mapped.id);
              }
              continue;
            }
          }

          let x: number;
          let y: number;
          if (targetSection !== null && sectionBounds !== null) {
            if (insertInput.x !== undefined) {
              x = validateFinite(insertInput.x, 'x');
            } else if (sectionCursorRight !== null) {
              x = sectionCursorRight + AUTO_STAGGER_GAP_PX;
            } else {
              x = targetSection.x + SECTION_PADDING_X;
            }
            y =
              insertInput.y !== undefined
                ? validateFinite(insertInput.y, 'y')
                : targetSection.y + SECTION_PADDING_TOP;
            sectionCursorRight = Math.max(sectionCursorRight ?? x + width, x + width);
            sectionBounds.left = Math.min(sectionBounds.left, x - SECTION_PADDING_X);
            sectionBounds.top = Math.min(sectionBounds.top, y - SECTION_PADDING_TOP);
            sectionBounds.right = Math.max(sectionBounds.right, x + width + SECTION_PADDING_X);
            sectionBounds.bottom = Math.max(
              sectionBounds.bottom,
              y + height + SECTION_PADDING_BOTTOM,
            );
          } else {
            if (insertInput.x !== undefined) {
              x = validateFinite(insertInput.x, 'x');
            } else {
              const rightRow = db
                .prepare(
                  'SELECT MAX(x + width) AS max_right FROM artboards WHERE board_id = ? AND page_id = ?',
                )
                .get(input.boardId, batchPageId) as { max_right: number | null } | undefined;
              x =
                rightRow && rightRow.max_right !== null
                  ? rightRow.max_right + AUTO_STAGGER_GAP_PX
                  : 0;
            }
            y = insertInput.y !== undefined ? validateFinite(insertInput.y, 'y') : 0;
          }

          const artboardId = randomUUID();
          const versionId = randomUUID();
          db.prepare(
            `INSERT INTO artboards (
               id, board_id, page_id, idempotency_key, title, html, tokens_css, tweak_controls_json,
               x, y, width, height, viewport_preset, status, source_json,
               current_version_id, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            artboardId,
            input.boardId,
            batchPageId,
            idempotencyKey,
            title,
            insertInput.html,
            tokensCss,
            tweakControlsJson,
            x,
            y,
            width,
            height,
            viewportPreset,
            status,
            sourceJson,
            versionId,
            ts,
            ts,
          );
          db.prepare(
            `INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(versionId, artboardId, 1, insertInput.html, note, sourceJson, ts);
          liveCount += 1;
          const row = db
            .prepare('SELECT * FROM artboards WHERE id = ?')
            .get(artboardId) as unknown as ArtboardRow;
          const mapped = mapArtboard(row);
          artboards.push(mapped);
          pendingEmits.push({
            type: 'artboard:changed',
            boardId: mapped.boardId,
            entityId: mapped.id,
          });
          if (screen.ref !== undefined) {
            refToId.set(screen.ref.trim(), mapped.id);
          }
        }

        if (targetSection !== null && sectionBounds !== null) {
          const nextWidth = Math.max(MIN_SECTION_WIDTH, sectionBounds.right - sectionBounds.left);
          const nextHeight = Math.max(MIN_SECTION_HEIGHT, sectionBounds.bottom - sectionBounds.top);
          if (
            sectionBounds.left !== targetSection.x ||
            sectionBounds.top !== targetSection.y ||
            nextWidth !== targetSection.width ||
            nextHeight !== targetSection.height
          ) {
            db.prepare(
              `UPDATE board_sections
               SET x = ?, y = ?, width = ?, height = ?, updated_at = ?
               WHERE id = ?`,
            ).run(
              sectionBounds.left,
              sectionBounds.top,
              nextWidth,
              nextHeight,
              ts,
              targetSection.id,
            );
            pendingEmits.push({
              type: 'section:updated',
              boardId: input.boardId,
              entityId: targetSection.id,
            });
          }
        }

        const resolveEndpoint = (
          kind: 'from' | 'to',
          ref: string | undefined,
          artboardId: string | undefined,
        ): string => {
          if (ref !== undefined) {
            const trimmed = validateNonEmpty(ref, `${kind}Ref`);
            const resolved = refToId.get(trimmed);
            if (!resolved) {
              throw new StoreError('NOT_FOUND', `Unknown ${kind}Ref: ${trimmed}`);
            }
            return resolved;
          }
          const id = validateNonEmpty(artboardId ?? '', `${kind}ArtboardId`);
          const art = db
            .prepare('SELECT a.id, a.board_id FROM artboards a WHERE a.id = ?')
            .get(id) as { id: string; board_id: string } | undefined;
          if (!art) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${id}`);
          }
          if (art.board_id !== input.boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Artboard ${id} does not belong to board ${input.boardId}`,
            );
          }
          return art.id;
        };

        const createdFlows: Flow[] = [];
        const flowCountRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM flows WHERE board_id = ?')
          .get(input.boardId) as { cnt: number };
        let flowCount = Number(flowCountRow.cnt);

        for (const flow of flows) {
          const fromArtboardId = resolveEndpoint('from', flow.fromRef, flow.fromArtboardId);
          const toArtboardId = resolveEndpoint('to', flow.toRef, flow.toArtboardId);
          if (fromArtboardId === toArtboardId) {
            throw new StoreError('VALIDATION_ERROR', 'Flow cannot target the same artboard');
          }
          const triggerSelector = validateFlowTriggerSelector(flow.triggerSelector);
          const triggerSnippet = validateFlowTriggerSnippet(flow.triggerSnippet);
          const label = validateFlowLabel(flow.label);
          const transition = validateFlowTransition(
            flow.transition as 'instant' | 'fade' | 'slide-left' | undefined,
          );

          const existingFlow =
            triggerSelector !== null
              ? (db
                  .prepare(
                    'SELECT * FROM flows WHERE from_artboard_id = ? AND to_artboard_id = ? AND trigger_selector = ?',
                  )
                  .get(fromArtboardId, toArtboardId, triggerSelector) as FlowRow | undefined)
              : (db
                  .prepare(
                    'SELECT * FROM flows WHERE from_artboard_id = ? AND to_artboard_id = ? AND trigger_selector IS NULL',
                  )
                  .get(fromArtboardId, toArtboardId) as FlowRow | undefined);
          if (existingFlow) {
            createdFlows.push(mapFlow(existingFlow));
            continue;
          }
          if (flowCount >= MAX_FLOWS_PER_BOARD) {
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
          }
          const flowId = randomUUID();
          db.prepare(
            `INSERT INTO flows (
               id, board_id, from_artboard_id, to_artboard_id,
               trigger_selector, trigger_snippet, label, transition,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            flowId,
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
          flowCount += 1;
          const flowRow = db
            .prepare('SELECT * FROM flows WHERE id = ?')
            .get(flowId) as unknown as FlowRow;
          createdFlows.push(mapFlow(flowRow));
          pendingEmits.push({
            type: 'flow:changed',
            boardId: input.boardId,
            entityId: flowId,
          });
        }

        const resolveBoardRef = (raw: string | undefined, field: string): string | undefined => {
          if (raw === undefined) {
            return undefined;
          }
          const trimmed = validateNonEmpty(raw, field);
          const id = refToId.get(trimmed);
          if (!id) {
            throw new StoreError('NOT_FOUND', `Unknown ${field}: ${trimmed}`);
          }
          return id;
        };
        const prototypeStartId = resolveBoardRef(input.prototypeStartRef, 'prototypeStartRef');
        const decidedId = resolveBoardRef(input.decidedRef, 'decidedRef');
        if (prototypeStartId !== undefined || decidedId !== undefined) {
          db.prepare(
            `UPDATE boards SET
               prototype_start_artboard_id = COALESCE(?, prototype_start_artboard_id),
               decided_artboard_id = COALESCE(?, decided_artboard_id),
               updated_at = ?
             WHERE id = ?`,
          ).run(prototypeStartId ?? null, decidedId ?? null, ts, input.boardId);
          if (prototypeStartId !== undefined) {
            const flowStartId = upsertFlowStartFromLegacyPrototypeStart(
              db,
              input.boardId,
              prototypeStartId,
              ts,
            );
            pendingEmits.push({
              type: 'flow-start:changed',
              boardId: input.boardId,
              entityId: flowStartId,
            });
          }
          pendingEmits.push({
            type: 'board:changed',
            boardId: input.boardId,
            entityId: input.boardId,
          });
        } else {
          db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, input.boardId);
        }

        const updatedBoard = db.prepare('SELECT * FROM boards WHERE id = ?').get(input.boardId) as
          | BoardRow
          | undefined;
        return {
          artboards,
          reusedArtboardIds,
          flows: createdFlows,
          board: mapBoard(updatedBoard!),
        };
      });

      for (const ev of pendingEmits) {
        emit(ev.type, ev.boardId, ev.entityId, ts);
      }
      return result;
    },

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
      let clearedBoardDecided = false;

      const updated = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
          | ArtboardRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
        }

        const title =
          input.title !== undefined ? validateNonEmpty(input.title, 'title') : existing.title;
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
        const status: ArtboardStatus =
          input.status !== undefined
            ? validateArtboardStatus(input.status)
            : existing.status === 'decided'
              ? 'decided'
              : 'draft';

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
          const maxRow = db
            .prepare(
              'SELECT MAX(version_number) AS max_ver FROM artboard_versions WHERE artboard_id = ?',
            )
            .get(artboardId) as { max_ver: number | null };
          const nextVersionNumber = (maxRow.max_ver ?? 0) + 1;
          currentVersionId = randomUUID();

          db.prepare(
            `INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            currentVersionId,
            artboardId,
            nextVersionNumber,
            html,
            input.note ?? null,
            sourceJson,
            ts,
          );
        }

        db.prepare(
          `UPDATE artboards
           SET title = ?, page_id = ?, html = ?, tokens_css = ?, tweak_controls_json = ?, width = ?, height = ?,
               viewport_preset = ?, status = ?, source_json = ?, current_version_id = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          title,
          nextPageId,
          html,
          tokensCss,
          tweakControlsJson,
          width,
          height,
          viewportPreset,
          status,
          sourceJson,
          currentVersionId,
          ts,
          artboardId,
        );

        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, existing.board_id);

        if (status === 'draft') {
          const boardRes = db
            .prepare(
              `UPDATE boards
               SET decided_artboard_id = NULL, updated_at = ?
               WHERE id = ? AND decided_artboard_id = ?`,
            )
            .run(ts, existing.board_id, artboardId);
          clearedBoardDecided = Number(boardRes.changes) > 0;
        }

        const row = db
          .prepare('SELECT * FROM artboards WHERE id = ?')
          .get(artboardId) as unknown as ArtboardRow;
        return mapArtboard(row);
      });

      emit('artboard:changed', updated.boardId, updated.id, ts);
      if (clearedBoardDecided) {
        emit('board:changed', updated.boardId, updated.boardId, ts);
      }
      return updated;
    },

    async updateArtboardLayout(
      artboardId: string,
      input: UpdateArtboardLayoutInput,
    ): Promise<Artboard> {
      const ts = nowIso();
      const updated = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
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

        db.prepare(
          `UPDATE artboards
           SET x = ?, y = ?, width = ?, height = ?, viewport_preset = ?, updated_at = ?
           WHERE id = ?`,
        ).run(x, y, width, height, viewportPreset, ts, artboardId);

        const row = db
          .prepare('SELECT * FROM artboards WHERE id = ?')
          .get(artboardId) as unknown as ArtboardRow;
        return mapArtboard(row);
      });

      emit('artboard:layout', updated.boardId, updated.id, ts, {
        layout: {
          x: updated.x,
          y: updated.y,
          width: updated.width,
          height: updated.height,
          viewportPreset: updated.viewportPreset,
          updatedAt: updated.updatedAt,
        },
      });
      return updated;
    },

    async deleteArtboard(artboardId: string): Promise<void> {
      const ts = nowIso();
      const { boardId, clearedBoardRef, deletedFlowIds, deletedFlowStartIds } = withTransaction(
        () => {
          const existing = db
            .prepare('SELECT board_id FROM artboards WHERE id = ?')
            .get(artboardId) as { board_id: string } | undefined;
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
          const flowRows = db
            .prepare('SELECT id FROM flows WHERE from_artboard_id = ? OR to_artboard_id = ?')
            .all(artboardId, artboardId) as Array<{ id: string }>;
          const flowStartRows = db
            .prepare('SELECT id FROM board_flow_starts WHERE artboard_id = ?')
            .all(artboardId) as Array<{ id: string }>;
          const clearDecidedRes = db
            .prepare(
              `UPDATE boards
               SET decided_artboard_id = NULL, updated_at = ?
               WHERE id = ? AND decided_artboard_id = ?`,
            )
            .run(ts, existing.board_id, artboardId);
          const clearStartRes = db
            .prepare(
              `UPDATE boards
               SET prototype_start_artboard_id = NULL, updated_at = ?
               WHERE id = ? AND prototype_start_artboard_id = ?`,
            )
            .run(ts, existing.board_id, artboardId);
          db.prepare('DELETE FROM artboards WHERE id = ?').run(artboardId);
          normalizeFlowStartPositions(db, existing.board_id);
          const syncedStart = syncLegacyPrototypeStartFromFlowStarts(db, existing.board_id, ts);
          db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, existing.board_id);
          return {
            boardId: existing.board_id,
            clearedBoardRef:
              Number(clearDecidedRes.changes) > 0 ||
              Number(clearStartRes.changes) > 0 ||
              syncedStart,
            deletedFlowIds: flowRows.map((r) => r.id),
            deletedFlowStartIds: flowStartRows.map((r) => r.id),
          };
        },
      );
      emit('artboard:deleted', boardId, artboardId, ts);
      if (clearedBoardRef) {
        emit('board:changed', boardId, boardId, ts);
      }
      for (const flowId of deletedFlowIds) {
        emit('flow:deleted', boardId, flowId, ts);
      }
      for (const flowStartId of deletedFlowStartIds) {
        emit('flow-start:deleted', boardId, flowStartId, ts);
      }
    },

    async listArtboardVersions(artboardId: string): Promise<ArtboardVersion[]> {
      const rows = db
        .prepare(
          'SELECT * FROM artboard_versions WHERE artboard_id = ? ORDER BY version_number ASC',
        )
        .all(artboardId) as unknown as ArtboardVersionRow[];
      return rows.map(mapVersion);
    },

    async listBoardVersions(boardId: string, limit = 100): Promise<BoardVersionEntry[]> {
      if (!Number.isInteger(limit) || limit < 1 || limit > 250) {
        throw new StoreError('VALIDATION_ERROR', 'limit must be an integer between 1 and 250');
      }
      const board = db.prepare('SELECT id FROM boards WHERE id = ?').get(boardId) as
        | { id: string }
        | undefined;
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
      }
      const rows = db
        .prepare(
          `SELECT v.id, v.artboard_id, v.version_number, v.note, v.source_json, v.created_at, a.title AS artboard_title
           FROM artboard_versions v
           INNER JOIN artboards a ON a.id = v.artboard_id
           WHERE a.board_id = ?
           ORDER BY v.created_at DESC, v.rowid DESC
           LIMIT ?`,
        )
        .all(boardId, limit) as unknown as BoardVersionEntryRow[];
      return rows.map(mapBoardVersionEntry);
    },

    async getArtboardVersion(versionId: string): Promise<ArtboardVersion | null> {
      const row = db.prepare('SELECT * FROM artboard_versions WHERE id = ?').get(versionId) as
        | ArtboardVersionRow
        | undefined;
      return row ? mapVersion(row) : null;
    },

    async revertArtboardVersion(artboardId: string, versionId: string): Promise<Artboard> {
      const ts = nowIso();
      const reverted = withTransaction(() => {
        const artboard = db.prepare('SELECT * FROM artboards WHERE id = ?').get(artboardId) as
          | ArtboardRow
          | undefined;
        if (!artboard) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
        }

        const targetVersion = db
          .prepare('SELECT * FROM artboard_versions WHERE id = ? AND artboard_id = ?')
          .get(versionId, artboardId) as ArtboardVersionRow | undefined;
        if (!targetVersion) {
          throw new StoreError(
            'NOT_FOUND',
            `Version ${versionId} not found for artboard ${artboardId}`,
          );
        }

        const maxRow = db
          .prepare(
            'SELECT MAX(version_number) AS max_ver FROM artboard_versions WHERE artboard_id = ?',
          )
          .get(artboardId) as { max_ver: number | null };
        const nextVersionNumber = (maxRow.max_ver ?? 0) + 1;
        const newVersionId = randomUUID();
        const note = `Reverted to v${targetVersion.version_number}`;

        db.prepare(
          `INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          newVersionId,
          artboardId,
          nextVersionNumber,
          targetVersion.html,
          note,
          targetVersion.source_json,
          ts,
        );

        db.prepare(
          `UPDATE artboards
           SET html = ?, source_json = ?, current_version_id = ?, updated_at = ?
           WHERE id = ?`,
        ).run(targetVersion.html, targetVersion.source_json, newVersionId, ts, artboardId);

        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, artboard.board_id);

        const row = db
          .prepare('SELECT * FROM artboards WHERE id = ?')
          .get(artboardId) as unknown as ArtboardRow;
        return mapArtboard(row);
      });

      emit('artboard:changed', reverted.boardId, reverted.id, ts);
      return reverted;
    },

    async getBoardPreview(boardId: string): Promise<BoardPreviewPayload | null> {
      const board = db
        .prepare('SELECT id, tokens_css, decided_artboard_id FROM boards WHERE id = ?')
        .get(boardId) as
        | { id: string; tokens_css: string; decided_artboard_id: string | null }
        | undefined;
      if (!board) {
        return null;
      }

      let artRow: ArtboardRow | undefined;
      if (board.decided_artboard_id) {
        artRow = db
          .prepare('SELECT * FROM artboards WHERE id = ? AND board_id = ?')
          .get(board.decided_artboard_id, boardId) as ArtboardRow | undefined;
      }
      if (!artRow) {
        artRow = db
          .prepare(
            'SELECT * FROM artboards WHERE board_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 1',
          )
          .get(boardId) as ArtboardRow | undefined;
      }
      if (!artRow) {
        return null;
      }

      const fontRows = db
        .prepare('SELECT * FROM board_fonts WHERE board_id = ? ORDER BY created_at ASC, rowid ASC')
        .all(boardId) as Array<{
        id: string;
        board_id: string;
        family: string;
        format: string;
        weight: string;
        style: string;
        asset_key: string;
        bytes: number;
        created_at: string;
      }>;
      const boardFonts: BoardFont[] = fontRows.map((r) => ({
        id: r.id,
        boardId: r.board_id,
        family: r.family,
        format: r.format as BoardFont['format'],
        weight: r.weight,
        style: r.style as BoardFont['style'],
        assetKey: r.asset_key,
        bytes: r.bytes,
        createdAt: r.created_at,
      }));

      const mapped = mapArtboard(artRow);
      return {
        artboard: {
          id: mapped.id,
          title: mapped.title,
          width: mapped.width,
          height: mapped.height,
          html: mapped.html,
          tokensCss: mapped.tokensCss ?? '',
          tweakControls: mapped.tweakControls,
        },
        boardTokensCss: board.tokens_css,
        boardFonts,
      };
    },
  };
}
