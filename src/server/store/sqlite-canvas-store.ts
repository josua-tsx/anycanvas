import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import { LOCAL_WORKSPACE_ID, type StoreChangeEvent, StoreError } from '../../shared/types.js';
import { extractOcAssetKeysFromText } from '../asset-gc.js';
import type { CanvasStore, ScopedEntityKind } from './canvas-store.js';
import { createAssetsFlowsOps } from './sqlite-assets-flows.js';
import { createBoardsArtboardsOps } from './sqlite-boards-artboards.js';
import { createFeedbackOps } from './sqlite-feedback.js';
import { createFlowStartsOps } from './sqlite-flow-starts.js';
import { createNotesOps } from './sqlite-notes.js';
import { createOrganizeOps } from './sqlite-organize.js';
import { createPagesOps } from './sqlite-pages.js';
import { initializeSqliteSchema } from './sqlite-schema.js';
import { createSectionsOps } from './sqlite-sections.js';
import { createShareOps } from './sqlite-shares.js';
import type { SqliteStoreContext } from './sqlite-store-context.js';

/**
 * Local SQLite (WAL) implementation of the Convex-shaped CanvasStore contract.
 */
export class SqliteCanvasStore implements CanvasStore {
  private readonly db: DatabaseSyncType;
  private readonly listeners = new Set<(event: StoreChangeEvent) => void>();
  private closed = false;

  private readonly boardsArtboards: ReturnType<typeof createBoardsArtboardsOps>;
  private readonly feedback: ReturnType<typeof createFeedbackOps>;
  private readonly assetsFlows: ReturnType<typeof createAssetsFlowsOps>;
  private readonly flowStarts: ReturnType<typeof createFlowStartsOps>;
  private readonly notes: ReturnType<typeof createNotesOps>;
  private readonly sections: ReturnType<typeof createSectionsOps>;
  private readonly pages: ReturnType<typeof createPagesOps>;
  private readonly organize: ReturnType<typeof createOrganizeOps>;
  private readonly shares: ReturnType<typeof createShareOps>;

  listBoards: CanvasStore['listBoards'];
  getBoard: CanvasStore['getBoard'];
  getBoardPreview: CanvasStore['getBoardPreview'];
  createBoard: CanvasStore['createBoard'];
  updateBoard: CanvasStore['updateBoard'];
  deleteBoard: CanvasStore['deleteBoard'];

  listArtboards: CanvasStore['listArtboards'];
  getArtboard: CanvasStore['getArtboard'];
  createArtboard: CanvasStore['createArtboard'];
  createArtboardsBatch: CanvasStore['createArtboardsBatch'];
  updateArtboard: CanvasStore['updateArtboard'];
  updateArtboardLayout: CanvasStore['updateArtboardLayout'];
  deleteArtboard: CanvasStore['deleteArtboard'];

  listArtboardVersions: CanvasStore['listArtboardVersions'];
  listBoardVersions: CanvasStore['listBoardVersions'];
  getArtboardVersion: CanvasStore['getArtboardVersion'];
  revertArtboardVersion: CanvasStore['revertArtboardVersion'];

  listComments: CanvasStore['listComments'];
  getComment: CanvasStore['getComment'];
  createComment: CanvasStore['createComment'];
  resolveComment: CanvasStore['resolveComment'];
  reopenComment: CanvasStore['reopenComment'];
  resolveFeedbackBatch: CanvasStore['resolveFeedbackBatch'];
  deleteComment: CanvasStore['deleteComment'];

  listBoardBriefs: CanvasStore['listBoardBriefs'];
  getBoardBrief: CanvasStore['getBoardBrief'];
  createBoardBrief: CanvasStore['createBoardBrief'];
  updateBoardBrief: CanvasStore['updateBoardBrief'];
  deleteBoardBrief: CanvasStore['deleteBoardBrief'];

