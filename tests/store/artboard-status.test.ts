import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { ArtboardStatus, StoreChangeEvent } from '../../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

describe('SqliteCanvasStore artboard.status & legacy migration (AC-3)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('supports multi-winner decided status, bidirectional mirroring, validation, and post-commit events', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const events: StoreChangeEvent[] = [];
    const unsubscribe = store.subscribe((ev) => events.push(ev));

    try {
      const board = await store.createBoard({ name: 'Multi-Winner Board' });

      const artA = await store.createArtboard({
        boardId: board.id,
        title: 'Screen A',
        html: '<main>A</main>',
      });
      expect(artA.status).toBe('draft');

      const artB = await store.createArtboard({
        boardId: board.id,
        title: 'Screen B',
        html: '<main>B</main>',
        status: 'decided',
      });
      expect(artB.status).toBe('decided');

      const artC = await store.createArtboard({
        boardId: board.id,
        title: 'Screen C',
        html: '<main>C</main>',
      });

      // Mark artA decided -> both artA and artB remain decided simultaneously
      const artADecided = await store.updateArtboard(artA.id, { status: 'decided' });
      expect(artADecided.status).toBe('decided');
      expect((await store.getArtboard(artB.id))?.status).toBe('decided');

      // Legacy updateBoard({ decidedArtboardId: artC.id }) sets artC.status = 'decided'
      // while leaving artA and artB decided, and emits artboard:changed
      const eventsBeforeLegacyDecide = events.length;
      const boardAfterLegacy = await store.updateBoard(board.id, { decidedArtboardId: artC.id });
      expect(boardAfterLegacy.decidedArtboardId).toBe(artC.id);
      expect((await store.getArtboard(artC.id))?.status).toBe('decided');
      expect((await store.getArtboard(artA.id))?.status).toBe('decided');
      expect((await store.getArtboard(artB.id))?.status).toBe('decided');
      expect(events.slice(eventsBeforeLegacyDecide).map((e) => e.type)).toEqual([
        'board:changed',
        'artboard:changed',
      ]);

      // Setting artA (not pointed to by decided_artboard_id) back to 'draft' leaves decided_artboard_id intact
      const eventsBeforeArtADraft = events.length;
      const artADraft = await store.updateArtboard(artA.id, { status: 'draft' });
      expect(artADraft.status).toBe('draft');
      expect((await store.getBoard(board.id))?.decidedArtboardId).toBe(artC.id);
      expect(events.slice(eventsBeforeArtADraft).map((e) => e.type)).toEqual(['artboard:changed']);

      // Setting artC (pointed to by decided_artboard_id) back to 'draft' clears decided_artboard_id and emits board:changed
      const eventsBeforeArtCDraft = events.length;
      const artCDraft = await store.updateArtboard(artC.id, { status: 'draft' });
      expect(artCDraft.status).toBe('draft');
      expect((await store.getBoard(board.id))?.decidedArtboardId).toBeNull();
      expect(events.slice(eventsBeforeArtCDraft).map((e) => e.type)).toEqual([
        'artboard:changed',
        'board:changed',
      ]);

      // Legacy updateBoard({ decidedArtboardId: null }) clears ONLY decided_artboard_id, keeping artB.status === 'decided'
      await store.updateBoard(board.id, { decidedArtboardId: artB.id });
      const cleared = await store.updateBoard(board.id, { decidedArtboardId: null });
      expect(cleared.decidedArtboardId).toBeNull();
      expect((await store.getArtboard(artB.id))?.status).toBe('decided');

      // Validation & NOT_FOUND
      await expect(
        store.createArtboard({
          boardId: board.id,
          title: 'Invalid',
          html: '<main>X</main>',
          status: 'approved' as ArtboardStatus,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.updateArtboard(artA.id, { status: '' as ArtboardStatus }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        store.updateArtboard('missing-artboard', { status: 'decided' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    } finally {
      unsubscribe();
      store.close();
    }
  });

  it('migrates boards.decided_artboard_id to artboards.status strictly once when adding the column', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'open-canvas-status-mig-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'legacy.db');
    const ts = '2026-01-01T00:00:00.000Z';

    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        design_md TEXT NOT NULL,
        linked_design_md_path TEXT,
        tokens_css TEXT NOT NULL,
        decided_artboard_id TEXT,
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
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        viewport_preset TEXT NOT NULL,
        source_json TEXT NOT NULL,
        current_version_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE artboard_versions (
        id TEXT PRIMARY KEY,
        artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        html TEXT NOT NULL,
        note TEXT,
        source_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE comments (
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

    rawDb
      .prepare(
        `INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, decided_artboard_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('b1', 'Legacy', '', null, '', 'art-1', ts, ts);

    rawDb
      .prepare(
        `INSERT INTO artboards (id, board_id, idempotency_key, title, html, tokens_css, x, y, width, height, viewport_preset, source_json, current_version_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'art-1',
        'b1',
        null,
        'Winner',
        '<main>1</main>',
        null,
        0,
        0,
        1280,
        800,
        'desktop',
        '{}',
        'v1',
        ts,
        ts,
      );

    rawDb
      .prepare(
        `INSERT INTO artboards (id, board_id, idempotency_key, title, html, tokens_css, x, y, width, height, viewport_preset, source_json, current_version_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'art-2',
        'b1',
        null,
        'Runner Up',
        '<main>2</main>',
        null,
        1344,
        0,
        1280,
        800,
        'desktop',
        '{}',
        'v2',
        ts,
        ts,
      );
    rawDb.close();

    // First open adds status column and backfills art-1 -> 'decided'
    const store1 = new SqliteCanvasStore(dbPath);
    try {
      expect((await store1.getArtboard('art-1'))?.status).toBe('decided');
      expect((await store1.getArtboard('art-2'))?.status).toBe('draft');
    } finally {
      store1.close();
    }

    // Verify backfill does NOT re-run on subsequent opens even if decided_artboard_id is set on a draft row
    const rawDb2 = new DatabaseSync(dbPath);
    rawDb2.prepare("UPDATE artboards SET status = 'draft' WHERE id = 'art-1'").run();
    rawDb2.prepare("UPDATE boards SET decided_artboard_id = 'art-1' WHERE id = 'b1'").run();
    rawDb2.close();

    const store2 = new SqliteCanvasStore(dbPath);
    try {
      expect((await store2.getArtboard('art-1'))?.status).toBe('draft');
    } finally {
      store2.close();
    }
  });
});
