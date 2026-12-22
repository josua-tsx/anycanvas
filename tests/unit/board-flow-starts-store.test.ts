import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { type StoreChangeEvent, StoreError } from '../../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

describe('board_flow_starts SQLite schema, one-time seeding, bidirectional sync & cascade (AC-7)', () => {
  let tempDir = '';
  let store: SqliteCanvasStore | null = null;

  afterEach(() => {
    if (store) {
      store.close();
      store = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = '';
    }
  });

  it('seeds board_flow_starts from legacy boards.prototype_start_artboard_id strictly once on first table creation', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-flow-starts-seed-'));
    const dbPath = join(tempDir, 'legacy.db');

    // Create a DB with boards + artboards + legacy prototype_start_artboard_id, but NO board_flow_starts table yet
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      PRAGMA foreign_keys = ON;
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
      CREATE TABLE artboards (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        idempotency_key TEXT,
        title TEXT NOT NULL,
        html TEXT NOT NULL,
        tokens_css TEXT,
        tweak_controls_json TEXT NOT NULL DEFAULT '[]',
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        viewport_preset TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        source_json TEXT NOT NULL,
        current_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const ts = '2026-01-01T00:00:00.000Z';
    legacyDb
      .prepare(
        `INSERT INTO boards (id, name, design_md, tokens_css, prototype_start_artboard_id, created_at, updated_at)
         VALUES ('b1', 'Legacy Flow Board', '', '', 'a1', ?, ?)`,
      )
      .run(ts, ts);
    legacyDb
      .prepare(
        `INSERT INTO artboards (id, board_id, title, html, x, y, width, height, viewport_preset, source_json, current_version_id, created_at, updated_at)
         VALUES ('a1', 'b1', 'Welcome Screen', '<div>Welcome</div>', 0, 0, 390, 800, 'mobile', '{}', 'v1', ?, ?)`,
      )
      .run(ts, ts);
    legacyDb.close();

    // First boot creates board_flow_starts and seeds 1 row
    store = new SqliteCanvasStore(dbPath);
    const seeded = await store.listBoardFlowStarts('b1');
    expect(seeded).toHaveLength(1);
    expect(seeded[0]!.artboardId).toBe('a1');
    expect(seeded[0]!.name).toBe('Welcome Screen');
    expect(seeded[0]!.position).toBe(0);
    expect(seeded[0]!.pageId).toBeTruthy();

    // Verify table schema has NO denormalized page_id column
    const cols = store
      .getDatabase()
      .prepare('PRAGMA table_info(board_flow_starts)')
      .all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === 'page_id')).toBe(false);

    // Manually clear board_flow_starts while leaving legacy column populated to verify strictly-once seeding
    store.getDatabase().prepare('DELETE FROM board_flow_starts').run();
    store
      .getDatabase()
      .prepare("UPDATE boards SET prototype_start_artboard_id = 'a1' WHERE id = 'b1'")
      .run();
    store.close();
    store = null;

    // Second boot sees board_flow_starts already exists -> must NOT re-seed
    store = new SqliteCanvasStore(dbPath);
    const afterReboot = await store.listBoardFlowStarts('b1');
    expect(afterReboot).toHaveLength(0);
  });

  it('derives pageId via JOIN artboards, enforces UNIQUE(board_id, artboard_id), and syncs bidirectionally with legacy prototypeStartArtboardId', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-flow-starts-sync-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));

    const events: StoreChangeEvent[] = [];
    store.subscribe((ev) => events.push(ev));

    const board = await store.createBoard({ name: 'Multi-Flow App' });
    const [page1] = await store.listBoardPages(board.id);
    const page2 = await store.createBoardPage({ boardId: board.id, name: 'Checkout' });

    const a1 = await store.createArtboard({
      boardId: board.id,
      pageId: page1!.id,
      title: 'Welcome',
      html: '<div>Welcome</div>',
      viewportPreset: 'mobile',
    });
    const a2 = await store.createArtboard({
      boardId: board.id,
      pageId: page1!.id,
      title: 'Cart',
      html: '<div>Cart</div>',
      viewportPreset: 'mobile',
    });

    // Legacy updateBoard(non-null) upserts board_flow_starts
    events.length = 0;
    await store.updateBoard(board.id, { prototypeStartArtboardId: a1.id });
    let starts = await store.listBoardFlowStarts(board.id);
    expect(starts).toHaveLength(1);
    expect(starts[0]!.artboardId).toBe(a1.id);
    expect(starts[0]!.pageId).toBe(page1!.id);
    expect(events.map((e) => e.type)).toContain('flow-start:changed');

    // Moving artboard a1 to page2 immediately updates derived pageId via JOIN
    await store.updateArtboard(a1.id, { pageId: page2.id });
    starts = await store.listBoardFlowStarts(board.id);
    expect(starts[0]!.pageId).toBe(page2.id);

    // Duplicate flow start on same artboard rejects with VALIDATION_ERROR
    await expect(
      store.createBoardFlowStart({ boardId: board.id, artboardId: a1.id, name: 'Duplicate' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    // Legacy updateBoard(null) deletes the flow start matching prior prototype_start_artboard_id
    events.length = 0;
    const clearedBoard = await store.updateBoard(board.id, { prototypeStartArtboardId: null });
    expect(clearedBoard.prototypeStartArtboardId).toBeNull();
    expect(await store.listBoardFlowStarts(board.id)).toHaveLength(0);
    expect(events.map((e) => e.type)).toContain('flow-start:deleted');

    // Create two flow starts -> boards.prototype_start_artboard_id follows lowest position
    const fs1 = await store.createBoardFlowStart({
      boardId: board.id,
      artboardId: a1.id,
      name: 'Onboarding',
    });
    expect(fs1.position).toBe(0);
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBe(a1.id);

    const fs2 = await store.createBoardFlowStart({
      boardId: board.id,
      artboardId: a2.id,
      name: 'Shopping',
    });
    expect(fs2.position).toBe(1);
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBe(a1.id);

    // Reorder fs2 to position 0 -> boards.prototype_start_artboard_id switches to a2
    const renamedMoved = await store.updateBoardFlowStart(fs2.id, {
      name: 'Quick Checkout',
      position: 0,
    });
    expect(renamedMoved.name).toBe('Quick Checkout');
    expect(renamedMoved.position).toBe(0);
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBe(a2.id);

    // Delete fs2 -> boards.prototype_start_artboard_id falls back to a1
    await store.deleteBoardFlowStart(fs2.id);
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBe(a1.id);

    // Delete fs1 -> boards.prototype_start_artboard_id becomes null
    await store.deleteBoardFlowStart(fs1.id);
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBeNull();

    // createArtboardsBatch with prototypeStartRef upserts board_flow_starts
    events.length = 0;
    const batch = await store.createArtboardsBatch({
      boardId: board.id,
      pageId: page1!.id,
      screens: [{ ref: 's1', title: 'Batch Start', html: '<div>Batch</div>' }],
      prototypeStartRef: 's1',
    });
    starts = await store.listBoardFlowStarts(board.id);
    expect(starts).toHaveLength(1);
    expect(starts[0]!.artboardId).toBe(batch.artboards[0]!.id);
    expect(events.map((e) => e.type)).toContain('flow-start:changed');

    // Cascade delete when artboard is deleted
    await store.deleteArtboard(batch.artboards[0]!.id);
    expect(await store.listBoardFlowStarts(board.id)).toHaveLength(0);
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBeNull();

    // Cascade delete when page is deleted promotes remaining page's flow start
    await store.createBoardFlowStart({ boardId: board.id, artboardId: a1.id, name: 'On Page 2' });
    await store.createBoardFlowStart({ boardId: board.id, artboardId: a2.id, name: 'On Page 1' });
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBe(a1.id);
    await store.deleteBoardPage(page2.id);
    starts = await store.listBoardFlowStarts(board.id);
    expect(starts).toHaveLength(1);
    expect(starts[0]!.artboardId).toBe(a2.id);
    expect((await store.getBoard(board.id))?.prototypeStartArtboardId).toBe(a2.id);
  });

  it('rejects missing or cross-board entities cleanly', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-flow-starts-err-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
    const b1 = await store.createBoard({ name: 'B1' });
    const b2 = await store.createBoard({ name: 'B2' });
    const a2 = await store.createArtboard({
      boardId: b2.id,
      title: 'Other Board Screen',
      html: '<div>Other</div>',
    });

    await expect(
      store.createBoardFlowStart({ boardId: b1.id, artboardId: a2.id, name: 'Cross' }),
    ).rejects.toThrow(StoreError);
    await expect(store.updateBoardFlowStart('missing', { name: 'X' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(store.deleteBoardFlowStart('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