  listBoardReferences: CanvasStore['listBoardReferences'];
  getBoardReference: CanvasStore['getBoardReference'];
  createBoardReference: CanvasStore['createBoardReference'];
  deleteBoardReference: CanvasStore['deleteBoardReference'];

  listBoardFonts: CanvasStore['listBoardFonts'];
  getBoardFont: CanvasStore['getBoardFont'];
  createBoardFont: CanvasStore['createBoardFont'];
  deleteBoardFont: CanvasStore['deleteBoardFont'];

  listFlows: CanvasStore['listFlows'];
  getFlow: CanvasStore['getFlow'];
  createFlow: CanvasStore['createFlow'];
  updateFlow: CanvasStore['updateFlow'];
  deleteFlow: CanvasStore['deleteFlow'];

  listBoardFlowStarts: CanvasStore['listBoardFlowStarts'];
  getBoardFlowStart: CanvasStore['getBoardFlowStart'];
  createBoardFlowStart: CanvasStore['createBoardFlowStart'];
  updateBoardFlowStart: CanvasStore['updateBoardFlowStart'];
  deleteBoardFlowStart: CanvasStore['deleteBoardFlowStart'];

  listBoardNotes: CanvasStore['listBoardNotes'];
  getBoardNote: CanvasStore['getBoardNote'];
  createBoardNote: CanvasStore['createBoardNote'];
  updateBoardNote: CanvasStore['updateBoardNote'];
  deleteBoardNote: CanvasStore['deleteBoardNote'];

  listBoardSections: CanvasStore['listBoardSections'];
  getBoardSection: CanvasStore['getBoardSection'];
  createBoardSection: CanvasStore['createBoardSection'];
  updateBoardSection: CanvasStore['updateBoardSection'];
  deleteBoardSection: CanvasStore['deleteBoardSection'];

  listBoardPages: CanvasStore['listBoardPages'];
  getBoardPage: CanvasStore['getBoardPage'];
  createBoardPage: CanvasStore['createBoardPage'];
  updateBoardPage: CanvasStore['updateBoardPage'];
  reorderBoardPages: CanvasStore['reorderBoardPages'];
  deleteBoardPage: CanvasStore['deleteBoardPage'];
  organizeBoard: CanvasStore['organizeBoard'];

  getBoardShare: CanvasStore['getBoardShare'];
  getBoardShareByToken: CanvasStore['getBoardShareByToken'];
  upsertBoardShare: CanvasStore['upsertBoardShare'];
  rotateBoardShareToken: CanvasStore['rotateBoardShareToken'];
  deleteBoardShare: CanvasStore['deleteBoardShare'];

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    try {
      initializeSqliteSchema(this.db);
    } catch (err) {
      this.db.close();
      throw err;
    }

    const ctx: SqliteStoreContext = {
      db: this.db,
      withTransaction: (fn) => this.withTransaction(fn),
      emit: (type, boardId, entityId, ts, extra) => this.emit(type, boardId, entityId, ts, extra),
      nowIso: () => new Date().toISOString(),
    };

    this.boardsArtboards = createBoardsArtboardsOps(ctx);
    this.feedback = createFeedbackOps(ctx);
    this.assetsFlows = createAssetsFlowsOps(ctx);
    this.flowStarts = createFlowStartsOps(ctx);
    this.notes = createNotesOps(ctx);
    this.sections = createSectionsOps(ctx);
    this.pages = createPagesOps(ctx);
    this.organize = createOrganizeOps(ctx);
    this.shares = createShareOps(ctx);

    this.listBoards = this.boardsArtboards.listBoards;
    this.getBoard = this.boardsArtboards.getBoard;
    this.getBoardPreview = this.boardsArtboards.getBoardPreview;
    this.createBoard = this.boardsArtboards.createBoard;
    this.updateBoard = this.boardsArtboards.updateBoard;
    this.deleteBoard = this.boardsArtboards.deleteBoard;

