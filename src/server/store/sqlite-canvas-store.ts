import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import {
  type Artboard,
  type ArtboardSource,
  type ArtboardVersion,
  AUTO_STAGGER_GAP_PX,
  type Board,
  type BoardBrief,
  type BoardFont,
  type BoardFontFormat,
  type BoardFontStyle,
  type BoardReference,
  type BoardReferenceKind,
  type BoardReferenceRole,
  type BoardReferenceStatus,
  type BriefFidelity,
  type BriefIntent,
  type BriefStatus,
  type Comment,
  type CommentStatus,
  type CommentTag,
  type CreateArtboardInput,
  type CreateBoardBriefInput,
  type CreateBoardFontInput,
  type CreateBoardInput,
  type CreateBoardReferenceInput,
  type CreateCommentInput,
  DEFAULT_ARTBOARD_HEIGHT,
  MAX_ARTBOARD_HTML_BYTES,
  MAX_BOARD_TEXT_BYTES,
  MAX_BRIEF_TEXT_BYTES,
  type StoreChangeEvent,
  StoreError,
  type UpdateArtboardInput,
  type UpdateArtboardLayoutInput,
  type UpdateBoardBriefInput,
  type UpdateBoardInput,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import type { CanvasStore, ListCommentsOptions } from './canvas-store.js';

interface BoardRow {
  id: string;
  name: string;
  design_md: string;
  linked_design_md_path: string | null;
  tokens_css: string;
  decided_artboard_id: string | null;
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
  tag: string | null;
  w_pct: number | null;
  h_pct: number | null;
  body: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

interface BoardBriefRow {
  id: string;
  board_id: string;
  intent: string;
  fidelity: string;
  prompt: string;
  target_artboard_ids: string;
  status: string;
  created_at: string;
  completed_at: string | null;
}

interface BoardReferenceRow {
  id: string;
  board_id: string;
  filename: string;
  role: string;
  kind: string;
  mime_type: string;
  bytes: number;
  asset_key: string | null;
  extracted_text: string | null;
  preview_asset_keys_json: string;
  status: string;
  status_note: string | null;
  created_at: string;
}

interface BoardFontRow {
  id: string;
  board_id: string;
  family: string;
  format: string;
  weight: string;
  style: string;
  asset_key: string;
  bytes: number;
  created_at: string;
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

function validateBoardTextSize(value: string, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be a string`);
  }
  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes > MAX_BOARD_TEXT_BYTES) {
    throw new StoreError(
      'PAYLOAD_TOO_LARGE',
      `${fieldName} exceeds ${MAX_BOARD_TEXT_BYTES} bytes (got ${bytes} bytes)`,
    );
  }
  return value;
}

const VALID_REF_ROLES = new Set<BoardReferenceRole>([
  'brand',
  'inspiration',
  'wireframe',
  'spec',
  'tokens',
  'other',
]);
const VALID_FONT_FAMILY_RE = /^[a-zA-Z0-9 _-]{1,80}$/;
const VALID_FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00(?:\s+[1-9]00)?)$/;

function validateReferenceRole(role?: BoardReferenceRole): BoardReferenceRole {
  if (role === undefined) {
    return 'other';
  }
  if (!VALID_REF_ROLES.has(role)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid reference role: ${String(role)}`);
  }
  return role;
}

function validateFontFamily(family: string): string {
  const trimmed = validateNonEmpty(family, 'family');
  if (!VALID_FONT_FAMILY_RE.test(trimmed)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'Font family may only contain letters, numbers, spaces, hyphens, and underscores (1-80 chars).',
    );
  }
  return trimmed;
}

function validateFontWeight(weight?: string): string {
  if (weight === undefined) {
    return '400';
  }
  const trimmed = validateNonEmpty(weight, 'weight');
  if (!VALID_FONT_WEIGHT_RE.test(trimmed)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Invalid font weight "${weight}". Expected normal, bold, 100-900, or "<min> <max>".`,
    );
  }
  return trimmed;
}

function validateFontFormat(format: string): BoardFontFormat {
  if (format === 'woff2' || format === 'ttf' || format === 'otf') {
    return format;
  }
  throw new StoreError('VALIDATION_ERROR', `Invalid font format: ${format}`);
}

function validateFontStyle(style?: string): BoardFontStyle {
  if (style === undefined) {
    return 'normal';
  }
  if (style === 'normal' || style === 'italic') {
    return style;
  }
  throw new StoreError('VALIDATION_ERROR', `Invalid font style: ${style}`);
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

const VALID_COMMENT_TAGS = new Set<CommentTag>(['spacing', 'contrast', 'copy', 'layout', 'bug']);
const VALID_BRIEF_INTENTS = new Set<BriefIntent>([
  'explore',
  'wireframe',
  'polish',
  'fix-comments',
  'sync-design-system',
  'custom',
]);
const VALID_BRIEF_FIDELITIES = new Set<BriefFidelity>(['wireframe', 'high-fi']);
const VALID_BRIEF_STATUSES = new Set<BriefStatus>(['pending', 'done']);

function validateCommentTag(tag?: CommentTag | null): CommentTag | null {
  if (tag === undefined || tag === null) {
    return null;
  }
  if (!VALID_COMMENT_TAGS.has(tag)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid comment tag: ${String(tag)}`);
  }
  return tag;
}

