import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
import {
  AUTO_STAGGER_GAP_PX,
  DEFAULT_ARTBOARD_HEIGHT,
  MAX_ARTBOARD_HTML_BYTES,
  StoreError,
  VIEWPORT_WIDTHS,
  type Artboard,
  type ArtboardSource,
  type ArtboardVersion,
  type Board,
  type Comment,
  type CommentStatus,
  type CreateArtboardInput,
  type CreateBoardInput,
  type CreateCommentInput,
  type StoreChangeEvent,
  type UpdateArtboardInput,
  type UpdateArtboardLayoutInput,
  type UpdateBoardInput,
  type ViewportPreset,
} from '../../shared/types.js';
import type { CanvasStore, ListCommentsOptions } from './canvas-store.js';

interface BoardRow {
  id: string;
  name: string;
  design_md: string;
  linked_design_md_path: string | null;
  tokens_css: string;
  created_at: string;
  updated_at: string;
}

interface ArtboardRow {
  id: string;
  board_id: string;
  idempotency_key: string | null;
  title: string;
  html: string;
  tokens_css: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  viewport_preset: string;
  source_json: string;
  current_version_id: string;
  created_at: string;
  updated_at: string;
}

interface ArtboardVersionRow {
  id: string;
  artboard_id: string;
  version_number: number;
  html: string;
  note: string | null;
  source_json: string;
  created_at: string;
}

interface CommentRow {
  id: string;
  board_id: string;
  artboard_id: string;
  selector: string;
  element_snippet: string;
  x_pct: number;
  y_pct: number;
  body: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function validateNonEmpty(value: string, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a non-empty string`);
  }
  return value.trim();
}

function validateHtmlSize(html: string): void {
  if (typeof html !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'html must be a string');
  }
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > MAX_ARTBOARD_HTML_BYTES) {
    throw new StoreError(
      'PAYLOAD_TOO_LARGE',
      `Artboard HTML exceeds ${MAX_ARTBOARD_HTML_BYTES} bytes (got ${bytes} bytes)`,
    );
  }
}

function validateViewportPreset(preset: string): ViewportPreset {
  if (preset === 'desktop' || preset === 'tablet' || preset === 'mobile') {
    return preset;
  }
  throw new StoreError(
    'VALIDATION_ERROR',
    `Invalid viewportPreset "${preset}". Expected desktop, tablet, or mobile.`,
  );
}

function validateFinite(value: number, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a finite number`);
  }
  return value;
}