    this.listArtboards = this.boardsArtboards.listArtboards;
    this.getArtboard = this.boardsArtboards.getArtboard;
    this.createArtboard = this.boardsArtboards.createArtboard;
    this.createArtboardsBatch = this.boardsArtboards.createArtboardsBatch;
    this.updateArtboard = this.boardsArtboards.updateArtboard;
    this.updateArtboardLayout = this.boardsArtboards.updateArtboardLayout;
    this.deleteArtboard = this.boardsArtboards.deleteArtboard;

    this.listArtboardVersions = this.boardsArtboards.listArtboardVersions;
    this.listBoardVersions = this.boardsArtboards.listBoardVersions;
    this.getArtboardVersion = this.boardsArtboards.getArtboardVersion;
    this.revertArtboardVersion = this.boardsArtboards.revertArtboardVersion;

    this.listComments = this.feedback.listComments;
    this.getComment = this.feedback.getComment;
    this.createComment = this.feedback.createComment;
    this.resolveComment = this.feedback.resolveComment;
    this.reopenComment = this.feedback.reopenComment;
    this.resolveFeedbackBatch = this.feedback.resolveFeedbackBatch;
    this.deleteComment = this.feedback.deleteComment;

    this.listBoardBriefs = this.feedback.listBoardBriefs;
    this.getBoardBrief = this.feedback.getBoardBrief;
    this.createBoardBrief = this.feedback.createBoardBrief;
    this.updateBoardBrief = this.feedback.updateBoardBrief;
    this.deleteBoardBrief = this.feedback.deleteBoardBrief;

    this.listBoardReferences = this.assetsFlows.listBoardReferences;
    this.getBoardReference = this.assetsFlows.getBoardReference;
    this.createBoardReference = this.assetsFlows.createBoardReference;
    this.deleteBoardReference = this.assetsFlows.deleteBoardReference;

    this.listBoardFonts = this.assetsFlows.listBoardFonts;
    this.getBoardFont = this.assetsFlows.getBoardFont;
    this.createBoardFont = this.assetsFlows.createBoardFont;
    this.deleteBoardFont = this.assetsFlows.deleteBoardFont;

    this.listFlows = this.assetsFlows.listFlows;
    this.getFlow = this.assetsFlows.getFlow;
    this.createFlow = this.assetsFlows.createFlow;
    this.updateFlow = this.assetsFlows.updateFlow;
    this.deleteFlow = this.assetsFlows.deleteFlow;

    this.listBoardFlowStarts = this.flowStarts.listBoardFlowStarts;
    this.getBoardFlowStart = this.flowStarts.getBoardFlowStart;
    this.createBoardFlowStart = this.flowStarts.createBoardFlowStart;
    this.updateBoardFlowStart = this.flowStarts.updateBoardFlowStart;
    this.deleteBoardFlowStart = this.flowStarts.deleteBoardFlowStart;

    this.listBoardNotes = this.notes.listBoardNotes;
    this.getBoardNote = this.notes.getBoardNote;
    this.createBoardNote = this.notes.createBoardNote;
    this.updateBoardNote = this.notes.updateBoardNote;
    this.deleteBoardNote = this.notes.deleteBoardNote;

    this.listBoardSections = this.sections.listBoardSections;
    this.getBoardSection = this.sections.getBoardSection;
    this.createBoardSection = this.sections.createBoardSection;
    this.updateBoardSection = this.sections.updateBoardSection;
    this.deleteBoardSection = this.sections.deleteBoardSection;

    this.listBoardPages = this.pages.listBoardPages;
    this.getBoardPage = this.pages.getBoardPage;
    this.createBoardPage = this.pages.createBoardPage;
    this.updateBoardPage = this.pages.updateBoardPage;
    this.reorderBoardPages = this.pages.reorderBoardPages;
    this.deleteBoardPage = this.pages.deleteBoardPage;
    this.organizeBoard = this.organize.organizeBoard;