function validatePercentCoord(value: number, fieldName: string): number {
  const num = validateFinite(value, fieldName);
  if (num < 0 || num > 100) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be between 0 and 100`);
  }
  return num;
}

function validateCommentRegion(
  xPct: number,
  yPct: number,
  wPct?: number | null,
  hPct?: number | null,
): { wPct: number | null; hPct: number | null } {
  const hasW = wPct !== undefined && wPct !== null;
  const hasH = hPct !== undefined && hPct !== null;
  if (!hasW && !hasH) {
    return { wPct: null, hPct: null };
  }
  if (hasW !== hasH) {
    throw new StoreError('VALIDATION_ERROR', 'Both wPct and hPct must be provided together');
  }
  const w = validateFinite(wPct as number, 'wPct');
  const h = validateFinite(hPct as number, 'hPct');
  if (w <= 0 || w > 100 || h <= 0 || h > 100) {
    throw new StoreError('VALIDATION_ERROR', 'wPct and hPct must be > 0 and <= 100');
  }
  if (xPct + w > 100.0001 || yPct + h > 100.0001) {
    throw new StoreError('VALIDATION_ERROR', 'Region bounds exceed 100% artboard area');
  }
  const clampedW = Math.min(w, 100 - xPct);
  const clampedH = Math.min(h, 100 - yPct);
  if (clampedW <= 0 || clampedH <= 0) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'wPct and hPct must remain > 0 within artboard bounds',
    );
  }
  return { wPct: clampedW, hPct: clampedH };
}

function validateBriefIntent(intent: BriefIntent): BriefIntent {
  if (!VALID_BRIEF_INTENTS.has(intent)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid brief intent: ${String(intent)}`);
  }
  return intent;
}

