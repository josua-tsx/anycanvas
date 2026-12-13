import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { MAX_BRIEF_TEXT_BYTES, type StoreChangeEvent, StoreError } from '../../src/shared/types.js';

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

describe('SqliteCanvasStore feedback, briefs, and migrations', () => {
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

  it('reopens resolved comments preserving pin metadata, idempotently, and updates brief prompts (AC-6, AC-8)', async () => {
    const board = await store.createBoard({ name: 'Reopen & Prompt Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Home',
      html: '<main>Home</main>',
    });

    const comment = await store.createComment({
      artboardId: artboard.id,
      selector: 'main > h1',
      elementSnippet: '<h1>Home</h1>',
      xPct: 42.5,
      yPct: 18.25,
      wPct: 12.5,
      hPct: 6.25,
      tag: 'copy',
      body: 'Tighten spacing',
      authorUserId: 'user-1',
      authorName: 'Ada',
      authorType: 'member',
    });
    const resolved = await store.resolveComment(comment.id);
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolvedAt).not.toBeNull();

    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((ev) => events.push(ev));
    try {
      const reopened = await store.reopenComment(comment.id);
      expect(reopened.status).toBe('open');
      expect(reopened.resolvedAt).toBeNull();
      expect(reopened).toMatchObject({
        id: comment.id,
        selector: 'main > h1',
        elementSnippet: '<h1>Home</h1>',
        xPct: 42.5,
        yPct: 18.25,
        wPct: 12.5,
        hPct: 6.25,
        tag: 'copy',
        body: 'Tighten spacing',
        authorUserId: 'user-1',
        authorName: 'Ada',
        authorType: 'member',
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: 'comment:changed',
        boardId: board.id,
        entityId: comment.id,
      });

      // Idempotent reopen on already-open comment emits no duplicate event
      const reopenedAgain = await store.reopenComment(comment.id);
      expect(reopenedAgain.status).toBe('open');
      expect(events).toHaveLength(1);

      await expectStoreError(store.reopenComment('missing-comment'), 'NOT_FOUND');

      // updateBoardBrief prompt editing & validation
      const brief = await store.createBoardBrief({
        boardId: board.id,
        intent: 'polish',
        prompt: 'Initial prompt',
      });
      const editedPrompt = await store.updateBoardBrief(brief.id, { prompt: '  Updated prompt  ' });
      expect(editedPrompt.prompt).toBe('Updated prompt');
      expect(editedPrompt.status).toBe('pending');
      expect(editedPrompt.completedAt).toBeNull();
      expect(events.filter((e) => e.type === 'brief:changed')).toHaveLength(2);

      // No-op prompt update emits no duplicate event
      const unchanged = await store.updateBoardBrief(brief.id, { prompt: 'Updated prompt' });
      expect(unchanged.prompt).toBe('Updated prompt');
      expect(events.filter((e) => e.type === 'brief:changed')).toHaveLength(2);

      // Combined status + prompt update emits single event
      const both = await store.updateBoardBrief(brief.id, {
        status: 'done',
        prompt: 'Final prompt',
      });
      expect(both.status).toBe('done');
      expect(both.prompt).toBe('Final prompt');
      expect(both.completedAt).not.toBeNull();
      expect(events.filter((e) => e.type === 'brief:changed')).toHaveLength(3);

      await expectStoreError(store.updateBoardBrief(brief.id, {}), 'VALIDATION_ERROR');
      await expectStoreError(
        store.updateBoardBrief(brief.id, { prompt: '   ' }),
        'VALIDATION_ERROR',
      );
      await expectStoreError(
        store.updateBoardBrief(brief.id, { prompt: 'x'.repeat(16 * 1024 + 1) }),
        'PAYLOAD_TOO_LARGE',
      );
    } finally {
      unsub();
    }
  });
});
