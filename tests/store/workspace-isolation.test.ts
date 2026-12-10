import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { type StoreChangeEvent, StoreError } from '../../src/shared/types.js';

let tempDir = '';
let store: SqliteCanvasStore;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-ws-iso-'));
  store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
});

afterEach(() => {
  store.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function expectNotFound(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
    expect.fail('Expected StoreError(NOT_FOUND)');
  } catch (err) {
    expect(err).toBeInstanceOf(StoreError);
    expect((err as StoreError).code).toBe('NOT_FOUND');
  }
}

describe('SqliteCanvasStore workspace isolation & event workspaceId', () => {
  it('asserts workspace ownership across all 9 entity kinds and emits workspaceId including board:deleted', async () => {
    const events: StoreChangeEvent[] = [];
    const unsub = store.subscribe((ev) => events.push(ev));

    const boardA = await store.createBoard({ name: 'Board A', workspaceId: 'ws-a' });
    const artA = await store.createArtboard({
      boardId: boardA.id,
      title: 'Art A',
      html: '<main>A</main>',
    });
    const artA2 = await store.createArtboard({
      boardId: boardA.id,
      title: 'Art A2',
      html: '<main>A2</main>',
    });
    const commentA = await store.createComment({
      artboardId: artA.id,
      selector: 'main',
      elementSnippet: 'A',
      xPct: 10,
      yPct: 10,
      body: 'Fix',
    });
    const briefA = await store.createBoardBrief({
      boardId: boardA.id,
      intent: 'polish',
      prompt: 'Polish it',
    });
    const refA = await store.createBoardReference({
      boardId: boardA.id,
      filename: 'ref.png',
      role: 'inspiration',
      kind: 'image',
      mimeType: 'image/png',
      bytes: 12,
      assetKey: 'ref.png',
      extractedText: null,
      previewAssetKeys: [],
      status: 'ready',
      statusNote: null,
    });
    const fontA = await store.createBoardFont({
      boardId: boardA.id,
      family: 'Inter',
      format: 'woff2',
      weight: '400',
      style: 'normal',
      assetKey: 'font.woff2',
      bytes: 12,
    });
    const flowA = await store.createFlow({
      boardId: boardA.id,
      fromArtboardId: artA.id,
      toArtboardId: artA2.id,
      label: 'Next',
    });
    const noteA = await store.createBoardNote({
      boardId: boardA.id,
      title: 'Note',
      body: 'Body',
      x: 0,
      y: 0,
    });
    const sectionA = await store.createBoardSection({
      boardId: boardA.id,
      title: 'Section',
      x: 0,
      y: 0,
    });

    expect(await store.getBoardWorkspaceId(boardA.id)).toBe('ws-a');
    expect(await store.getBoardWorkspaceId('missing')).toBeNull();

    // Owning workspace succeeds for all 9 kinds
    await store.assertEntityInWorkspace('board', boardA.id, 'ws-a');
    await store.assertEntityInWorkspace('artboard', artA.id, 'ws-a');
    await store.assertEntityInWorkspace('comment', commentA.id, 'ws-a');
    await store.assertEntityInWorkspace('brief', briefA.id, 'ws-a');
    await store.assertEntityInWorkspace('reference', refA.id, 'ws-a');
    await store.assertEntityInWorkspace('font', fontA.id, 'ws-a');
    await store.assertEntityInWorkspace('flow', flowA.id, 'ws-a');
    await store.assertEntityInWorkspace('note', noteA.id, 'ws-a');
    await store.assertEntityInWorkspace('section', sectionA.id, 'ws-a');

    // Cross-workspace throws NOT_FOUND for all 9 kinds
    await expectNotFound(store.assertEntityInWorkspace('board', boardA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('artboard', artA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('comment', commentA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('brief', briefA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('reference', refA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('font', fontA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('flow', flowA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('note', noteA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('section', sectionA.id, 'ws-b'));
    await expectNotFound(store.assertEntityInWorkspace('board', 'missing-id', 'ws-a'));

    // Secondary-ID cross-workspace mutations reject with NOT_FOUND directly inside SqliteCanvasStore
    const boardB = await store.createBoard({ name: 'Board B', workspaceId: 'ws-b' });
    const artB1 = await store.createArtboard({
      boardId: boardB.id,
      title: 'B1',
      html: '<p>B1</p>',
    });
    const artB2 = await store.createArtboard({
      boardId: boardB.id,
      title: 'B2',
      html: '<p>B2</p>',
    });
    const flowB = await store.createFlow({
      boardId: boardB.id,
      fromArtboardId: artB1.id,
      toArtboardId: artB2.id,
    });
    await expectNotFound(store.updateBoard(boardB.id, { decidedArtboardId: artA.id }));
    await expectNotFound(store.updateBoard(boardB.id, { prototypeStartArtboardId: artA.id }));
    await expectNotFound(
      store.createArtboard({
        boardId: boardB.id,
        title: 'CrossSec',
        html: '<p>x</p>',
        sectionId: sectionA.id,
      }),
    );
    await expectNotFound(
      store.createFlow({ boardId: boardB.id, fromArtboardId: artB1.id, toArtboardId: artA.id }),
    );
    await expectNotFound(
      store.createFlow({ boardId: boardB.id, fromArtboardId: artA.id, toArtboardId: artB1.id }),
    );
    await expectNotFound(store.updateFlow(flowB.id, { toArtboardId: artA.id }));
    await expectNotFound(
      store.createBoardBrief({
        boardId: boardB.id,
        intent: 'polish',
        prompt: 'Cross brief',
        targetArtboardIds: [artA.id],
      }),
    );

    // Every emitted event carries workspaceId, including board:deleted
    expect(events.length).toBeGreaterThan(0);
    for (const ev of events) {
      expect(ev.workspaceId).toBe(ev.boardId === boardB.id ? 'ws-b' : 'ws-a');
    }

    events.length = 0;
    await store.deleteBoard(boardA.id);
    unsub();

    const deletedEvent = events.find((e) => e.type === 'board:deleted');
    expect(deletedEvent).toBeDefined();
    expect(deletedEvent?.workspaceId).toBe('ws-a');
  });

  it('enforces atomic maxBoards and maxArtboards quotas while allowing idempotent artboard retries at cap', async () => {
    const b1 = await store.createBoard({ name: 'B1', workspaceId: 'ws-q', maxBoards: 2 });
    await store.createBoard({ name: 'B2', workspaceId: 'ws-q', maxBoards: 2 });

    try {
      await store.createBoard({ name: 'B3', workspaceId: 'ws-q', maxBoards: 2 });
      expect.fail('Expected QUOTA_EXCEEDED for 3rd board');
    } catch (err) {
      expect(err).toBeInstanceOf(StoreError);
      expect((err as StoreError).code).toBe('QUOTA_EXCEEDED');
    }
    expect(await store.listBoards('ws-q')).toHaveLength(2);

    const a1 = await store.createArtboard({
      boardId: b1.id,
      title: 'A1',
      html: '<p>1</p>',
      idempotencyKey: 'idem-1',
      maxArtboards: 2,
    });
    await store.createArtboard({
      boardId: b1.id,
      title: 'A2',
      html: '<p>2</p>',
      maxArtboards: 2,
    });

    try {
      await store.createArtboard({
        boardId: b1.id,
        title: 'A3',
        html: '<p>3</p>',
        maxArtboards: 2,
      });
      expect.fail('Expected QUOTA_EXCEEDED for 3rd artboard');
    } catch (err) {
      expect(err).toBeInstanceOf(StoreError);
      expect((err as StoreError).code).toBe('QUOTA_EXCEEDED');
    }

    // Idempotent retry at cap still succeeds
    const retried = await store.createArtboard({
      boardId: b1.id,
      title: 'A1',
      html: '<p>1</p>',
      idempotencyKey: 'idem-1',
      maxArtboards: 2,
    });
    expect(retried.id).toBe(a1.id);
    expect(await store.listArtboards(b1.id)).toHaveLength(2);
  });
});