function validateBriefFidelity(
  fidelity: BriefFidelity | undefined,
  intent: BriefIntent,
): BriefFidelity {
  if (fidelity === undefined) {
    return intent === 'wireframe' ? 'wireframe' : 'high-fi';
  }
  if (!VALID_BRIEF_FIDELITIES.has(fidelity)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid brief fidelity: ${String(fidelity)}`);
  }
  return fidelity;
}

function validateBriefStatus(status: BriefStatus): BriefStatus {
  if (!VALID_BRIEF_STATUSES.has(status)) {
    throw new StoreError('VALIDATION_ERROR', `Invalid brief status: ${String(status)}`);
  }
  return status;
}

function validateBriefPrompt(prompt: string): string {
  const trimmed = validateNonEmpty(prompt, 'prompt');
  const bytes = Buffer.byteLength(trimmed, 'utf8');
  if (bytes > MAX_BRIEF_TEXT_BYTES) {
    throw new StoreError(
      'PAYLOAD_TOO_LARGE',
      `Brief prompt exceeds ${MAX_BRIEF_TEXT_BYTES} bytes (got ${bytes} bytes)`,
    );
  }
  return trimmed;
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
    decidedArtboardId: row.decided_artboard_id ?? null,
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
    tag: (row.tag ?? null) as CommentTag | null,
    wPct: row.w_pct ?? null,
    hPct: row.h_pct ?? null,
    body: row.body,
    status: row.status as CommentStatus,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function mapBoardBrief(row: BoardBriefRow): BoardBrief {
  let targetArtboardIds: string[] = [];
  try {
    const parsed = JSON.parse(row.target_artboard_ids) as unknown;
    if (Array.isArray(parsed)) {
      targetArtboardIds = parsed.filter((id): id is string => typeof id === 'string');
    }
  } catch {
    targetArtboardIds = [];
  }
  return {
    id: row.id,
    boardId: row.board_id,
    intent: row.intent as BriefIntent,
    fidelity: row.fidelity as BriefFidelity,
    prompt: row.prompt,
    targetArtboardIds,
    status: row.status as BriefStatus,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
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
        decided_artboard_id TEXT,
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

      CREATE TABLE IF NOT EXISTS board_references (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        role TEXT NOT NULL,
        kind TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        asset_key TEXT,
        extracted_text TEXT,
        preview_asset_keys_json TEXT NOT NULL,
        status TEXT NOT NULL,
        status_note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS board_fonts (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        family TEXT NOT NULL,
        format TEXT NOT NULL,
        weight TEXT NOT NULL,
        style TEXT NOT NULL,
        asset_key TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS board_briefs (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        intent TEXT NOT NULL,
        fidelity TEXT NOT NULL,
        prompt TEXT NOT NULL,
        target_artboard_ids TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_board_references_board ON board_references(board_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_board_fonts_board ON board_fonts(board_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_board_briefs_board_created ON board_briefs(board_id, created_at DESC);
      `);

      const boardCols = this.db.prepare('PRAGMA table_info(boards)').all() as Array<{
        name: string;
      }>;
      if (!boardCols.some((c) => c.name === 'decided_artboard_id')) {
        this.db.exec('ALTER TABLE boards ADD COLUMN decided_artboard_id TEXT;');
      }

      const commentCols = this.db.prepare('PRAGMA table_info(comments)').all() as Array<{
        name: string;
      }>;
      if (!commentCols.some((c) => c.name === 'tag')) {
        this.db.exec('ALTER TABLE comments ADD COLUMN tag TEXT;');
      }
      if (!commentCols.some((c) => c.name === 'w_pct')) {
        this.db.exec('ALTER TABLE comments ADD COLUMN w_pct REAL;');
      }
      if (!commentCols.some((c) => c.name === 'h_pct')) {
        this.db.exec('ALTER TABLE comments ADD COLUMN h_pct REAL;');
      }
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

      this.db
        .prepare(
          `UPDATE boards
           SET name = ?, design_md = ?, linked_design_md_path = ?, tokens_css = ?, decided_artboard_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(name, designMd, linkedDesignMdPath, tokensCss, decidedArtboardId, ts, boardId);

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
        x = rightRow && rightRow.max_right !== null ? rightRow.max_right + AUTO_STAGGER_GAP_PX : 0;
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
      const tokensCss = input.tokensCss !== undefined ? input.tokensCss : existing.tokens_css;
      const sourceJson =
        input.source !== undefined
          ? JSON.stringify(normalizeSource(input.source))
          : existing.source_json;

      let html = existing.html;
      let currentVersionId = existing.current_version_id;

      if (input.html !== undefined) {
        html = input.html;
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
    const { boardId, clearedDecided } = this.withTransaction(() => {
      const existing = this.db
        .prepare('SELECT board_id FROM artboards WHERE id = ?')
        .get(artboardId) as { board_id: string } | undefined;
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const clearRes = this.db
        .prepare(
          `UPDATE boards
           SET decided_artboard_id = NULL, updated_at = ?
           WHERE id = ? AND decided_artboard_id = ?`,
        )
        .run(ts, existing.board_id, artboardId);
      this.db.prepare('DELETE FROM artboards WHERE id = ?').run(artboardId);
      return { boardId: existing.board_id, clearedDecided: Number(clearRes.changes) > 0 };
    });
    this.emit('artboard:deleted', boardId, artboardId, ts);
    if (clearedDecided) {
      this.emit('board:changed', boardId, boardId, ts);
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

  async listBoardReferences(boardId: string): Promise<BoardReference[]> {
    const rows = this.db
      .prepare('SELECT * FROM board_references WHERE board_id = ? ORDER BY created_at ASC, id ASC')
      .all(boardId) as unknown as BoardReferenceRow[];
    return rows.map((row) => ({
      id: row.id,
      boardId: row.board_id,
      filename: row.filename,
      role: row.role as BoardReferenceRole,
      kind: row.kind as BoardReferenceKind,
      mimeType: row.mime_type,
      bytes: row.bytes,
      assetKey: row.asset_key,
      extractedText: row.extracted_text,
      previewAssetKeys: JSON.parse(row.preview_asset_keys_json) as string[],
      status: row.status as BoardReferenceStatus,
      statusNote: row.status_note,
      createdAt: row.created_at,
    }));
  }

  async getBoardReference(referenceId: string): Promise<BoardReference | null> {
    const row = this.db.prepare('SELECT * FROM board_references WHERE id = ?').get(referenceId) as
      | BoardReferenceRow
      | undefined;
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      boardId: row.board_id,
      filename: row.filename,
      role: row.role as BoardReferenceRole,
      kind: row.kind as BoardReferenceKind,
      mimeType: row.mime_type,
      bytes: row.bytes,
      assetKey: row.asset_key,
      extractedText: row.extracted_text,
      previewAssetKeys: JSON.parse(row.preview_asset_keys_json) as string[],
      status: row.status as BoardReferenceStatus,
      statusNote: row.status_note,
      createdAt: row.created_at,
    };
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
    return rows.map((row) => ({
      id: row.id,
      boardId: row.board_id,
      family: row.family,
      format: row.format as BoardFontFormat,
      weight: row.weight,
      style: row.style as BoardFontStyle,
      assetKey: row.asset_key,
      bytes: row.bytes,
      createdAt: row.created_at,
    }));
  }

  async getBoardFont(fontId: string): Promise<BoardFont | null> {
    const row = this.db.prepare('SELECT * FROM board_fonts WHERE id = ?').get(fontId) as
      | BoardFontRow
      | undefined;
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      boardId: row.board_id,
      family: row.family,
      format: row.format as BoardFontFormat,
      weight: row.weight,
      style: row.style as BoardFontStyle,
      assetKey: row.asset_key,
      bytes: row.bytes,
      createdAt: row.created_at,
    };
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
}
