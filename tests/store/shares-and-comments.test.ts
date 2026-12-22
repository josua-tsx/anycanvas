import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { StoreError } from '../../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: typeof DatabaseSyncType };

describe('board_shares & stakeholder comments store (AC-2, AC-3)', () => {
  let tempDir: string;
  let store: SqliteCanvasStore;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-shares-store-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('manages board_shares CRUD, token rotation, and cascade delete', async () => {
    const board = await store.createBoard({ name: 'Share Board' });
    expect(await store.getBoardShare(board.id)).toBeNull();
    await expect(store.rotateBoardShareToken(board.id)).rejects.toThrow(StoreError);

    const created = await store.upsertBoardShare(board.id, {
      enabled: false,
      defaultMode: 'prototype',
      allowComments: true,
    });
    expect(created.enabled).toBe(false);
    expect(created.defaultMode).toBe('prototype');
    expect(created.allowComments).toBe(true);
    expect(created.token.length).toBeGreaterThanOrEqual(32);

    const byToken = await store.getBoardShareByToken(created.token);
    expect(byToken?.id).toBe(created.id);

    const updated = await store.upsertBoardShare(board.id, { enabled: true });
    expect(updated.token).toBe(created.token);
    expect(updated.enabled).toBe(true);

    const rotated = await store.rotateBoardShareToken(board.id);
    expect(rotated.token).not.toBe(created.token);
    expect(await store.getBoardShareByToken(created.token)).toBeNull();
    expect((await store.getBoardShareByToken(rotated.token))?.id).toBe(created.id);

    await store.deleteBoard(board.id);
    expect(await store.getBoardShareByToken(rotated.token)).toBeNull();
  });

  it('validates defaultMode, start targets, null clearing, and INSERT/UPDATE allowCanvas defaults', async () => {
    const board = await store.createBoard({ name: 'Share Modes Board' });
    const otherBoard = await store.createBoard({ name: 'Other Board' });
    const page1 = await store.createBoardPage({ boardId: board.id, name: 'Marketing' });
    const otherPage = await store.createBoardPage({ boardId: otherBoard.id, name: 'Other Page' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      pageId: page1.id,
      title: 'Start',
      html: '<div>Start</div>',
    });
    const otherArtboard = await store.createArtboard({
      boardId: otherBoard.id,
      pageId: otherPage.id,
      title: 'Other Start',
      html: '<div>Other</div>',
    });
    const flowStart = await store.createBoardFlowStart({
      boardId: board.id,
      artboardId: artboard.id,
      name: 'Main Flow',
    });
    const otherFlowStart = await store.createBoardFlowStart({
      boardId: otherBoard.id,
      artboardId: otherArtboard.id,
      name: 'Other Flow',
    });

    // Invalid defaultMode
    await expect(
      store.upsertBoardShare(board.id, { defaultMode: 'invalid' as 'app' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    // Unknown and cross-board startPageId / startFlowStartId
    await expect(
      store.upsertBoardShare(board.id, { startPageId: 'missing-page-id' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      store.upsertBoardShare(board.id, { startPageId: otherPage.id }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      store.upsertBoardShare(board.id, { startFlowStartId: 'missing-flow-id' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      store.upsertBoardShare(board.id, { startFlowStartId: otherFlowStart.id }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    // INSERT with 'app' and omitted allowCanvas defaults to false
    const appShare = await store.upsertBoardShare(board.id, {
      enabled: true,
      defaultMode: 'app',
      startPageId: page1.id,
      startFlowStartId: flowStart.id,
    });
    expect(appShare.defaultMode).toBe('app');
    expect(appShare.allowCanvas).toBe(false);
    expect(appShare.startPageId).toBe(page1.id);
    expect(appShare.startFlowStartId).toBe(flowStart.id);

    // UPDATE with omitted allowCanvas preserves existing true value
    const withCanvas = await store.upsertBoardShare(board.id, { allowCanvas: true });
    expect(withCanvas.allowCanvas).toBe(true);
    const preserved = await store.upsertBoardShare(board.id, { allowComments: true });
    expect(preserved.allowCanvas).toBe(true);

    // Passing null clears pinned start targets
    const cleared = await store.upsertBoardShare(board.id, {
      startPageId: null,
      startFlowStartId: null,
    });
    expect(cleared.startPageId).toBeNull();
    expect(cleared.startFlowStartId).toBeNull();

    // INSERT with legacy 'prototype' and omitted allowCanvas defaults to true
    const legacyBoard = await store.createBoard({ name: 'Legacy Proto Board' });
    const legacyShare = await store.upsertBoardShare(legacyBoard.id, {
      defaultMode: 'prototype',
    });
    expect(legacyShare.defaultMode).toBe('prototype');
    expect(legacyShare.allowCanvas).toBe(true);

    // UPDATE transitioning explicitly into 'app' resets allowCanvas to false when omitted
    const transitioned = await store.upsertBoardShare(legacyBoard.id, {
      defaultMode: 'app',
    });
    expect(transitioned.defaultMode).toBe('app');
    expect(transitioned.allowCanvas).toBe(false);
  });

  it('migrates pre-existing board_shares rows and backfills allow_canvas = 1 for prototype shares', async () => {
    const legacyDbPath = join(tempDir, 'legacy.db');
    const raw = new DatabaseSync(legacyDbPath);
    raw.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'local',
        name TEXT NOT NULL,
        design_md TEXT NOT NULL,
        linked_design_md_path TEXT,
        tokens_css TEXT NOT NULL,
        design_skill_id TEXT NOT NULL DEFAULT 'neutral',
        decided_artboard_id TEXT,
        prototype_start_artboard_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE board_shares (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL UNIQUE REFERENCES boards(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 1,
        default_mode TEXT NOT NULL DEFAULT 'canvas',
        allow_comments INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO boards (id, name, design_md, tokens_css, created_at, updated_at)
        VALUES ('b-proto', 'Proto', '', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO boards (id, name, design_md, tokens_css, created_at, updated_at)
        VALUES ('b-canvas', 'Canvas', '', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO board_shares (id, board_id, token, enabled, default_mode, allow_comments, created_at, updated_at)
        VALUES ('s-proto', 'b-proto', 'tok-proto-123456789012345678901234', 1, 'prototype', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO board_shares (id, board_id, token, enabled, default_mode, allow_comments, created_at, updated_at)
        VALUES ('s-canvas', 'b-canvas', 'tok-canvas-12345678901234567890123', 1, 'canvas', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    `);
    raw.close();

    const migrated = new SqliteCanvasStore(legacyDbPath);
    try {
      const protoShare = await migrated.getBoardShare('b-proto');
      expect(protoShare?.defaultMode).toBe('prototype');
      expect(protoShare?.allowCanvas).toBe(true);
      expect(protoShare?.startPageId).toBeNull();
      expect(protoShare?.startFlowStartId).toBeNull();

      const canvasShare = await migrated.getBoardShare('b-canvas');
      expect(canvasShare?.defaultMode).toBe('canvas');
      expect(canvasShare?.allowCanvas).toBe(false);

      // Explicit opt-out on migrated prototype share persists across re-open
      await migrated.upsertBoardShare('b-proto', { allowCanvas: false });
    } finally {
      migrated.close();
    }

    const reopened = new SqliteCanvasStore(legacyDbPath);
    try {
      const protoAfterReopen = await reopened.getBoardShare('b-proto');
      expect(protoAfterReopen?.allowCanvas).toBe(false);
    } finally {
      reopened.close();
    }
  });

  it('enforces stakeholder comment attribution, field bounds, and maxOpenComments cap', async () => {
    const board = await store.createBoard({ name: 'Comment Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<div>Home</div>',
    });

    await expect(
      store.createComment({
        artboardId: artboard.id,
        selector: '#btn',
        elementSnippet: 'Save',
        xPct: 10,
        yPct: 10,
        body: 'Looks good',
        authorType: 'stakeholder',
        authorName: '   ',
      }),
    ).rejects.toThrow(StoreError);

    await expect(
      store.createComment({
        artboardId: artboard.id,
        selector: 'x'.repeat(513),
        elementSnippet: 'Save',
        xPct: 10,
        yPct: 10,
        body: 'Too long selector',
      }),
    ).rejects.toThrow(StoreError);

    const c1 = await store.createComment({
      artboardId: artboard.id,
      selector: '#btn',
      elementSnippet: 'Save',
      xPct: 10,
      yPct: 10,
      body: 'Make CTA brighter',
      authorType: 'stakeholder',
      authorName: '  Sarah  ',
      maxOpenComments: 1,
    });
    expect(c1.authorType).toBe('stakeholder');
    expect(c1.authorName).toBe('Sarah');

    await expect(
      store.createComment({
        artboardId: artboard.id,
        selector: '#btn',
        elementSnippet: 'Save',
        xPct: 20,
        yPct: 20,
        body: 'Second comment',
        authorType: 'stakeholder',
        authorName: 'Alex',
        maxOpenComments: 1,
      }),
    ).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });

    await store.resolveComment(c1.id);
    const c2 = await store.createComment({
      artboardId: artboard.id,
      selector: '#btn',
      elementSnippet: 'Save',
      xPct: 20,
      yPct: 20,
      body: 'Allowed after resolve',
      authorType: 'stakeholder',
      authorName: 'Alex',
      maxOpenComments: 1,
    });
    expect(c2.authorName).toBe('Alex');
  });
});
