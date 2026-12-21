import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { type StoreChangeEvent, StoreError } from '../../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

describe('Board Pages SQLite schema migration & store operations (AC-1, AC-2)', () => {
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

  it('migrates a populated pre-Pages SQLite DB idempotently with default Page 1 and zero data loss', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-pages-migration-'));
    const dbPath = join(tempDir, 'legacy.db');

    // Create a pre-Pages SQLite schema and populate boards, artboards, sections, and notes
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
      CREATE TABLE board_sections (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL DEFAULT 640,
        height REAL NOT NULL DEFAULT 520,
        color TEXT NOT NULL DEFAULT '#0ea5e9',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE board_notes (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL DEFAULT 320,
        height REAL NOT NULL DEFAULT 210,
        color TEXT NOT NULL DEFAULT 'paper',
        font_size TEXT NOT NULL DEFAULT 'md',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const ts = '2026-01-01T00:00:00.000Z';
    legacyDb
      .prepare(
        `INSERT INTO boards (id, name, design_md, tokens_css, created_at, updated_at)
         VALUES (?, ?, '', '', ?, ?), (?, ?, '', '', ?, ?)`,
      )
      .run('board-1', 'Legacy Populated', ts, ts, 'board-2', 'Legacy Empty', ts, ts);

    legacyDb
      .prepare(
        `INSERT INTO artboards (id, board_id, title, html, x, y, width, height, viewport_preset, source_json, current_version_id, created_at, updated_at)
         VALUES ('art-1', 'board-1', 'Home', '<div>Home</div>', 48, 64, 390, 800, 'mobile', '{}', 'v1', ?, ?)`,
      )
      .run(ts, ts);
    legacyDb
      .prepare(
        `INSERT INTO board_sections (id, board_id, title, x, y, width, height, color, created_at, updated_at)
         VALUES ('sec-1', 'board-1', 'Auth', 0, 0, 640, 520, '#0ea5e9', ?, ?)`,
      )
      .run(ts, ts);
    legacyDb
      .prepare(
        `INSERT INTO board_notes (id, board_id, title, body, x, y, width, height, color, font_size, created_at, updated_at)
         VALUES ('note-1', 'board-1', 'Spec', 'Keep spacing calm', 800, 64, 320, 210, 'paper', 'md', ?, ?)`,
      )
      .run(ts, ts);
    legacyDb.close();

    // First boot migrates
    store = new SqliteCanvasStore(dbPath);
    const pagesB1 = await store.listBoardPages('board-1');
    const pagesB2 = await store.listBoardPages('board-2');
    expect(pagesB1).toHaveLength(1);
    expect(pagesB1[0]!.name).toBe('Page 1');
    expect(pagesB1[0]!.position).toBe(0);
    expect(pagesB2).toHaveLength(1);
    expect(pagesB2[0]!.name).toBe('Page 1');
    expect(pagesB2[0]!.position).toBe(0);

    const artboards = await store.listArtboards('board-1');
    const sections = await store.listBoardSections('board-1');
    const notes = await store.listBoardNotes('board-1');
    expect(artboards).toHaveLength(1);
    expect(artboards[0]!.pageId).toBe(pagesB1[0]!.id);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.pageId).toBe(pagesB1[0]!.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.pageId).toBe(pagesB1[0]!.id);

    const firstPageId = pagesB1[0]!.id;
    store.close();
    store = null;

    // Second boot is strictly idempotent
    store = new SqliteCanvasStore(dbPath);
    const pagesB1Again = await store.listBoardPages('board-1');
    expect(pagesB1Again).toHaveLength(1);
    expect(pagesB1Again[0]!.id).toBe(firstPageId);
  });

  it('creates Page 1 for new boards, isolates auto-staggering per page, reorders, moves screens, and enforces last-page & cascade delete with post-commit events', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-pages-store-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));

    const events: StoreChangeEvent[] = [];
    store.subscribe((ev) => events.push(ev));

    const board = await store.createBoard({ name: 'Multi-Page App' });
    const initialPages = await store.listBoardPages(board.id);
    expect(initialPages).toHaveLength(1);
    const page1 = initialPages[0]!;
    expect(page1.name).toBe('Page 1');
    expect(page1.position).toBe(0);

    // Reject deleting the last remaining page
    await expect(store.deleteBoardPage(page1.id)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });

    // Create Page 2 and Page 3
    const page2 = await store.createBoardPage({ boardId: board.id, name: 'Onboarding' });
    const page3 = await store.createBoardPage({ boardId: board.id, name: 'Settings' });
    expect(page2.position).toBe(1);
    expect(page3.position).toBe(2);
    expect(events.some((e) => e.type === 'page:created' && e.entityId === page2.id)).toBe(true);

    // Auto-staggering isolates by page_id: Page 1 and Page 2 both start at x = 0
    const a1 = await store.createArtboard({
      boardId: board.id,
      pageId: page1.id,
      title: 'P1 Home',
      html: '<div>P1</div>',
      viewportPreset: 'mobile',
    });
    const a2 = await store.createArtboard({
      boardId: board.id,
      pageId: page2.id,
      title: 'P2 Welcome',
      html: '<div>P2</div>',
      viewportPreset: 'mobile',
    });
    expect(a1.pageId).toBe(page1.id);
    expect(a2.pageId).toBe(page2.id);
    expect(a1.x).toBe(0);
    expect(a2.x).toBe(0);

    // Reorder pages transactionally
    const reordered = await store.reorderBoardPages(board.id, [page3.id, page1.id, page2.id]);
    expect(reordered.map((p) => p.id)).toEqual([page3.id, page1.id, page2.id]);
    expect(reordered.map((p) => p.position)).toEqual([0, 1, 2]);
    expect(events.some((e) => e.type === 'page:updated')).toBe(true);

    // Invalid reorder rejects without mutating order
    await expect(store.reorderBoardPages(board.id, [page1.id])).rejects.toThrow(StoreError);
    expect((await store.listBoardPages(board.id)).map((p) => p.id)).toEqual([
      page3.id,
      page1.id,
      page2.id,
    ]);

    // Move artboard across pages via updateArtboard
    const moved = await store.updateArtboard(a1.id, { pageId: page2.id });
    expect(moved.pageId).toBe(page2.id);

    // Add section, note, flow, and board pointers on page2, then delete page2
    await store.createBoardSection({
      boardId: board.id,
      pageId: page2.id,
      title: 'P2 Sec',
      x: 0,
      y: 0,
    });
    await store.createBoardNote({
      boardId: board.id,
      pageId: page2.id,
      title: 'P2 Note',
      body: 'Body',
      x: 10,
      y: 10,
    });
    await store.createFlow({
      boardId: board.id,
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      label: 'Next',
    });
    await store.updateBoard(board.id, {
      decidedArtboardId: a1.id,
      prototypeStartArtboardId: a2.id,
    });

    events.length = 0;
    await store.deleteBoardPage(page2.id);

    expect(await store.listArtboards(board.id)).toHaveLength(0);
    expect(await store.listBoardSections(board.id)).toHaveLength(0);
    expect(await store.listBoardNotes(board.id)).toHaveLength(0);
    expect(await store.listFlows(board.id)).toHaveLength(0);

    const updatedBoard = await store.getBoard(board.id);
    expect(updatedBoard?.decidedArtboardId).toBeNull();
    expect(updatedBoard?.prototypeStartArtboardId).toBeNull();

    expect(events.map((e) => e.type)).toContain('page:deleted');
    expect(events.map((e) => e.type)).toContain('board:changed');
  });
});