function validatePositive(value: number, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a positive number`);
  }
  return value;
}

function normalizeSource(source?: ArtboardSource): ArtboardSource {
  if (!source) {
    return {};
  }
  const normalized: ArtboardSource = {};
  if (typeof source.agent === 'string' && source.agent.trim().length > 0) {
    normalized.agent = source.agent.trim();
  }
  if (typeof source.model === 'string' && source.model.trim().length > 0) {
    normalized.model = source.model.trim();
  }
  return normalized;
}

function parseSource(sourceJson: string): ArtboardSource {
  try {
    const parsed = JSON.parse(sourceJson) as ArtboardSource;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function mapBoard(row: BoardRow): Board {
  return {
    id: row.id,
    name: row.name,
    designMd: row.design_md,
    linkedDesignMdPath: row.linked_design_md_path,
    tokensCss: row.tokens_css,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapArtboard(row: ArtboardRow): Artboard {
  return {
    id: row.id,
    boardId: row.board_id,
    idempotencyKey: row.idempotency_key,
    title: row.title,
    html: row.html,
    tokensCss: row.tokens_css,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    viewportPreset: row.viewport_preset as ViewportPreset,
    source: parseSource(row.source_json),
    currentVersionId: row.current_version_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapVersion(row: ArtboardVersionRow): ArtboardVersion {
  return {
    id: row.id,
    artboardId: row.artboard_id,
    versionNumber: row.version_number,
    html: row.html,
    note: row.note,
    source: parseSource(row.source_json),
    createdAt: row.created_at,
  };
}

function mapComment(row: CommentRow): Comment {
  return {
    id: row.id,
    boardId: row.board_id,
    artboardId: row.artboard_id,
    selector: row.selector,
    elementSnippet: row.element_snippet,
    xPct: row.x_pct,
    yPct: row.y_pct,
    body: row.body,
    status: row.status as CommentStatus,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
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
      this.db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS boards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        design_md TEXT NOT NULL,
        linked_design_md_path TEXT,
        tokens_css TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artboards (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        idempotency_key TEXT,
        title TEXT NOT NULL,
        html TEXT NOT NULL,
        tokens_css TEXT,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        viewport_preset TEXT NOT NULL,
        source_json TEXT NOT NULL,
        current_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(board_id, idempotency_key)
      );

      CREATE TABLE IF NOT EXISTS artboard_versions (
        id TEXT PRIMARY KEY,
        artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        html TEXT NOT NULL,
        note TEXT,
        source_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(artboard_id, version_number)
      );

      CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
        selector TEXT NOT NULL,
        element_snippet TEXT NOT NULL,
        x_pct REAL NOT NULL,
        y_pct REAL NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      `);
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
    const designMd = input.designMd ?? '';
    const tokensCss = input.tokensCss ?? '';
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
      const row = this.db.prepare('SELECT * FROM boards WHERE id = ?').get(id) as unknown as BoardRow;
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

      const name =
        input.name !== undefined ? validateNonEmpty(input.name, 'name') : existing.name;
      const designMd = input.designMd !== undefined ? input.designMd : existing.design_md;
      const tokensCss = input.tokensCss !== undefined ? input.tokensCss : existing.tokens_css;
      const linkedDesignMdPath =
        input.linkedDesignMdPath !== undefined
          ? input.linkedDesignMdPath
          : existing.linked_design_md_path;

      this.db
        .prepare(
          `UPDATE boards
           SET name = ?, design_md = ?, linked_design_md_path = ?, tokens_css = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(name, designMd, linkedDesignMdPath, tokensCss, ts, boardId);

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
        x =
          rightRow && rightRow.max_right !== null
            ? rightRow.max_right + AUTO_STAGGER_GAP_PX
            : 0;
      }

      const y = input.y !== undefined ? validateFinite(input.y, 'y') : 0;

      const artboardId = randomUUID();
      const versionId = randomUUID();

      this.db
        .prepare(
          `INSERT INTO artboards (
             id, board_id, idempotency_key, title, html, tokens_css,
             x, y, width, height, viewport_preset, source_json,
             current_version_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          artboardId,
          input.boardId,
          idempotencyKey,
          title,
          input.html,
          tokensCss,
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
    if (input.html !== undefined) {
      validateHtmlSize(input.html);
    }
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
      const tokensCss =
        input.tokensCss !== undefined ? input.tokensCss : existing.tokens_css;
      const sourceJson =
        input.source !== undefined
          ? JSON.stringify(normalizeSource(input.source))
          : existing.source_json;

      let html = existing.html;
      let currentVersionId = existing.current_version_id;

      if (input.html !== undefined) {
        html = input.html;
        const maxRow = this.db
          .prepare('SELECT MAX(version_number) AS max_ver FROM artboard_versions WHERE artboard_id = ?')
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
           SET title = ?, html = ?, tokens_css = ?, width = ?, height = ?,
               viewport_preset = ?, source_json = ?, current_version_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          title,
          html,
          tokensCss,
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
    const boardId = this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT board_id FROM artboards WHERE id = ?')
        .get(artboardId) as { board_id: string } | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      this.db.prepare('DELETE FROM artboards WHERE id = ?').run(artboardId);
      return existing.board_id;
    });
    this.emit('artboard:deleted', boardId, artboardId, ts);
  }

  async listArtboardVersions(artboardId: string): Promise<ArtboardVersion[]> {
    const rows = this.db
      .prepare('SELECT * FROM artboard_versions WHERE artboard_id = ? ORDER BY version_number ASC')
      .all(artboardId) as unknown as ArtboardVersionRow[];
    return rows.map(mapVersion);
  }

  async getArtboardVersion(versionId: string): Promise<ArtboardVersion | null> {
    const row = this.db
      .prepare('SELECT * FROM artboard_versions WHERE id = ?')
      .get(versionId) as ArtboardVersionRow | undefined;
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
        .prepare('SELECT MAX(version_number) AS max_ver FROM artboard_versions WHERE artboard_id = ?')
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
    const xPct = validateFinite(input.xPct, 'xPct');
    const yPct = validateFinite(input.yPct, 'yPct');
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
             x_pct, y_pct, body, status, created_at, resolved_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL)`,
        )
        .run(id, artboard.board_id, input.artboardId, selector, elementSnippet, xPct, yPct, body, ts);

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
    const resolved = this.withTransaction(() => {
      const existing = this.db.prepare('SELECT * FROM comments WHERE id = ?').get(commentId) as
        | CommentRow
        | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
      }

      this.db
        .prepare(`UPDATE comments SET status = 'resolved', resolved_at = ? WHERE id = ?`)
        .run(ts, commentId);

      const row = this.db
        .prepare('SELECT * FROM comments WHERE id = ?')
        .get(commentId) as unknown as CommentRow;
      return mapComment(row);
    });

    this.emit('comment:changed', resolved.boardId, resolved.id, ts);
    return resolved;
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
}
