import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import type { StoreChangeEvent } from '../../shared/types.js';
import type { CanvasStore } from './canvas-store.js';
import { createAssetsFlowsOps } from './sqlite-assets-flows.js';
import { createBoardsArtboardsOps } from './sqlite-boards-artboards.js';
import { createFeedbackOps } from './sqlite-feedback.js';
import { createNotesOps } from './sqlite-notes.js';
import { initializeSqliteSchema } from './sqlite-schema.js';
import { createSectionsOps } from './sqlite-sections.js';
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
  private readonly notes: ReturnType<typeof createNotesOps>;
  private readonly sections: ReturnType<typeof createSectionsOps>;

  listBoards: CanvasStore['listBoards'];
  getBoard: CanvasStore['getBoard'];
  createBoard: CanvasStore['createBoard'];
  updateBoard: CanvasStore['updateBoard'];
  deleteBoard: CanvasStore['deleteBoard'];

  listArtboards: CanvasStore['listArtboards'];
  getArtboard: CanvasStore['getArtboard'];
  createArtboard: CanvasStore['createArtboard'];
  updateArtboard: CanvasStore['updateArtboard'];
  updateArtboardLayout: CanvasStore['updateArtboardLayout'];
  deleteArtboard: CanvasStore['deleteArtboard'];

  listArtboardVersions: CanvasStore['listArtboardVersions'];
  getArtboardVersion: CanvasStore['getArtboardVersion'];
  revertArtboardVersion: CanvasStore['revertArtboardVersion'];

  listComments: CanvasStore['listComments'];
  createComment: CanvasStore['createComment'];
  resolveComment: CanvasStore['resolveComment'];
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
    this.notes = createNotesOps(ctx);
    this.sections = createSectionsOps(ctx);

    this.listBoards = this.boardsArtboards.listBoards;
    this.getBoard = this.boardsArtboards.getBoard;
    this.createBoard = this.boardsArtboards.createBoard;
    this.updateBoard = this.boardsArtboards.updateBoard;
    this.deleteBoard = this.boardsArtboards.deleteBoard;

    this.listArtboards = this.boardsArtboards.listArtboards;
    this.getArtboard = this.boardsArtboards.getArtboard;
    this.createArtboard = this.boardsArtboards.createArtboard;
    this.updateArtboard = this.boardsArtboards.updateArtboard;
    this.updateArtboardLayout = this.boardsArtboards.updateArtboardLayout;
    this.deleteArtboard = this.boardsArtboards.deleteArtboard;

    this.listArtboardVersions = this.boardsArtboards.listArtboardVersions;
    this.getArtboardVersion = this.boardsArtboards.getArtboardVersion;
    this.revertArtboardVersion = this.boardsArtboards.revertArtboardVersion;

    this.listComments = this.feedback.listComments;
    this.createComment = this.feedback.createComment;
    this.resolveComment = this.feedback.resolveComment;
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
    timestamp = new Date().toISOString(),
    extra?: Pick<StoreChangeEvent, 'layout'>,
  ): void {
    const event: StoreChangeEvent = {
      type,
      boardId,
      entityId,
      timestamp,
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
