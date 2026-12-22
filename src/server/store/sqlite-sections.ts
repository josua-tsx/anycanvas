import { randomUUID } from 'node:crypto';
import {
  type BoardSection,
  type CreateBoardSectionInput,
  DEFAULT_SECTION_HEIGHT,
  DEFAULT_SECTION_WIDTH,
  LOCAL_WORKSPACE_ID,
  SECTION_COLORS,
  StoreError,
  type UpdateBoardSectionInput,
} from '../../shared/types.js';
import { resolveBoardPageId } from './sqlite-pages.js';
import { type BoardSectionRow, mapBoardSection } from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import {
  validateFinite,
  validateSectionColor,
  validateSectionDimension,
  validateSectionId,
  validateSectionTitle,
} from './store-validators.js';

export function createSectionsOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async listBoardSections(boardId: string): Promise<BoardSection[]> {
      const rows = db
        .prepare(
          'SELECT * FROM board_sections WHERE board_id = ? ORDER BY created_at ASC, rowid ASC',
        )
        .all(boardId) as unknown as BoardSectionRow[];
      return rows.map(mapBoardSection);
    },

    async getBoardSection(sectionId: string): Promise<BoardSection | null> {
      const row = db.prepare('SELECT * FROM board_sections WHERE id = ?').get(sectionId) as
        | BoardSectionRow
        | undefined;
      return row ? mapBoardSection(row) : null;
    },

    async createBoardSection(input: CreateBoardSectionInput): Promise<BoardSection> {
      const explicitId = input.id !== undefined ? validateSectionId(input.id) : null;
      const title = validateSectionTitle(input.title);
      const x = validateFinite(input.x, 'x');
      const y = validateFinite(input.y, 'y');
      const width =
        input.width !== undefined
          ? validateSectionDimension(input.width, 'width')
          : DEFAULT_SECTION_WIDTH;
      const height =
        input.height !== undefined
          ? validateSectionDimension(input.height, 'height')
          : DEFAULT_SECTION_HEIGHT;
      const color =
        input.color !== undefined ? validateSectionColor(input.color) : SECTION_COLORS[0];
      const id = explicitId ?? randomUUID();
      const ts = nowIso();

      const { section, created } = withTransaction(() => {
        const board = db
          .prepare('SELECT id, workspace_id FROM boards WHERE id = ?')
          .get(input.boardId) as { id: string; workspace_id: string } | undefined;
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${input.boardId}`);
        }

        if (explicitId !== null) {
          const existing = db
            .prepare('SELECT * FROM board_sections WHERE id = ?')
            .get(explicitId) as BoardSectionRow | undefined;
          if (existing) {
            if (existing.board_id !== input.boardId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `Section id ${explicitId} already exists on another board`,
              );
            }
            return { section: mapBoardSection(existing), created: false };
          }
        }

        const pageId = resolveBoardPageId(
          db,
          input.boardId,
          board.workspace_id ?? LOCAL_WORKSPACE_ID,
          input.pageId,
          ts,
        );

        db.prepare(
          `INSERT INTO board_sections (
             id, board_id, page_id, title, x, y, width, height, color, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, input.boardId, pageId, title, x, y, width, height, color, ts, ts);

        const row = db
          .prepare('SELECT * FROM board_sections WHERE id = ?')
          .get(id) as unknown as BoardSectionRow;
        return { section: mapBoardSection(row), created: true };
      });

      if (created) {
        emit('section:created', section.boardId, section.id, ts);
      }
      return section;
    },

    async updateBoardSection(
      sectionId: string,
      input: UpdateBoardSectionInput,
    ): Promise<BoardSection> {
      const ts = nowIso();
      const section = withTransaction(() => {
        const existing = db.prepare('SELECT * FROM board_sections WHERE id = ?').get(sectionId) as
          | BoardSectionRow
          | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Section not found: ${sectionId}`);
        }

        const title =
          input.title !== undefined ? validateSectionTitle(input.title) : existing.title;
        const x = input.x !== undefined ? validateFinite(input.x, 'x') : existing.x;
        const y = input.y !== undefined ? validateFinite(input.y, 'y') : existing.y;
        const width =
          input.width !== undefined
            ? validateSectionDimension(input.width, 'width')
            : existing.width;
        const height =
          input.height !== undefined
            ? validateSectionDimension(input.height, 'height')
            : existing.height;
        const color =
          input.color !== undefined ? validateSectionColor(input.color) : existing.color;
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
          `UPDATE board_sections
           SET page_id = ?, title = ?, x = ?, y = ?, width = ?, height = ?, color = ?, updated_at = ?
           WHERE id = ?`,
        ).run(nextPageId, title, x, y, width, height, color, ts, sectionId);

        const row = db
          .prepare('SELECT * FROM board_sections WHERE id = ?')
          .get(sectionId) as unknown as BoardSectionRow;
        return mapBoardSection(row);
      });

      emit('section:updated', section.boardId, section.id, ts);
      return section;
    },

    async deleteBoardSection(sectionId: string): Promise<void> {
      const ts = nowIso();
      const deleted = withTransaction(() => {
        const existing = db
          .prepare('SELECT id, board_id FROM board_sections WHERE id = ?')
          .get(sectionId) as { id: string; board_id: string } | undefined;
        if (!existing) {
          throw new StoreError('NOT_FOUND', `Section not found: ${sectionId}`);
        }
        db.prepare('DELETE FROM board_sections WHERE id = ?').run(sectionId);
        return existing;
      });

      emit('section:deleted', deleted.board_id, deleted.id, ts);
    },
  };
}
