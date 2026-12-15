import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

describe('SqliteCanvasStore legacy board_sections and board_briefs startup (AC-10)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('starts cleanly, lists boards, and preserves all core entities when legacy board_sections and board_briefs rows exist', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-legacy-tables-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'canvas.db');

    const initialStore = new SqliteCanvasStore(dbPath);
    const board = await initialStore.createBoard({
      name: 'Legacy Upgrade Board',
      designMd: '# Design',
      tokensCss: ':root { --brand: #0369a1; }',
    });
    const a1 = await initialStore.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main><h1>Home</h1></main>',
    });
    const a2 = await initialStore.createArtboard({
      boardId: board.id,
      title: 'Detail',
      html: '<main><h1>Detail</h1></main>',
    });
    await initialStore.createComment({
      artboardId: a1.id,
      selector: 'h1',
      elementSnippet: '<h1>Home</h1>',
      xPct: 10,
      yPct: 10,
      body: 'Keep heading',
    });
    await initialStore.createBoardNote({
      boardId: board.id,
      title: 'Note 1',
      body: 'Existing note',
      x: 50,
      y: 50,
    });
    await initialStore.createFlow({
      boardId: board.id,
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      label: 'Go detail',
    });
    await initialStore.createBoardReference({
      boardId: board.id,
      kind: 'doc',
      filename: 'spec-ref.txt',
      role: 'spec',
      mimeType: 'text/plain',
      bytes: 12,
      extractedText: 'Spec content',
    });
    await initialStore.createBoardFont({
      boardId: board.id,
      family: 'Custom Sans',
      weight: '400',
      style: 'normal',
      format: 'woff2',
      assetKey: 'font-custom.woff2',
      bytes: 1024,
    });
    initialStore.close();

    // Seed legacy board_sections and board_briefs rows directly in SQLite
    const rawDb = new DatabaseSync(dbPath);
    const now = new Date().toISOString();
    rawDb
      .prepare(
        `INSERT INTO board_sections (id, board_id, title, x, y, width, height, color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('legacy-sec-1', board.id, 'Legacy Section', 0, 0, 800, 600, '#0ea5e9', now, now);
    rawDb
      .prepare(
        `INSERT INTO board_briefs (id, board_id, intent, fidelity, prompt, target_artboard_ids, status, created_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'legacy-brief-1',
        board.id,
        'explore',
        'hi-fi',
        'Legacy queued brief',
        JSON.stringify([a1.id]),
        'pending',
        now,
        null,
      );
    rawDb.close();

    // Reopen SqliteCanvasStore against the seeded DB
    const reopenedStore = new SqliteCanvasStore(dbPath);
    try {
      const boards = await reopenedStore.listBoards();
      expect(boards.map((b) => b.id)).toContain(board.id);

      const loaded = await reopenedStore.getBoard(board.id);
      expect(loaded?.name).toBe('Legacy Upgrade Board');
      const artboards = await reopenedStore.listArtboards(board.id);
      expect(artboards).toHaveLength(2);
      expect(artboards.map((a) => a.id)).toEqual(expect.arrayContaining([a1.id, a2.id]));
      expect(await reopenedStore.listComments(board.id)).toHaveLength(1);
      expect(await reopenedStore.listBoardNotes(board.id)).toHaveLength(1);
      expect(await reopenedStore.listFlows(board.id)).toHaveLength(1);
      expect(await reopenedStore.listBoardReferences(board.id)).toHaveLength(1);
      expect(await reopenedStore.listBoardFonts(board.id)).toHaveLength(1);
    } finally {
      reopenedStore.close();
    }
  });
});
