import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import {
  type FlowTransition,
  MAX_FLOWS_PER_BOARD,
  type StoreChangeEvent,
  StoreError,
} from '../../src/shared/types.js';

let tempDir = '';
let dbPath = '';
let store: SqliteCanvasStore;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-flows-store-'));
  dbPath = join(tempDir, 'canvas.db');
  store = new SqliteCanvasStore(dbPath);
});

afterEach(() => {
  store.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function expectStoreError(
  promise: Promise<unknown>,
  code: StoreError['code'],
): Promise<void> {
  try {
    await promise;
    expect.fail(`Expected StoreError(${code}) but promise resolved`);
  } catch (err) {
    expect(err).toBeInstanceOf(StoreError);
    expect((err as StoreError).code).toBe(code);
  }
}

describe('SqliteCanvasStore flows & prototypeStartArtboardId', () => {
  it('migrates pre-v3.2 SQLite DBs lacking flows table and boards.prototype_start_artboard_id (AC-9)', async () => {
    store.close();
    const legacyPath = join(tempDir, 'legacy-v31.db');
    const legacyDb = new DatabaseSync(legacyPath);
    legacyDb.exec(`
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
        tweak_controls_json TEXT NOT NULL DEFAULT '[]',
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        viewport_preset TEXT NOT NULL,
        source_json TEXT NOT NULL,
        current_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, decided_artboard_id, created_at, updated_at)
      VALUES ('b-legacy', 'Legacy Board', '# Design', NULL, ':root {}', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO artboards (id, board_id, idempotency_key, title, html, tokens_css, tweak_controls_json, x, y, width, height, viewport_preset, source_json, current_version_id, created_at, updated_at)
      VALUES
        ('a-1', 'b-legacy', NULL, 'Home', '<button id="go">Go</button>', NULL, '[]', 0, 0, 390, 800, 'mobile', '{}', 'v-1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('a-2', 'b-legacy', NULL, 'Detail', '<div>Detail</div>', NULL, '[]', 454, 0, 390, 800, 'mobile', '{}', 'v-2', '2026-01-01T00:00:01.000Z', '2026-01-01T00:00:01.000Z');
    `);
    legacyDb.close();

    const migrated = new SqliteCanvasStore(legacyPath);
    try {
      const board = await migrated.getBoard('b-legacy');
      expect(board).not.toBeNull();
      expect(board?.name).toBe('Legacy Board');
      expect(board?.prototypeStartArtboardId).toBeNull();
      expect(await migrated.listArtboards('b-legacy')).toHaveLength(2);
      expect(await migrated.listFlows('b-legacy')).toEqual([]);

      const flow = await migrated.createFlow({
        boardId: 'b-legacy',
        fromArtboardId: 'a-1',
        toArtboardId: 'a-2',
        triggerSelector: '#go',
      });
      expect(flow.label).toBe('');
      expect(flow.transition).toBe('fade');
    } finally {
      migrated.close();
    }
  });

  it('supports Flow CRUD, omitted label default, and prototypeStartArtboardId pinning', async () => {
    const board = await store.createBoard({ name: 'Flow Board' });
    const a1 = await store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<button id="next">Next</button>',
    });
    const a2 = await store.createArtboard({
      boardId: board.id,
      title: 'Cart',
      html: '<div>Cart</div>',
    });
    const a3 = await store.createArtboard({
      boardId: board.id,
      title: 'Checkout',
      html: '<div>Checkout</div>',
    });

    const f1 = await store.createFlow({
      boardId: board.id,
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      triggerSelector: '#next',
      triggerSnippet: 'Next',
    });
    expect(f1.label).toBe('');
    expect(f1.transition).toBe('fade');
    expect(f1.triggerSelector).toBe('#next');
    expect(f1.triggerSnippet).toBe('Next');

    const f2 = await store.createFlow({
      boardId: board.id,
      fromArtboardId: a2.id,
      toArtboardId: a3.id,
      label: 'Proceed',
      transition: 'slide-left',
    });
    expect(f2.triggerSelector).toBeNull();
    expect(f2.transition).toBe('slide-left');

    const listed = await store.listFlows(board.id);
    expect(listed.map((f) => f.id)).toEqual([f1.id, f2.id]);

    const updated = await store.updateFlow(f1.id, {
      toArtboardId: a3.id,
      label: 'Express Checkout',
      transition: 'instant',
      triggerSelector: '[data-flow="express"]',
    });
    expect(updated.toArtboardId).toBe(a3.id);
    expect(updated.label).toBe('Express Checkout');
    expect(updated.transition).toBe('instant');
    expect(updated.triggerSelector).toBe('[data-flow="express"]');

    // Pin and clear prototypeStartArtboardId
    const pinned = await store.updateBoard(board.id, { prototypeStartArtboardId: a1.id });
    expect(pinned.prototypeStartArtboardId).toBe(a1.id);
    const cleared = await store.updateBoard(board.id, { prototypeStartArtboardId: null });
    expect(cleared.prototypeStartArtboardId).toBeNull();

    await store.deleteFlow(f1.id);
    expect(await store.getFlow(f1.id)).toBeNull();
    expect((await store.listFlows(board.id)).map((f) => f.id)).toEqual([f2.id]);
  });

  it('rejects self-loops, cross-board/unknown artboards, invalid transitions, duplicates, and >100 flows atomically (AC-6)', async () => {
    const b1 = await store.createBoard({ name: 'B1' });
    const b2 = await store.createBoard({ name: 'B2' });
    const a1 = await store.createArtboard({ boardId: b1.id, title: 'S1', html: '<div>1</div>' });
    const a2 = await store.createArtboard({ boardId: b1.id, title: 'S2', html: '<div>2</div>' });
    const other = await store.createArtboard({
      boardId: b2.id,
      title: 'Other',
      html: '<div>O</div>',
    });

    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((e) => events.push(e));

    await expectStoreError(
      store.createFlow({ boardId: b1.id, fromArtboardId: a1.id, toArtboardId: a1.id }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.createFlow({ boardId: 'missing', fromArtboardId: a1.id, toArtboardId: a2.id }),
      'NOT_FOUND',
    );
    await expectStoreError(
      store.createFlow({ boardId: b1.id, fromArtboardId: 'missing', toArtboardId: a2.id }),
      'NOT_FOUND',
    );
    await expectStoreError(
      store.createFlow({ boardId: b1.id, fromArtboardId: a1.id, toArtboardId: other.id }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.createFlow({
        boardId: b1.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        transition: 'dissolve' as FlowTransition,
      }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.createFlow({
        boardId: b1.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        triggerSelector: '   ',
      }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.updateBoard(b1.id, { prototypeStartArtboardId: other.id }),
      'VALIDATION_ERROR',
    );

    // Duplicate element trigger & duplicate screen-level edge
    await store.createFlow({
      boardId: b1.id,
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      triggerSelector: '#cta',
    });
    await expectStoreError(
      store.createFlow({
        boardId: b1.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        triggerSelector: '#cta',
      }),
      'VALIDATION_ERROR',
    );

    await store.createFlow({
      boardId: b1.id,
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      triggerSelector: null,
    });
    await expectStoreError(
      store.createFlow({
        boardId: b1.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        triggerSelector: null,
      }),
      'VALIDATION_ERROR',
    );

    // Fill up to MAX_FLOWS_PER_BOARD (already have 2)
    for (let i = 2; i < MAX_FLOWS_PER_BOARD; i += 1) {
      await store.createFlow({
        boardId: b1.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        triggerSelector: `#btn-${i}`,
      });
    }
    await expectStoreError(
      store.createFlow({
        boardId: b1.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        triggerSelector: '#overflow',
      }),
      'VALIDATION_ERROR',
    );

    expect(events.filter((e) => e.type === 'flow:changed')).toHaveLength(MAX_FLOWS_PER_BOARD);
    unsub();
  });

  it('cascade-deletes flows, clears prototypeStartArtboardId, and emits events strictly post-commit (AC-7)', async () => {
    const board = await store.createBoard({ name: 'Cascade Board' });
    const a1 = await store.createArtboard({ boardId: board.id, title: 'A1', html: '<div>1</div>' });
    const a2 = await store.createArtboard({ boardId: board.id, title: 'A2', html: '<div>2</div>' });
    const a3 = await store.createArtboard({ boardId: board.id, title: 'A3', html: '<div>3</div>' });

    await store.updateBoard(board.id, { prototypeStartArtboardId: a1.id });
    const [syncedFlowStart] = await store.listBoardFlowStarts(board.id);
    expect(syncedFlowStart?.artboardId).toBe(a1.id);
    const f12 = await store.createFlow({
      boardId: board.id,
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      triggerSelector: '#to2',
    });
    const f23 = await store.createFlow({
      boardId: board.id,
      fromArtboardId: a2.id,
      toArtboardId: a3.id,
      triggerSelector: '#to3',
    });

    const observed: Array<{
      type: string;
      entityId: string;
      boardStart: string | null;
      flowCount: number;
    }> = [];
    const unsub = store.subscribe((ev) => {
      // Query store synchronously inside subscriber to prove post-commit visibility
      const rawDb = (store as unknown as { db: InstanceType<typeof DatabaseSync> }).db;
      const bRow = rawDb
        .prepare('SELECT prototype_start_artboard_id FROM boards WHERE id = ?')
        .get(board.id) as { prototype_start_artboard_id: string | null } | undefined;
      const cntRow = rawDb
        .prepare('SELECT COUNT(*) AS cnt FROM flows WHERE board_id = ?')
        .get(board.id) as { cnt: number };
      observed.push({
        type: ev.type,
        entityId: ev.entityId,
        boardStart: bRow?.prototype_start_artboard_id ?? null,
        flowCount: Number(cntRow.cnt),
      });
    });

    await store.deleteArtboard(a1.id);
    unsub();

    expect(observed).toEqual([
      { type: 'artboard:deleted', entityId: a1.id, boardStart: null, flowCount: 1 },
      { type: 'board:changed', entityId: board.id, boardStart: null, flowCount: 1 },
      { type: 'flow:deleted', entityId: f12.id, boardStart: null, flowCount: 1 },
      { type: 'flow-start:deleted', entityId: syncedFlowStart!.id, boardStart: null, flowCount: 1 },
    ]);
    expect((await store.listFlows(board.id)).map((f) => f.id)).toEqual([f23.id]);

    await store.deleteBoard(board.id);
    expect(await store.getFlow(f23.id)).toBeNull();
  });
});
