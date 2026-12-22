import { randomUUID } from 'node:crypto';
import {
  type Artboard,
  type BoardSection,
  LOCAL_WORKSPACE_ID,
  type OrganizeBoardInput,
  type OrganizeBoardResult,
  SECTION_COLORS,
  StoreError,
} from '../../shared/types.js';
import { computeOrganizeLayout, normalizeSectionTitle } from '../organize-layout.js';
import { resolveBoardPageId } from './sqlite-pages.js';
import {
  type ArtboardRow,
  type BoardPageRow,
  type BoardSectionRow,
  mapArtboard,
  mapBoardPage,
  mapBoardSection,
} from './sqlite-schema.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';
import {
  validateNonEmpty,
  validateSectionColor,
  validateSectionTitle,
} from './store-validators.js';

interface ValidatedSectionGroup {
  title: string;
  normTitle: string;
  color?: string;
  artboardIds: string[];
}

export function createOrganizeOps(ctx: SqliteStoreContext) {
  const { db, withTransaction, emit, nowIso } = ctx;

  return {
    async organizeBoard(input: OrganizeBoardInput): Promise<OrganizeBoardResult> {
      const boardId = validateNonEmpty(input.boardId, 'boardId');
      if (!Array.isArray(input.sections) || input.sections.length === 0) {
        throw new StoreError('VALIDATION_ERROR', 'sections must contain at least 1 section');
      }

      const validatedSections: ValidatedSectionGroup[] = [];
      const seenTitles = new Set<string>();
      const seenArtboardIds = new Set<string>();

      for (let idx = 0; idx < input.sections.length; idx += 1) {
        const raw = input.sections[idx];
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new StoreError('VALIDATION_ERROR', `sections[${idx}] must be an object`);
        }
        const title = validateSectionTitle(raw.title);
        const normTitle = normalizeSectionTitle(title);
        if (seenTitles.has(normTitle)) {
          throw new StoreError('VALIDATION_ERROR', `Duplicate section title: "${title}"`);
        }
        seenTitles.add(normTitle);

        const color = raw.color !== undefined ? validateSectionColor(raw.color) : undefined;
        if (!Array.isArray(raw.artboardIds) || raw.artboardIds.length === 0) {
          throw new StoreError(
            'VALIDATION_ERROR',
            `sections[${idx}].artboardIds must contain at least 1 artboardId`,
          );
        }

        const artboardIds: string[] = [];
        for (const rawArtId of raw.artboardIds) {
          const artId = validateNonEmpty(rawArtId, `sections[${idx}].artboardIds[]`);
          if (seenArtboardIds.has(artId)) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Duplicate artboardId across sections: ${artId}`,
            );
          }
          seenArtboardIds.add(artId);
          artboardIds.push(artId);
        }

        validatedSections.push({
          title,
          normTitle,
          ...(color !== undefined ? { color } : {}),
          artboardIds,
        });
      }

      const ts = nowIso();
      const pendingEmits: Array<{
        type: 'artboard:changed' | 'section:created' | 'section:updated';
        boardId: string;
        entityId: string;
      }> = [];

      const result = withTransaction(() => {
        const boardRow = db
          .prepare('SELECT id, workspace_id FROM boards WHERE id = ?')
          .get(boardId) as { id: string; workspace_id: string } | undefined;
        if (!boardRow) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }
        const boardWorkspaceId = boardRow.workspace_id ?? LOCAL_WORKSPACE_ID;

        // Validate every artboardId BEFORE applying any write.
        const artboardById = new Map<string, Artboard>();
        const selectArtStmt = db.prepare(
          `SELECT a.*, b.workspace_id AS board_workspace_id
           FROM artboards a
           JOIN boards b ON b.id = a.board_id
           WHERE a.id = ?`,
        );
        for (const artId of seenArtboardIds) {
          const row = selectArtStmt.get(artId) as
            | (ArtboardRow & { board_workspace_id: string })
            | undefined;
          if (!row || (row.board_workspace_id ?? LOCAL_WORKSPACE_ID) !== boardWorkspaceId) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artId}`);
          }
          if (row.board_id !== boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Artboard ${artId} does not belong to board ${boardId}`,
            );
          }
          artboardById.set(artId, mapArtboard(row));
        }

        // Resolve target pageId BEFORE applying any write.
        let targetPageId: string;
        if (input.pageId !== undefined) {
          targetPageId = resolveBoardPageId(db, boardId, boardWorkspaceId, input.pageId, ts);
        } else {
          const firstArtboard = artboardById.get(validatedSections[0]!.artboardIds[0]!)!;
          const firstArtPage =
            firstArtboard.pageId !== undefined
              ? (db
                  .prepare('SELECT id FROM board_pages WHERE id = ? AND board_id = ?')
                  .get(firstArtboard.pageId, boardId) as { id: string } | undefined)
              : undefined;
          targetPageId = firstArtPage
            ? firstArtPage.id
            : resolveBoardPageId(db, boardId, boardWorkspaceId, undefined, ts);
        }

        // Load existing artboards & sections on the target page.
        const pageArtboards = (
          db
            .prepare(
              'SELECT * FROM artboards WHERE board_id = ? AND page_id = ? ORDER BY created_at ASC, rowid ASC',
            )
            .all(boardId, targetPageId) as unknown as ArtboardRow[]
        ).map(mapArtboard);

        const pageSections = (
          db
            .prepare(
              'SELECT * FROM board_sections WHERE board_id = ? AND page_id = ? ORDER BY created_at ASC, rowid ASC',
            )
            .all(boardId, targetPageId) as unknown as BoardSectionRow[]
        ).map(mapBoardSection);

        const existingByNormTitle = new Map<string, BoardSection>();
        for (const sec of pageSections) {
          const norm = normalizeSectionTitle(sec.title);
          if (!existingByNormTitle.has(norm)) {
            existingByNormTitle.set(norm, sec);
          }
        }

        const matchedSectionIds = new Set<string>();
        const layoutSpecs = validatedSections.map((group) => {
          const existing = existingByNormTitle.get(group.normTitle);
          if (existing) {
            matchedSectionIds.add(existing.id);
          }
          return {
            title: group.title,
            color: group.color,
            existingSectionId: existing?.id,
            artboards: group.artboardIds.map((id) => {
              const art = artboardById.get(id)!;
              return { id: art.id, width: art.width, height: art.height };
            }),
          };
        });

        const unlistedArtboards = pageArtboards.filter((a) => !seenArtboardIds.has(a.id));
        const unlistedSections = pageSections.filter((s) => !matchedSectionIds.has(s.id));

        const layout = computeOrganizeLayout({
          sections: layoutSpecs,
          unlistedArtboards,
          unlistedSections,
        });

        // Apply artboard moves + positions.
        const updateArtStmt = db.prepare(
          `UPDATE artboards
           SET page_id = ?, x = ?, y = ?, updated_at = ?
           WHERE id = ?`,
        );
        const selectArtByIdStmt = db.prepare('SELECT * FROM artboards WHERE id = ?');
        const updatedArtboards: Artboard[] = [];

        for (const placed of layout.artboards) {
          updateArtStmt.run(targetPageId, placed.x, placed.y, ts, placed.id);
          const row = selectArtByIdStmt.get(placed.id) as unknown as ArtboardRow;
          updatedArtboards.push(mapArtboard(row));
          pendingEmits.push({
            type: 'artboard:changed',
            boardId,
            entityId: placed.id,
          });
        }

        // Upsert sections by normalized title on the target page.
        const updateSecStmt = db.prepare(
          `UPDATE board_sections
           SET title = ?, x = ?, y = ?, width = ?, height = ?, color = ?, updated_at = ?
           WHERE id = ?`,
        );
        const insertSecStmt = db.prepare(
          `INSERT INTO board_sections (
             id, board_id, page_id, title, x, y, width, height, color, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const selectSecByIdStmt = db.prepare('SELECT * FROM board_sections WHERE id = ?');
        const upsertedSections: BoardSection[] = [];

        for (const placedSec of layout.sections) {
          if (placedSec.existingSectionId !== undefined) {
            const existing = pageSections.find((s) => s.id === placedSec.existingSectionId)!;
            const color = placedSec.color ?? existing.color;
            updateSecStmt.run(
              placedSec.title,
              placedSec.x,
              placedSec.y,
              placedSec.width,
              placedSec.height,
              color,
              ts,
              existing.id,
            );
            const row = selectSecByIdStmt.get(existing.id) as unknown as BoardSectionRow;
            upsertedSections.push(mapBoardSection(row));
            pendingEmits.push({
              type: 'section:updated',
              boardId,
              entityId: existing.id,
            });
          } else {
            const secId = randomUUID();
            const color = placedSec.color ?? SECTION_COLORS[0];
            insertSecStmt.run(
              secId,
              boardId,
              targetPageId,
              placedSec.title,
              placedSec.x,
              placedSec.y,
              placedSec.width,
              placedSec.height,
              color,
              ts,
              ts,
            );
            const row = selectSecByIdStmt.get(secId) as unknown as BoardSectionRow;
            upsertedSections.push(mapBoardSection(row));
            pendingEmits.push({
              type: 'section:created',
              boardId,
              entityId: secId,
            });
          }
        }

        db.prepare('UPDATE boards SET updated_at = ? WHERE id = ?').run(ts, boardId);

        const pageRow = db
          .prepare('SELECT * FROM board_pages WHERE id = ?')
          .get(targetPageId) as unknown as BoardPageRow;

        return {
          page: mapBoardPage(pageRow),
          sections: upsertedSections,
          artboards: updatedArtboards,
        };
      });

      for (const ev of pendingEmits) {
        emit(ev.type, ev.boardId, ev.entityId, ts);
      }
      return result;
    },
  };
}