    this.getBoardShare = this.shares.getBoardShare;
    this.getBoardShareByToken = this.shares.getBoardShareByToken;
    this.upsertBoardShare = this.shares.upsertBoardShare;
    this.rotateBoardShareToken = this.shares.rotateBoardShareToken;
    this.deleteBoardShare = this.shares.deleteBoardShare;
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

  private lookupBoardWorkspaceId(boardId: string): string | undefined {
    try {
      const row = this.db.prepare('SELECT workspace_id FROM boards WHERE id = ?').get(boardId) as
        | { workspace_id: string }
        | undefined;
      return row?.workspace_id;
    } catch {
      return undefined;
    }
  }

  private emit(
    type: StoreChangeEvent['type'],
    boardId: string,
    entityId: string,
    timestamp = new Date().toISOString(),
    extra?: Pick<StoreChangeEvent, 'layout' | 'workspaceId'>,
  ): void {
    const workspaceId = extra?.workspaceId ?? this.lookupBoardWorkspaceId(boardId);
    const event: StoreChangeEvent = {
      type,
      boardId,
      entityId,
      timestamp,
      ...(workspaceId !== undefined ? { workspaceId } : {}),
      ...(extra?.layout ? { layout: extra.layout } : {}),
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber failures so committed writes still return and other listeners fire.
      }
    }
  }

  async getBoardWorkspaceId(boardId: string): Promise<string | null> {
    const row = this.db.prepare('SELECT workspace_id FROM boards WHERE id = ?').get(boardId) as
      | { workspace_id: string }
      | undefined;
    return row?.workspace_id ?? null;
  }

  async assertEntityInWorkspace(
    kind: ScopedEntityKind,
    entityId: string,
    workspaceId: string,
  ): Promise<void> {
    let row: { workspace_id: string } | undefined;
    switch (kind) {
      case 'board':
        row = this.db.prepare('SELECT workspace_id FROM boards WHERE id = ?').get(entityId) as
          | { workspace_id: string }
          | undefined;
        break;
      case 'artboard':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM artboards a JOIN boards b ON b.id = a.board_id
             WHERE a.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'comment':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM comments c JOIN boards b ON b.id = c.board_id
             WHERE c.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'brief':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM board_briefs bb JOIN boards b ON b.id = bb.board_id
             WHERE bb.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'reference':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM board_references r JOIN boards b ON b.id = r.board_id
             WHERE r.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'font':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM board_fonts f JOIN boards b ON b.id = f.board_id
             WHERE f.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'flow':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM flows fl JOIN boards b ON b.id = fl.board_id
             WHERE fl.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'flow-start':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM board_flow_starts bfs JOIN boards b ON b.id = bfs.board_id
             WHERE bfs.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'note':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM board_notes n JOIN boards b ON b.id = n.board_id
             WHERE n.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'section':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM board_sections s JOIN boards b ON b.id = s.board_id
             WHERE s.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
      case 'page':
        row = this.db
          .prepare(
            `SELECT b.workspace_id AS workspace_id
             FROM board_pages p JOIN boards b ON b.id = p.board_id
             WHERE p.id = ?`,
          )
          .get(entityId) as { workspace_id: string } | undefined;
        break;
    }

    const ownerWorkspace = row?.workspace_id;
    if (!ownerWorkspace || (ownerWorkspace ?? LOCAL_WORKSPACE_ID) !== workspaceId) {
      throw new StoreError('NOT_FOUND', `${kind} not found: ${entityId}`);
    }
  }

  async collectBoardAssetKeys(boardId: string): Promise<string[]> {
    const keys = new Set<string>();
    const refRows = this.db
      .prepare('SELECT asset_key, preview_asset_keys_json FROM board_references WHERE board_id = ?')
      .all(boardId) as Array<{ asset_key: string | null; preview_asset_keys_json: string }>;
    for (const r of refRows) {
      if (r.asset_key) {
        keys.add(r.asset_key);
      }
      try {
        const previews = JSON.parse(r.preview_asset_keys_json) as unknown;
        if (Array.isArray(previews)) {
          for (const p of previews) {
            if (typeof p === 'string' && p.length > 0) {
              keys.add(p);
            }
          }
        }
      } catch {
        // Ignore malformed preview JSON
      }
    }
    const fontRows = this.db
      .prepare('SELECT asset_key FROM board_fonts WHERE board_id = ?')
      .all(boardId) as Array<{ asset_key: string }>;
    for (const f of fontRows) {
      if (f.asset_key) {
        keys.add(f.asset_key);
      }
    }
    const boardRow = this.db.prepare('SELECT tokens_css FROM boards WHERE id = ?').get(boardId) as
      | { tokens_css: string }
      | undefined;
    for (const k of extractOcAssetKeysFromText(boardRow?.tokens_css)) {
      keys.add(k);
    }
    const artboardRows = this.db
      .prepare('SELECT html, tokens_css FROM artboards WHERE board_id = ?')
      .all(boardId) as Array<{ html: string; tokens_css: string | null }>;
    for (const a of artboardRows) {
      for (const k of extractOcAssetKeysFromText(a.html)) {
        keys.add(k);
      }
      for (const k of extractOcAssetKeysFromText(a.tokens_css)) {
        keys.add(k);
      }
    }
    const versionRows = this.db
      .prepare(
        `SELECT av.html FROM artboard_versions av
         INNER JOIN artboards a ON a.id = av.artboard_id
         WHERE a.board_id = ?`,
      )
      .all(boardId) as Array<{ html: string }>;
    for (const v of versionRows) {
      for (const k of extractOcAssetKeysFromText(v.html)) {
        keys.add(k);
      }
    }
    return Array.from(keys);
  }

  async collectArtboardAssetKeys(artboardId: string): Promise<string[]> {
    const keys = new Set<string>();
    const row = this.db
      .prepare('SELECT html, tokens_css FROM artboards WHERE id = ?')
      .get(artboardId) as { html: string; tokens_css: string | null } | undefined;
    for (const k of extractOcAssetKeysFromText(row?.html)) {
      keys.add(k);
    }
    for (const k of extractOcAssetKeysFromText(row?.tokens_css)) {
      keys.add(k);
    }
    const versionRows = this.db
      .prepare('SELECT html FROM artboard_versions WHERE artboard_id = ?')
      .all(artboardId) as Array<{ html: string }>;
    for (const v of versionRows) {
      for (const k of extractOcAssetKeysFromText(v.html)) {
        keys.add(k);
      }
    }
    return Array.from(keys);
  }

  async collectPageAssetKeys(pageId: string): Promise<string[]> {
    const keys = new Set<string>();
    const artboardRows = this.db
      .prepare('SELECT html, tokens_css FROM artboards WHERE page_id = ?')
      .all(pageId) as Array<{ html: string; tokens_css: string | null }>;
    for (const a of artboardRows) {
      for (const k of extractOcAssetKeysFromText(a.html)) {
        keys.add(k);
      }
      for (const k of extractOcAssetKeysFromText(a.tokens_css)) {
        keys.add(k);
      }
    }
    const versionRows = this.db
      .prepare(
        `SELECT av.html FROM artboard_versions av
         INNER JOIN artboards a ON a.id = av.artboard_id
         WHERE a.page_id = ?`,
      )
      .all(pageId) as Array<{ html: string }>;
    for (const v of versionRows) {
      for (const k of extractOcAssetKeysFromText(v.html)) {
        keys.add(k);
      }
    }
    return Array.from(keys);
  }

  getDatabase(): DatabaseSyncType {
    return this.db;
  }

  async ping(): Promise<void> {
    if (this.closed) {
      throw new Error('Database is closed');
    }
    this.db.prepare('SELECT 1').get();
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
}
