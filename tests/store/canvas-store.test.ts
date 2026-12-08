import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import {
  AUTO_STAGGER_GAP_PX,
  MAX_ARTBOARD_HTML_BYTES,
  MAX_BOARD_TEXT_BYTES,
  MAX_BRIEF_TEXT_BYTES,
  MAX_TWEAK_CONTROLS_PER_ARTBOARD,
  type StoreChangeEvent,
  StoreError,
  type TweakControl,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../src/shared/types.js';

let tempDir = '';
let dbPath = '';
let store: SqliteCanvasStore;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-store-'));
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

describe('SqliteCanvasStore contract', () => {
  it('supports Board CRUD, design system updates, validation, and atomic cascade deletes (FR-1, FR-2)', async () => {
    const board = await store.createBoard({
      name: 'Landing Exploration',
      designMd: '# Tokens\nPrimary indigo',
      tokensCss: ':root { --brand: #4f46e5; }',
      linkedDesignMdPath: '/tmp/repo/DESIGN.md',
    });

    expect(board.name).toBe('Landing Exploration');
    expect(board.designMd).toBe('# Tokens\nPrimary indigo');
    expect(board.tokensCss).toBe(':root { --brand: #4f46e5; }');
    expect(board.linkedDesignMdPath).toBe('/tmp/repo/DESIGN.md');

    const boards = await store.listBoards();
    expect(boards).toHaveLength(1);
    expect(boards[0]?.id).toBe(board.id);

    const updated = await store.updateBoard(board.id, {
      name: 'Pricing Exploration',
      tokensCss: ':root { --brand: #0ea5e9; }',
      linkedDesignMdPath: null,
    });
    expect(updated.name).toBe('Pricing Exploration');
    expect(updated.tokensCss).toBe(':root { --brand: #0ea5e9; }');
    expect(updated.linkedDesignMdPath).toBeNull();

    await expectStoreError(store.createBoard({ name: '   ' }), 'VALIDATION_ERROR');
    await expectStoreError(store.updateBoard(board.id, { name: '' }), 'VALIDATION_ERROR');
    await expectStoreError(store.updateBoard('missing-board', { name: 'X' }), 'NOT_FOUND');
    await expectStoreError(store.deleteBoard('missing-board'), 'NOT_FOUND');

    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Hero',
      html: '<div>Hero</div>',
    });
    await store.createComment({
      artboardId: artboard.id,
      selector: 'div',
      elementSnippet: 'Hero',
      xPct: 10,
      yPct: 20,
      body: 'Make bigger',
    });

    await store.deleteBoard(board.id);
    expect(await store.getBoard(board.id)).toBeNull();
    expect(await store.listArtboards(board.id)).toEqual([]);
    expect(await store.listArtboardVersions(artboard.id)).toEqual([]);
    expect(await store.listComments(board.id)).toEqual([]);
  });

  it('auto-staggers new artboards by 64px and updates layout without creating versions (FR-4)', async () => {
    const board = await store.createBoard({ name: 'Layout Board' });

    const first = await store.createArtboard({
      boardId: board.id,
      title: 'Desktop 1',
      html: '<div>1</div>',
    });
    expect(first.x).toBe(0);
    expect(first.y).toBe(0);
    expect(first.viewportPreset).toBe('desktop');
    expect(first.width).toBe(VIEWPORT_WIDTHS.desktop);

    const second = await store.createArtboard({
      boardId: board.id,
      title: 'Mobile 2',
      html: '<div>2</div>',
      viewportPreset: 'mobile',
    });
    expect(second.x).toBe(VIEWPORT_WIDTHS.desktop + AUTO_STAGGER_GAP_PX);
    expect(second.y).toBe(0);
    expect(second.width).toBe(VIEWPORT_WIDTHS.mobile);

    const third = await store.createArtboard({
      boardId: board.id,
      title: 'Tablet 3',
      html: '<div>3</div>',
      viewportPreset: 'tablet',
    });
    expect(third.x).toBe(
      VIEWPORT_WIDTHS.desktop + AUTO_STAGGER_GAP_PX + VIEWPORT_WIDTHS.mobile + AUTO_STAGGER_GAP_PX,
    );

    const explicit = await store.createArtboard({
      boardId: board.id,
      title: 'Pinned',
      html: '<div>4</div>',
      x: 50,
      y: 900,
    });
    expect(explicit.x).toBe(50);
    expect(explicit.y).toBe(900);

    const moved = await store.updateArtboardLayout(first.id, {
      x: 120,
      y: 240,
      viewportPreset: 'tablet',
      width: VIEWPORT_WIDTHS.tablet,
    });
    expect(moved.x).toBe(120);
    expect(moved.y).toBe(240);
    expect(moved.viewportPreset).toBe('tablet');
    expect(moved.width).toBe(VIEWPORT_WIDTHS.tablet);
    expect(moved.currentVersionId).toBe(first.currentVersionId);
    expect(await store.listArtboardVersions(first.id)).toHaveLength(1);

    // Preset-only update should resize width automatically without creating a version.
    const presetResized = await store.updateArtboardLayout(first.id, {
      viewportPreset: 'mobile',
    });
    expect(presetResized.viewportPreset).toBe('mobile');
    expect(presetResized.width).toBe(VIEWPORT_WIDTHS.mobile);
    expect(presetResized.currentVersionId).toBe(first.currentVersionId);
    expect(await store.listArtboardVersions(first.id)).toHaveLength(1);
  });

  it('tracks immutable versions and supports 1-click revert without overwriting history (FR-12)', async () => {
    const board = await store.createBoard({ name: 'Versions Board' });
    const otherArtboard = await store.createArtboard({
      boardId: board.id,
      title: 'Other',
      html: '<div>Other</div>',
    });

    const created = await store.createArtboard({
      boardId: board.id,
      title: 'V1',
      html: '<div>Version 1</div>',
      source: { agent: 'cursor', model: 'gpt-5' },
      note: 'Initial draft',
    });

    const v1List = await store.listArtboardVersions(created.id);
    expect(v1List).toHaveLength(1);
    expect(v1List[0]?.id).toBe(created.currentVersionId);
    expect(v1List[0]?.versionNumber).toBe(1);
    expect(v1List[0]?.html).toBe('<div>Version 1</div>');

    // Updating metadata/tokens without changing html should not create a redundant version.
    const metaUpdated = await store.updateArtboard(created.id, {
      title: 'Renamed Title',
      tokensCss: ':root { --radius: 12px; }',
    });
    expect(metaUpdated.title).toBe('Renamed Title');
    expect(metaUpdated.tokensCss).toBe(':root { --radius: 12px; }');
    expect(metaUpdated.currentVersionId).toBe(created.currentVersionId);
    expect(await store.listArtboardVersions(created.id)).toHaveLength(1);

    const updated = await store.updateArtboard(created.id, {
      html: '<div>Version 2</div>',
      source: { agent: 'antigravity', model: 'gemini-4' },
      note: 'Second pass',
    });
    expect(updated.html).toBe('<div>Version 2</div>');
    expect(updated.currentVersionId).not.toBe(created.currentVersionId);

    const v2List = await store.listArtboardVersions(created.id);
    expect(v2List).toHaveLength(2);
    expect(v2List[0]?.html).toBe('<div>Version 1</div>');
    expect(v2List[1]?.html).toBe('<div>Version 2</div>');

    const reverted = await store.revertArtboardVersion(created.id, created.currentVersionId);
    expect(reverted.html).toBe('<div>Version 1</div>');
    expect(reverted.currentVersionId).not.toBe(created.currentVersionId);
    expect(reverted.currentVersionId).not.toBe(updated.currentVersionId);

    const v3List = await store.listArtboardVersions(created.id);
    expect(v3List).toHaveLength(3);
    expect(v3List[2]?.versionNumber).toBe(3);
    expect(v3List[2]?.html).toBe('<div>Version 1</div>');

    const fetchedVersion = await store.getArtboardVersion(created.currentVersionId);
    expect(fetchedVersion?.id).toBe(created.currentVersionId);
    expect(fetchedVersion?.html).toBe('<div>Version 1</div>');
    expect(await store.getArtboardVersion('missing-version')).toBeNull();

    await expectStoreError(store.revertArtboardVersion(created.id, 'unknown-version'), 'NOT_FOUND');
    await expectStoreError(
      store.revertArtboardVersion(created.id, otherArtboard.currentVersionId),
      'NOT_FOUND',
    );
  });

  it('enforces strict (boardId, idempotencyKey) idempotency without duplicating versions', async () => {
    const boardA = await store.createBoard({ name: 'Board A' });
    const boardB = await store.createBoard({ name: 'Board B' });

    const events: StoreChangeEvent[] = [];
    const unsubscribe = store.subscribe((event) => events.push(event));

    const first = await store.createArtboard({
      boardId: boardA.id,
      idempotencyKey: 'hero-screen',
      title: 'Hero',
      html: '<div>First</div>',
    });
    const eventCountAfterCreate = events.length;
    const retry = await store.createArtboard({
      boardId: boardA.id,
      idempotencyKey: 'hero-screen',
      title: 'Hero Retry With Different Payload',
      html: '<div>Should Not Overwrite</div>',
    });
    expect(events).toHaveLength(eventCountAfterCreate);
    unsubscribe();

    expect(retry.id).toBe(first.id);
    expect(retry.title).toBe('Hero');
    expect(retry.html).toBe('<div>First</div>');
    expect(retry.currentVersionId).toBe(first.currentVersionId);
    expect(await store.listArtboards(boardA.id)).toHaveLength(1);
    expect(await store.listArtboardVersions(first.id)).toHaveLength(1);

    // Same key on a different board creates its own artboard.
    const onBoardB = await store.createArtboard({
      boardId: boardB.id,
      idempotencyKey: 'hero-screen',
      title: 'Hero B',
      html: '<div>Board B</div>',
    });
    expect(onBoardB.id).not.toBe(first.id);

    // Null/omitted idempotency keys do not collide.
    const anon1 = await store.createArtboard({
      boardId: boardA.id,
      title: 'A1',
      html: '<div>A1</div>',
    });
    const anon2 = await store.createArtboard({
      boardId: boardA.id,
      title: 'A2',
      html: '<div>A2</div>',
    });
    expect(anon1.id).not.toBe(anon2.id);
    expect(await store.listArtboards(boardA.id)).toHaveLength(3);
  });

  it('manages comments, filtering, resolution, validation, and artboard cascade delete (FR-8)', async () => {
    const board = await store.createBoard({ name: 'Comments Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Card',
      html: '<button class="cta">Buy</button>',
    });

    const c1 = await store.createComment({
      artboardId: artboard.id,
      selector: 'button.cta',
      elementSnippet: 'Buy',
      xPct: 50,
      yPct: 75,
      body: 'Increase contrast',
    });
    expect(c1.status).toBe('open');
    expect(c1.resolvedAt).toBeNull();

    const resolved = await store.resolveComment(c1.id);
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolvedAt).not.toBeNull();

    const c2 = await store.createComment({
      artboardId: artboard.id,
      selector: 'h1',
      elementSnippet: 'Title',
      xPct: 20,
      yPct: 10,
      body: 'Shorten headline',
    });

    expect(await store.listComments(board.id, { status: 'open' })).toHaveLength(1);
    expect(await store.listComments(board.id, { status: 'resolved' })).toHaveLength(1);
    expect(await store.listComments(board.id, { artboardId: artboard.id })).toHaveLength(2);

    await expectStoreError(
      store.createComment({
        artboardId: artboard.id,
        selector: 'h1',
        elementSnippet: 'Title',
        xPct: 10,
        yPct: 10,
        body: '   \n\t  ',
      }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.createComment({
        artboardId: 'missing-artboard',
        selector: 'h1',
        elementSnippet: 'Title',
        xPct: 10,
        yPct: 10,
        body: 'Valid comment',
      }),
      'NOT_FOUND',
    );
    await expectStoreError(store.resolveComment('missing-comment'), 'NOT_FOUND');
    await expectStoreError(store.deleteComment('missing-comment'), 'NOT_FOUND');

    await store.deleteComment(c2.id);
    expect(await store.listComments(board.id)).toHaveLength(1);

    await store.deleteArtboard(artboard.id);
    expect(await store.listArtboardVersions(artboard.id)).toEqual([]);
    expect(await store.listComments(board.id)).toEqual([]);
  });

  it('rejects oversized >512KB HTML payloads, invalid viewports, and unknown IDs (FR-15)', async () => {
    const board = await store.createBoard({ name: 'Validation Board' });

    const exactHtml = 'a'.repeat(MAX_ARTBOARD_HTML_BYTES);
    const exactArtboard = await store.createArtboard({
      boardId: board.id,
      title: 'Exact 512KB',
      html: exactHtml,
    });
    expect(Buffer.byteLength(exactArtboard.html, 'utf8')).toBe(MAX_ARTBOARD_HTML_BYTES);

    const overHtml = 'a'.repeat(MAX_ARTBOARD_HTML_BYTES + 1);
    await expectStoreError(
      store.createArtboard({ boardId: board.id, title: 'Too Big', html: overHtml }),
      'PAYLOAD_TOO_LARGE',
    );

    // Multi-byte UTF-8 character test: length < 512KB chars, byteLength > 512KB bytes.
    const multibyteOver = 'é'.repeat(MAX_ARTBOARD_HTML_BYTES / 2 + 1);
    await expectStoreError(
      store.updateArtboard(exactArtboard.id, { html: multibyteOver }),
      'PAYLOAD_TOO_LARGE',
    );

    await expectStoreError(
      store.createArtboard({
        boardId: board.id,
        title: 'Bad Viewport',
        html: '<div/>',
        viewportPreset: 'watch' as ViewportPreset,
      }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.createArtboard({ boardId: 'missing-board', title: 'Missing', html: '<div/>' }),
      'NOT_FOUND',
    );
    await expectStoreError(
      store.updateArtboard('missing-artboard', { html: '<div/>' }),
      'NOT_FOUND',
    );
  });

  it('persists durable WAL state across close and reopen and emits change events (NFR-Durable)', async () => {
    const rawDb = new DatabaseSync(dbPath);
    const modeRow = rawDb.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    rawDb.close();
    expect(modeRow.journal_mode.toLowerCase()).toBe('wal');

    const events: StoreChangeEvent[] = [];
    const unsubscribe = store.subscribe((event) => events.push(event));

    const board = await store.createBoard({ name: 'Restart Test' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Screen',
      html: '<main>v1</main>',
    });
    await store.updateArtboard(artboard.id, { html: '<main>v2</main>' });
    const comment = await store.createComment({
      artboardId: artboard.id,
      selector: 'main',
      elementSnippet: 'v2',
      xPct: 50,
      yPct: 50,
      body: 'Looks good',
    });

    expect(events.map((e) => e.type)).toEqual([
      'board:changed',
      'artboard:changed',
      'artboard:changed',
      'comment:changed',
    ]);

    unsubscribe();
    await store.resolveComment(comment.id);
    expect(events).toHaveLength(4);

    // Throwing subscriber must not fail committed writes or prevent subsequent listeners from running.
    const secondaryEvents: StoreChangeEvent[] = [];
    const unsubThrow = store.subscribe(() => {
      throw new Error('subscriber failure');
    });
    const unsubSecondary = store.subscribe((e) => secondaryEvents.push(e));
    const resilientBoard = await store.createBoard({ name: 'Resilient Event Board' });
    expect(resilientBoard.name).toBe('Resilient Event Board');
    expect(secondaryEvents).toHaveLength(1);
    expect(secondaryEvents[0]?.entityId).toBe(resilientBoard.id);
    unsubThrow();
    unsubSecondary();

    store.close();
    store = new SqliteCanvasStore(dbPath);

    const reopenedBoard = await store.getBoard(board.id);
    expect(reopenedBoard?.name).toBe('Restart Test');
    const reopenedArtboard = await store.getArtboard(artboard.id);
    expect(reopenedArtboard?.html).toBe('<main>v2</main>');
    expect(await store.listArtboardVersions(artboard.id)).toHaveLength(2);
    const reopenedComments = await store.listComments(board.id);
    expect(reopenedComments).toHaveLength(1);
    expect(reopenedComments[0]?.status).toBe('resolved');
  });

  it('supports BoardReference and BoardFont CRUD, board cascade deletes, font validation, and 256 KB board text caps (AC-2, AC-3, AC-6, AC-12)', async () => {
    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((ev) => events.push(ev));

    const oversized = 'x'.repeat(MAX_BOARD_TEXT_BYTES + 1);
    await expectStoreError(
      store.createBoard({ name: 'Too Big Design', designMd: oversized }),
      'PAYLOAD_TOO_LARGE',
    );
    await expectStoreError(
      store.createBoard({ name: 'Too Big Tokens', tokensCss: oversized }),
      'PAYLOAD_TOO_LARGE',
    );

    const board = await store.createBoard({ name: 'Ref & Font Board' });
    await expectStoreError(
      store.updateBoard(board.id, { tokensCss: oversized }),
      'PAYLOAD_TOO_LARGE',
    );

    const ref = await store.createBoardReference({
      boardId: board.id,
      filename: 'brand-guide.pdf',
      role: 'brand',
      kind: 'pdf',
      mimeType: 'application/pdf',
      bytes: 2048,
      assetKey: 'abcdef0123456789abcdef01.pdf',
      extractedText: 'Primary ink #111111',
      previewAssetKeys: ['111111111111111111111111.png'],
      status: 'ready',
    });
    expect(ref.boardId).toBe(board.id);
    expect(ref.previewAssetKeys).toEqual(['111111111111111111111111.png']);
    expect((await store.listBoardReferences(board.id)).map((r) => r.id)).toEqual([ref.id]);
    expect((await store.getBoardReference(ref.id))?.filename).toBe('brand-guide.pdf');

    await expectStoreError(
      store.createBoardReference({
        boardId: 'missing-board',
        filename: 'a.png',
        kind: 'image',
        mimeType: 'image/png',
        bytes: 10,
      }),
      'NOT_FOUND',
    );

    const font = await store.createBoardFont({
      boardId: board.id,
      family: 'Acme Display',
      format: 'woff2',
      weight: '400 700',
      style: 'normal',
      assetKey: '222222222222222222222222.woff2',
      bytes: 4096,
    });
    expect(font.family).toBe('Acme Display');
    expect((await store.listBoardFonts(board.id)).map((f) => f.id)).toEqual([font.id]);

    await expectStoreError(
      store.createBoardFont({
        boardId: board.id,
        family: 'Bad;Font{}',
        format: 'woff2',
        weight: '400',
        style: 'normal',
        assetKey: '222222222222222222222222.woff2',
        bytes: 100,
      }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.createBoardFont({
        boardId: board.id,
        family: 'Acme Display',
        format: 'woff2',
        weight: 'invalid-weight',
        style: 'normal',
        assetKey: '222222222222222222222222.woff2',
        bytes: 100,
      }),
      'VALIDATION_ERROR',
    );

    await store.deleteBoardReference(ref.id);
    expect(await store.getBoardReference(ref.id)).toBeNull();

    // Cascade delete cleans up remaining references and fonts
    await store.createBoardReference({
      boardId: board.id,
      filename: 'inspo.png',
      kind: 'image',
      mimeType: 'image/png',
      bytes: 120,
      assetKey: '333333333333333333333333.png',
    });
    await store.deleteBoard(board.id);
    expect(await store.listBoardReferences(board.id)).toEqual([]);
    expect(await store.listBoardFonts(board.id)).toEqual([]);
    expect(events.some((e) => e.type === 'reference:changed')).toBe(true);
    expect(events.some((e) => e.type === 'reference:deleted')).toBe(true);
    expect(events.some((e) => e.type === 'font:changed')).toBe(true);
    unsub();
  });

  it('migrates legacy boards missing decided_artboard_id, validates same-board ownership, and clears decided pointer on deleteArtboard (AC-5)', async () => {
    const legacyDbPath = join(tempDir, 'legacy.db');
    const rawDb = new DatabaseSync(legacyDbPath);
    rawDb.exec(`
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        design_md TEXT NOT NULL,
        linked_design_md_path TEXT,
        tokens_css TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, created_at, updated_at)
      VALUES ('legacy-b1', 'Legacy Board', '# Legacy', NULL, '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    rawDb.close();

    const migrated = new SqliteCanvasStore(legacyDbPath);
    try {
      const legacyBoard = await migrated.getBoard('legacy-b1');
      expect(legacyBoard?.decidedArtboardId).toBeNull();

      const artA = await migrated.createArtboard({
        boardId: 'legacy-b1',
        title: 'Direction A',
        html: '<main>A</main>',
      });
      const otherBoard = await migrated.createBoard({ name: 'Other Board' });
      const artOther = await migrated.createArtboard({
        boardId: otherBoard.id,
        title: 'Other Screen',
        html: '<main>Other</main>',
      });

      // Unknown & cross-board artboardId rejected
      await expectStoreError(
        migrated.updateBoard('legacy-b1', { decidedArtboardId: 'missing-artboard' }),
        'VALIDATION_ERROR',
      );
      await expectStoreError(
        migrated.updateBoard('legacy-b1', { decidedArtboardId: artOther.id }),
        'VALIDATION_ERROR',
      );

      // Same-board decidedArtboardId persists across reopen
      const updated = await migrated.updateBoard('legacy-b1', { decidedArtboardId: artA.id });
      expect(updated.decidedArtboardId).toBe(artA.id);
    } finally {
      migrated.close();
    }

    // Reopen idempotently and verify decidedArtboardId survived + deleteArtboard clears it & emits board:changed
    const reopened = new SqliteCanvasStore(legacyDbPath);
    try {
      const board = await reopened.getBoard('legacy-b1');
      expect(board?.decidedArtboardId).toBeTruthy();
      const decidedId = board!.decidedArtboardId!;

      const events: StoreChangeEvent[] = [];
      const unsub = reopened.subscribe((evt) => events.push(evt));

      await reopened.deleteArtboard(decidedId);
      unsub();

      const afterDelete = await reopened.getBoard('legacy-b1');
      expect(afterDelete?.decidedArtboardId).toBeNull();
      expect(events.some((e) => e.type === 'artboard:deleted' && e.entityId === decidedId)).toBe(
        true,
      );
      expect(events.some((e) => e.type === 'board:changed' && e.boardId === 'legacy-b1')).toBe(
        true,
      );

      // Clearing explicitly with null works cleanly
      const artB = await reopened.createArtboard({
        boardId: 'legacy-b1',
        title: 'Direction B',
        html: '<main>B</main>',
      });
      await reopened.updateBoard('legacy-b1', { decidedArtboardId: artB.id });
      const cleared = await reopened.updateBoard('legacy-b1', { decidedArtboardId: null });
      expect(cleared.decidedArtboardId).toBeNull();
    } finally {
      reopened.close();
    }
  });

  it('migrates pre-v3 comments missing tag/w_pct/h_pct and adds board_briefs idempotently', async () => {
    const preV3Path = join(tempDir, 'pre-v3.db');
    const rawDb = new DatabaseSync(preV3Path);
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
        board_id TEXT NOT NULL,
        title TEXT NOT NULL,
        viewport TEXT NOT NULL,
        html TEXT NOT NULL,
        x REAL NOT NULL,
        y REAL NOT NULL,
        width REAL NOT NULL,
        height REAL NOT NULL,
        source_agent TEXT NOT NULL,
        source_model TEXT NOT NULL,
        current_version_id TEXT NOT NULL,
        idempotency_key TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE comments (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL,
        artboard_id TEXT NOT NULL,
        selector TEXT NOT NULL,
        element_snippet TEXT NOT NULL,
        x_pct REAL NOT NULL,
        y_pct REAL NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, decided_artboard_id, created_at, updated_at)
      VALUES ('b1', 'Pre-V3', '', NULL, '', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO artboards (id, board_id, title, viewport, html, x, y, width, height, source_agent, source_model, current_version_id, idempotency_key, created_at, updated_at)
      VALUES ('a1', 'b1', 'Home', 'desktop', '<div>Hi</div>', 0, 0, 1280, 800, 'antigravity', 'gemini', 'v1', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO comments (id, board_id, artboard_id, selector, element_snippet, x_pct, y_pct, body, status, created_at, resolved_at)
      VALUES ('c1', 'b1', 'a1', 'div', 'Hi', 25, 30, 'Legacy note', 'open', '2026-01-01T00:00:00Z', NULL);
    `);
    rawDb.close();

    const migrated = new SqliteCanvasStore(preV3Path);
    try {
      const comments = await migrated.listComments('b1', { artboardId: 'a1' });
      expect(comments).toHaveLength(1);
      expect(comments[0]?.tag).toBeNull();
      expect(comments[0]?.wPct).toBeNull();
      expect(comments[0]?.hPct).toBeNull();

      const tagged = await migrated.createComment({
        artboardId: 'a1',
        selector: 'div',
        elementSnippet: 'Hi',
        xPct: 10,
        yPct: 15,
        wPct: 40,
        hPct: 25,
        tag: 'layout',
        body: 'Tighten hero grid',
      });
      expect(tagged.tag).toBe('layout');
      expect(tagged.wPct).toBe(40);
      expect(tagged.hPct).toBe(25);

      const brief = await migrated.createBoardBrief({
        boardId: 'b1',
        intent: 'polish',
        fidelity: 'high-fi',
        prompt: 'Tighten editorial spacing',
        targetArtboardIds: ['a1'],
      });
      expect(brief.status).toBe('pending');
    } finally {
      migrated.close();
    }

    // Reopen idempotently to ensure migrations do not fail when columns/table already exist
    const reopened = new SqliteCanvasStore(preV3Path);
    try {
      expect(await reopened.listBoardBriefs('b1')).toHaveLength(1);
    } finally {
      reopened.close();
    }
  });

  it('validates comment tags and region bounds (wPct/hPct)', async () => {
    const board = await store.createBoard({ name: 'Comment Tags Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Card',
      html: '<main>Card</main>',
    });

    await expectStoreError(
      store.createComment({
        artboardId: artboard.id,
        selector: 'main',
        elementSnippet: 'Card',
        xPct: 20,
        yPct: 20,
        body: 'Invalid tag',
        tag: 'bogus' as never,
      }),
      'VALIDATION_ERROR',
    );

    await expectStoreError(
      store.createComment({
        artboardId: artboard.id,
        selector: 'main',
        elementSnippet: 'Card',
        xPct: 20,
        yPct: 20,
        wPct: 30,
        hPct: null,
        body: 'Half region',
      }),
      'VALIDATION_ERROR',
    );

    await expectStoreError(
      store.createComment({
        artboardId: artboard.id,
        selector: 'main',
        elementSnippet: 'Card',
        xPct: 20,
        yPct: 20,
        wPct: 0,
        hPct: 10,
        body: 'Zero width',
      }),
      'VALIDATION_ERROR',
    );

    await expectStoreError(
      store.createComment({
        artboardId: artboard.id,
        selector: 'main',
        elementSnippet: 'Card',
        xPct: 20,
        yPct: 20,
        wPct: 101,
        hPct: 10,
        body: 'Oversize width',
      }),
      'VALIDATION_ERROR',
    );
  });

  it('manages board_briefs CRUD, 16KB limit, targetArtboardIds ownership, idempotent completion, and cascade delete', async () => {
    const boardA = await store.createBoard({ name: 'Brief Board A' });
    const boardB = await store.createBoard({ name: 'Brief Board B' });
    const artA = await store.createArtboard({
      boardId: boardA.id,
      title: 'Screen A',
      html: '<div>A</div>',
    });
    const artB = await store.createArtboard({
      boardId: boardB.id,
      title: 'Screen B',
      html: '<div>B</div>',
    });

    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((evt) => events.push(evt));

    // > 16 KB rejected
    await expectStoreError(
      store.createBoardBrief({
        boardId: boardA.id,
        intent: 'explore',
        fidelity: 'high-fi',
        prompt: 'x'.repeat(MAX_BRIEF_TEXT_BYTES + 1),
      }),
      'PAYLOAD_TOO_LARGE',
    );

    // Cross-board or missing targetArtboardIds rejected
    await expectStoreError(
      store.createBoardBrief({
        boardId: boardA.id,
        intent: 'polish',
        fidelity: 'high-fi',
        prompt: 'Refine screen',
        targetArtboardIds: [artB.id],
      }),
      'VALIDATION_ERROR',
    );
    await expectStoreError(
      store.createBoardBrief({
        boardId: boardA.id,
        intent: 'polish',
        fidelity: 'high-fi',
        prompt: 'Refine missing',
        targetArtboardIds: ['missing-artboard'],
      }),
      'VALIDATION_ERROR',
    );

    const created = await store.createBoardBrief({
      boardId: boardA.id,
      intent: 'explore',
      fidelity: 'high-fi',
      prompt: 'Design mobile checkout flow',
      targetArtboardIds: [artA.id, artA.id],
    });
    expect(created.status).toBe('pending');
    expect(created.targetArtboardIds).toEqual([artA.id]);
    expect(created.completedAt).toBeNull();

    const listed = await store.listBoardBriefs(boardA.id);
    expect(listed.map((b) => b.id)).toEqual([created.id]);

    const completed = await store.updateBoardBrief(created.id, {
      status: 'done',
    });
    expect(completed.status).toBe('done');
    expect(completed.completedAt).not.toBeNull();

    // Idempotent second completion preserves completedAt without emitting duplicate event
    const eventCountBeforeIdempotent = events.length;
    const completedAgain = await store.updateBoardBrief(created.id, {
      status: 'done',
    });
    expect(completedAgain.completedAt).toBe(completed.completedAt);
    expect(events).toHaveLength(eventCountBeforeIdempotent);

    await store.deleteBoardBrief(created.id);
    expect(await store.getBoardBrief(created.id)).toBeNull();

    // Cascade delete cleans up briefs when board is deleted
    const brief2 = await store.createBoardBrief({
      boardId: boardA.id,
      intent: 'sync-design-system',
      fidelity: 'wireframe',
      prompt: 'Update surface tokens',
    });
    await store.deleteBoard(boardA.id);
    expect(await store.getBoardBrief(brief2.id)).toBeNull();
    expect(events.some((e) => e.type === 'brief:changed')).toBe(true);
    expect(events.some((e) => e.type === 'brief:deleted')).toBe(true);
    unsub();
  });

  it('persists tweakControls CRUD, preserves on omit, clears on null/[], skips version on tweak-only update, and respects idempotencyKey', async () => {
    const board = await store.createBoard({ name: 'Tweak Controls Board' });

    const defaultArt = await store.createArtboard({
      boardId: board.id,
      title: 'Default',
      html: '<main>Default</main>',
    });
    expect(defaultArt.tweakControls).toEqual([]);

    const controls: TweakControl[] = [
      {
        id: 'gap',
        label: 'Section Gap',
        group: 'Layout',
        kind: 'slider',
        target: { type: 'css-var', name: '--section-gap' },
        min: 8,
        max: 64,
        step: 4,
        unit: 'px',
        value: '24px',
        defaultValue: '24px',
      },
      {
        id: 'scale',
        label: 'Opacity Scale',
        kind: 'slider',
        target: { type: 'css-var', name: '--opacity-scale' },
        min: 0.2,
        max: 1,
        step: 0.1,
        value: '0.8',
        defaultValue: '1',
      },
      {
        id: 'accent',
        label: 'Accent Color',
        group: 'Theme',
        kind: 'color',
        target: { type: 'css-var', name: '--accent' },
        value: '#2563eb',
        defaultValue: '#1d4ed8',
      },
      {
        id: 'density',
        label: 'Density',
        group: 'Layout',
        kind: 'select',
        target: { type: 'data-attr', name: 'data-density' },
        options: [
          { label: 'Compact', value: 'compact' },
          { label: 'Comfortable', value: 'comfortable' },
        ],
        value: 'compact',
        defaultValue: 'comfortable',
      },
      {
        id: 'dark-mode',
        label: 'Dark Mode',
        kind: 'toggle',
        target: { type: 'data-attr', name: 'data-theme' },
        onValue: 'dark',
        offValue: 'light',
        value: 'dark',
        defaultValue: 'light',
      },
    ];

    const created = await store.createArtboard({
      boardId: board.id,
      idempotencyKey: 'idem-tweak-1',
      title: 'Tweakable',
      html: '<main>Tweakable</main>',
      tweakControls: controls,
    });
    expect(created.tweakControls).toEqual(controls);

    const fetched = await store.getArtboard(created.id);
    expect(fetched?.tweakControls).toEqual(controls);
    const listed = await store.listArtboards(board.id);
    expect(listed.find((a) => a.id === created.id)?.tweakControls).toEqual(controls);

    // Idempotent create returns existing artboard unchanged without overwriting tweakControls
    const idempotentRetry = await store.createArtboard({
      boardId: board.id,
      idempotencyKey: 'idem-tweak-1',
      title: 'Changed Title',
      html: '<main>Changed</main>',
      tweakControls: [],
    });
    expect(idempotentRetry.id).toBe(created.id);
    expect(idempotentRetry.tweakControls).toEqual(controls);

    // Omitting tweakControls on updateArtboard preserves existing controls
    const renamed = await store.updateArtboard(created.id, { title: 'Tweakable Renamed' });
    expect(renamed.tweakControls).toEqual(controls);
    expect(renamed.currentVersionId).toBe(created.currentVersionId);

    // Updating tweakControls + tokensCss without html does NOT append an ArtboardVersion and emits post-commit event
    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((evt) => events.push(evt));
    const updatedControls: TweakControl[] = [controls[0]!, controls[3]!];
    const tweakSaved = await store.updateArtboard(created.id, {
      tokensCss: ':root { --section-gap: 32px; }',
      tweakControls: updatedControls,
    });
    expect(tweakSaved.tweakControls).toEqual(updatedControls);
    expect(tweakSaved.tokensCss).toBe(':root { --section-gap: 32px; }');
    expect(tweakSaved.currentVersionId).toBe(created.currentVersionId);
    expect(await store.listArtboardVersions(created.id)).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('artboard:changed');
    expect(events[0]?.entityId).toBe(created.id);
    unsub();

    // Clearing with [] and null both result in []
    const clearedEmpty = await store.updateArtboard(created.id, { tweakControls: [] });
    expect(clearedEmpty.tweakControls).toEqual([]);

    await store.updateArtboard(created.id, { tweakControls: updatedControls });
    const clearedNull = await store.updateArtboard(created.id, { tweakControls: null });
    expect(clearedNull.tweakControls).toEqual([]);

    // Padded css-var select and toggle values normalize cleanly
    const paddedCssVarSaved = await store.updateArtboard(created.id, {
      tweakControls: [
        {
          id: 'sel-pad',
          label: 'Radius',
          kind: 'select',
          target: { type: 'css-var', name: '--radius' },
          options: [
            { label: 'Small', value: ' 12px ' },
            { label: 'Large', value: '24px' },
          ],
          value: ' 12px ',
          defaultValue: ' 12px ',
        },
        {
          id: 'tog-pad',
          label: 'Border',
          kind: 'toggle',
          target: { type: 'css-var', name: '--border-w' },
          onValue: ' 2px ',
          offValue: '0px',
          value: ' 2px ',
          defaultValue: ' 2px ',
        },
      ],
    });
    expect(paddedCssVarSaved.tweakControls[0]?.value).toBe('12px');
    expect(paddedCssVarSaved.tweakControls[0]?.defaultValue).toBe('12px');
    expect(paddedCssVarSaved.tweakControls[1]?.value).toBe('2px');
    expect(paddedCssVarSaved.tweakControls[1]?.defaultValue).toBe('2px');
  });

  it('validates tweakControls constraints atomically without mutating state or emitting events', async () => {
    const board = await store.createBoard({ name: 'Tweak Validation Board' });
    const initialControl: TweakControl = {
      id: 'c1',
      label: 'Accent',
      kind: 'color',
      target: { type: 'css-var', name: '--accent' },
      value: '#111111',
      defaultValue: '#111111',
    };
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Validated',
      html: '<main>Validated</main>',
      tweakControls: [initialControl],
    });

    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((evt) => events.push(evt));

    // Max 24 accepted
    const maxValid: TweakControl[] = Array.from(
      { length: MAX_TWEAK_CONTROLS_PER_ARTBOARD },
      (_, idx) => ({
        id: `ctrl-${idx}`,
        label: `Control ${idx}`,
        kind: 'color' as const,
        target: { type: 'css-var' as const, name: `--token-${idx}` },
        value: '#000000',
        defaultValue: '#000000',
      }),
    );
    const saved24 = await store.updateArtboard(artboard.id, { tweakControls: maxValid });
    expect(saved24.tweakControls).toHaveLength(MAX_TWEAK_CONTROLS_PER_ARTBOARD);
    events.length = 0;

    const invalidPayloads: unknown[] = [
      // Non-array
      'not-an-array',
      // > 24 controls
      [
        ...maxValid,
        {
          id: 'ctrl-24',
          label: 'Control 24',
          kind: 'color',
          target: { type: 'css-var', name: '--token-24' },
          value: '#000000',
          defaultValue: '#000000',
        },
      ],
      // Empty id / label
      [{ ...initialControl, id: '   ' }],
      [{ ...initialControl, label: '' }],
      // Duplicate id
      [initialControl, { ...initialControl, target: { type: 'css-var', name: '--other' } }],
      // Duplicate (target.type, target.name)
      [initialControl, { ...initialControl, id: 'c2', label: 'Other' }],
      [
        {
          id: 'd1',
          label: 'D1',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-mode' },
          onValue: 'a',
          offValue: 'b',
          value: 'a',
          defaultValue: 'b',
        },
        {
          id: 'd2',
          label: 'D2',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-mode' },
          onValue: 'a',
          offValue: 'b',
          value: 'a',
          defaultValue: 'b',
        },
      ],
      // Invalid css-var target names
      [{ ...initialControl, target: { type: 'css-var', name: 'accent' } }],
      [{ ...initialControl, target: { type: 'css-var', name: '--bad space' } }],
      // Invalid & reserved data-attr target names
      [
        {
          id: 't1',
          label: 'T1',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'density' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      [
        {
          id: 't2',
          label: 'T2',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-BadCase' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      [
        {
          id: 't3',
          label: 'T3',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-open-canvas-layer' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      [
        {
          id: 't4',
          label: 'T4',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-open-canvas-id' },
          onValue: 'on',
          offValue: 'off',
          value: 'on',
          defaultValue: 'off',
        },
      ],
      // Forbidden css-var value characters (;, {, }, \r, \n)
      [{ ...initialControl, value: '#fff; color: red' }],
      [{ ...initialControl, defaultValue: '#fff{}' }],
      [
        {
          id: 'sel-bad',
          label: 'Sel',
          kind: 'select',
          target: { type: 'css-var', name: '--font' },
          options: [
            { label: 'A', value: 'a\nb' },
            { label: 'B', value: 'b' },
          ],
          value: 'a\nb',
          defaultValue: 'b',
        },
      ],
      [
        {
          id: 'tog-bad',
          label: 'Tog',
          kind: 'toggle',
          target: { type: 'css-var', name: '--pad' },
          onValue: '10px\r',
          offValue: '20px',
          value: '20px',
          defaultValue: '20px',
        },
      ],
      // Invalid slider cases
      [
        {
          id: 's1',
          label: 'S1',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 10,
          max: 10,
          step: 1,
          value: '10px',
          defaultValue: '10px',
          unit: 'px',
        },
      ],
      [
        {
          id: 's2',
          label: 'S2',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 0,
          value: '5px',
          defaultValue: '5px',
          unit: 'px',
        },
      ],
      [
        {
          id: 's3',
          label: 'S3',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px;',
          value: '5px;',
          defaultValue: '5px;',
        },
      ],
      [
        {
          id: 's4',
          label: 'S4',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: '123',
          value: '5123',
          defaultValue: '5123',
        },
      ],
      [
        {
          id: 's5',
          label: 'S5',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'toolongunit',
          value: '5toolongunit',
          defaultValue: '5toolongunit',
        },
      ],
      [
        {
          id: 's6',
          label: 'S6',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px',
          value: '12px',
          defaultValue: '5px',
        },
      ],
      [
        {
          id: 's7',
          label: 'S7',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px',
          value: '5rem',
          defaultValue: '5px',
        },
      ],
      [
        {
          id: 's8',
          label: 'S8',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: Number.NaN,
          max: 10,
          step: 1,
          value: '5',
          defaultValue: '5',
        },
      ],
      [
        {
          id: 's9',
          label: 'S9',
          kind: 'slider',
          target: { type: 'css-var', name: '--s' },
          min: 0,
          max: 10,
          step: 1,
          unit: 'px',
          value: '1.px',
          defaultValue: '1px',
        },
      ],
      // Invalid color
      [{ ...initialControl, value: '   ' }],
      // Invalid select
      [
        {
          id: 'sel1',
          label: 'Sel1',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-v' },
          options: [{ label: 'Only', value: 'only' }],
          value: 'only',
          defaultValue: 'only',
        },
      ],
      [
        {
          id: 'sel2',
          label: 'Sel2',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-v' },
          options: [
            { label: 'A1', value: 'dup' },
            { label: 'A2', value: 'dup' },
          ],
          value: 'dup',
          defaultValue: 'dup',
        },
      ],
      [
        {
          id: 'sel3',
          label: 'Sel3',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-v' },
          options: [
            { label: 'A', value: 'a' },
            { label: 'B', value: 'b' },
          ],
          value: 'c',
          defaultValue: 'a',
        },
      ],
      // Invalid toggle
      [
        {
          id: 'tog1',
          label: 'Tog1',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-flag' },
          onValue: 'same',
          offValue: 'same',
          value: 'same',
          defaultValue: 'same',
        },
      ],
      [
        {
          id: 'tog2',
          label: 'Tog2',
          kind: 'toggle',
          target: { type: 'data-attr', name: 'data-flag' },
          onValue: 'on',
          offValue: 'off',
          value: 'other',
          defaultValue: 'off',
        },
      ],
    ];

    for (const payload of invalidPayloads) {
      await expectStoreError(
        store.updateArtboard(artboard.id, { tweakControls: payload as never }),
        'VALIDATION_ERROR',
      );
    }

    // Stored state remained untouched and zero events emitted
    expect(events).toHaveLength(0);
    const untouched = await store.getArtboard(artboard.id);
    expect(untouched?.tweakControls).toEqual(maxValid);
    unsub();
  });

  it('migrates pre-v3.1 SQLite database missing artboards.tweak_controls_json idempotently', async () => {
    const preV31Path = join(tempDir, 'pre-v31.db');
    const rawDb = new DatabaseSync(preV31Path);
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
        current_version_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(board_id, idempotency_key)
      );
      CREATE TABLE artboard_versions (
        id TEXT PRIMARY KEY,
        artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        html TEXT NOT NULL,
        note TEXT,
        source_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(artboard_id, version_number)
      );
      CREATE TABLE comments (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        artboard_id TEXT NOT NULL REFERENCES artboards(id) ON DELETE CASCADE,
        selector TEXT NOT NULL,
        element_snippet TEXT NOT NULL,
        x_pct REAL NOT NULL,
        y_pct REAL NOT NULL,
        tag TEXT,
        w_pct REAL,
        h_pct REAL,
        body TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE TABLE board_briefs (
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
      INSERT INTO boards (id, name, design_md, linked_design_md_path, tokens_css, decided_artboard_id, created_at, updated_at)
      VALUES ('b1', 'Legacy V3 Board', '# DS', NULL, ':root{}', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO artboards (id, board_id, idempotency_key, title, html, tokens_css, x, y, width, height, viewport_preset, source_json, current_version_id, created_at, updated_at)
      VALUES ('a1', 'b1', 'k1', 'Legacy Screen', '<main>Old</main>', NULL, 0, 0, 1280, 800, 'desktop', '{}', 'v1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO artboard_versions (id, artboard_id, version_number, html, note, source_json, created_at)
      VALUES ('v1', 'a1', 1, '<main>Old</main>', 'init', '{}', '2026-01-01T00:00:00Z');
      INSERT INTO comments (id, board_id, artboard_id, selector, element_snippet, x_pct, y_pct, tag, w_pct, h_pct, body, status, created_at, resolved_at)
      VALUES ('c1', 'b1', 'a1', 'main', 'Old', 10, 20, 'copy', NULL, NULL, 'Keep me', 'open', '2026-01-01T00:00:00Z', NULL);
      INSERT INTO board_briefs (id, board_id, intent, fidelity, prompt, target_artboard_ids, status, created_at, completed_at)
      VALUES ('br1', 'b1', 'polish', 'high-fi', 'Polish copy', '["a1"]', 'pending', '2026-01-01T00:00:00Z', NULL);
    `);
    rawDb.close();

    const migrated = new SqliteCanvasStore(preV31Path);
    try {
      expect(await migrated.getBoard('b1')).not.toBeNull();
      const legacyArt = await migrated.getArtboard('a1');
      expect(legacyArt?.tweakControls).toEqual([]);
      expect(await migrated.listArtboardVersions('a1')).toHaveLength(1);
      expect(await migrated.listComments('b1')).toHaveLength(1);
      expect(await migrated.listBoardBriefs('b1')).toHaveLength(1);

      const control: TweakControl = {
        id: 'density',
        label: 'Density',
        kind: 'toggle',
        target: { type: 'data-attr', name: 'data-density' },
        onValue: 'compact',
        offValue: 'normal',
        value: 'compact',
        defaultValue: 'normal',
      };
      const updated = await migrated.updateArtboard('a1', { tweakControls: [control] });
      expect(updated.tweakControls).toEqual([control]);
    } finally {
      migrated.close();
    }

    const reopened = new SqliteCanvasStore(preV31Path);
    try {
      const persisted = await reopened.getArtboard('a1');
      expect(persisted?.tweakControls).toHaveLength(1);
      expect(persisted?.tweakControls[0]?.id).toBe('density');
    } finally {
      reopened.close();
    }
  });

  it('keeps resolveComment idempotent when already resolved and batches feedback atomically (AC-7)', async () => {
    const board = await store.createBoard({ name: 'Feedback Batch Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main>Home</main>',
    });

    const c1 = await store.createComment({
      artboardId: artboard.id,
      selector: 'main',
      elementSnippet: 'Home',
      xPct: 10,
      yPct: 10,
      body: 'First comment',
    });
    const c2 = await store.createComment({
      artboardId: artboard.id,
      selector: 'main',
      elementSnippet: 'Home',
      xPct: 20,
      yPct: 20,
      body: 'Second comment',
    });
    const c3 = await store.createComment({
      artboardId: artboard.id,
      selector: 'main',
      elementSnippet: 'Home',
      xPct: 30,
      yPct: 30,
      body: 'Already resolved',
    });

    const b1 = await store.createBoardBrief({
      boardId: board.id,
      intent: 'polish',
      prompt: 'First brief',
    });
    const b2 = await store.createBoardBrief({
      boardId: board.id,
      intent: 'fix-comments',
      prompt: 'Already done brief',
    });

    // Resolve c3 and complete b2 first
    const firstResolvedC3 = await store.resolveComment(c3.id);
    const doneB2 = await store.updateBoardBrief(b2.id, { status: 'done' });

    const events: StoreChangeEvent[] = [];
    const unsubscribe = store.subscribe((ev) => events.push(ev));

    try {
      // Idempotent resolveComment: preserves resolvedAt and emits 0 events
      const secondResolvedC3 = await store.resolveComment(c3.id);
      expect(secondResolvedC3.status).toBe('resolved');
      expect(secondResolvedC3.resolvedAt).toBe(firstResolvedC3.resolvedAt);
      expect(events).toHaveLength(0);

      // Validation errors: empty inputs or blank IDs
      await expectStoreError(store.resolveFeedbackBatch({}), 'VALIDATION_ERROR');
      await expectStoreError(
        store.resolveFeedbackBatch({ commentIds: [], briefIds: [] }),
        'VALIDATION_ERROR',
      );
      await expectStoreError(
        store.resolveFeedbackBatch({ commentIds: ['   '] }),
        'VALIDATION_ERROR',
      );

      // Atomicity: unknown ID rejects with NOT_FOUND before mutating valid c1/b1
      await expectStoreError(
        store.resolveFeedbackBatch({
          commentIds: [c1.id, 'missing-comment'],
          briefIds: [b1.id],
        }),
        'NOT_FOUND',
      );
      await expectStoreError(
        store.resolveFeedbackBatch({
          commentIds: [c1.id],
          briefIds: [b1.id, 'missing-brief'],
        }),
        'NOT_FOUND',
      );

      const commentsAfterFailure = await store.listComments(board.id);
      expect(commentsAfterFailure.find((c) => c.id === c1.id)?.status).toBe('open');
      const briefsAfterFailure = await store.listBoardBriefs(board.id);
      expect(briefsAfterFailure.find((b) => b.id === b1.id)?.status).toBe('pending');
      expect(events).toHaveLength(0);

      // Successful batch with deduped IDs + already-resolved c3 + already-done b2
      const result = await store.resolveFeedbackBatch({
        commentIds: [c1.id, c2.id, c1.id, c3.id],
        briefIds: [b1.id, b2.id, b1.id],
      });
      expect(result).toEqual({
        resolvedCommentIds: [c1.id, c2.id, c3.id],
        completedBriefIds: [b1.id, b2.id],
      });

      // Only c1, c2, and b1 transitioned -> exactly 3 post-commit events
      expect(events.map((e) => `${e.type}:${e.entityId}`)).toEqual([
        `comment:changed:${c1.id}`,
        `comment:changed:${c2.id}`,
        `brief:changed:${b1.id}`,
      ]);

      const commentsAfterSuccess = await store.listComments(board.id);
      expect(commentsAfterSuccess.find((c) => c.id === c1.id)?.status).toBe('resolved');
      expect(commentsAfterSuccess.find((c) => c.id === c2.id)?.status).toBe('resolved');
      expect(commentsAfterSuccess.find((c) => c.id === c3.id)?.resolvedAt).toBe(
        firstResolvedC3.resolvedAt,
      );

      const briefsAfterSuccess = await store.listBoardBriefs(board.id);
      expect(briefsAfterSuccess.find((b) => b.id === b1.id)?.status).toBe('done');
      expect(briefsAfterSuccess.find((b) => b.id === b2.id)?.completedAt).toBe(doneB2.completedAt);
    } finally {
      unsubscribe();
    }
  });
});
