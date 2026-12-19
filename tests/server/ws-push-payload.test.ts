import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import {
  clearCompiledCssCache,
  compileArtboardTailwindCss,
} from '../../src/server/tailwind-compiler.js';
import { buildArtboardPushMessage } from '../../src/server/ws-payload.js';
import type {
  Artboard,
  StoreChangeEvent,
  StoreWsBatchMessage,
  StoreWsMessage,
  WsServerMessage,
} from '../../src/shared/types.js';

function connectWs(
  port: number,
  boardId?: string,
): Promise<{ ws: WebSocket; messages: WsServerMessage[] }> {
  const query = boardId ? `?boardId=${encodeURIComponent(boardId)}` : '';
  const url = `ws://127.0.0.1:${port}/ws${query}`;
  const messages: WsServerMessage[] = [];

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        Origin: `http://127.0.0.1:${port}`,
      },
    });
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as WsServerMessage);
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitForCount(messages: WsServerMessage[], expectedCount: number): Promise<void> {
  const start = performance.now();
  while (messages.length < expectedCount) {
    if (performance.now() - start > 1000) {
      throw new Error(
        `Timed out waiting for ${expectedCount} WS messages (got ${messages.length})`,
      );
    }
    await new Promise((r) => setTimeout(r, 5));
  }
}

function makeArtboard(overrides: Partial<Artboard> = {}): Artboard {
  return {
    id: overrides.id ?? 'a1',
    boardId: overrides.boardId ?? 'b1',
    idempotencyKey: null,
    title: overrides.title ?? 'Screen 1',
    html: overrides.html ?? '<div class="p-4">Hello</div>',
    tokensCss: overrides.tokensCss ?? '',
    tweakControls: [],
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
    viewportPreset: 'desktop',
    status: 'draft',
    source: {},
    currentVersionId: overrides.currentVersionId ?? 'v1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeEvent(entityId: string, boardId = 'b1'): StoreChangeEvent {
  return {
    type: 'artboard:changed',
    boardId,
    entityId,
    timestamp: '2026-01-01T00:00:00.000Z',
  };
}

describe('buildArtboardPushMessage payload bounds & shape', () => {
  it('returns enriched store:event for single update and omits oversized html/css', () => {
    const a1 = makeArtboard({ id: 'a1', html: '<div class="p-4">Hi</div>' });
    const msg = buildArtboardPushMessage([makeEvent('a1')], new Map([['a1', a1]]), {
      getCachedCompiledCss: () => '.p-4{padding:1rem}',
    }) as StoreWsMessage;
    expect(msg.type).toBe('store:event');
    expect(msg.event.entityId).toBe('a1');
    expect(msg.artboard?.id).toBe('a1');
    expect(msg.compiledCss).toBe('.p-4{padding:1rem}');

    const oversized = makeArtboard({ id: 'big', html: 'x'.repeat(200) });
    const bigMsg = buildArtboardPushMessage([makeEvent('big')], new Map([['big', oversized]]), {
      maxArtboardBytes: 100,
      getCachedCompiledCss: () => '.p-4{padding:1rem}',
    }) as StoreWsMessage;
    expect(bigMsg.type).toBe('store:event');
    expect(bigMsg.artboard).toBeUndefined();
    expect(bigMsg.compiledCss).toBeUndefined();

    const oversizedCssMsg = buildArtboardPushMessage([makeEvent('a1')], new Map([['a1', a1]]), {
      maxCompiledCssBytes: 5,
      getCachedCompiledCss: () => '.p-4{padding:1rem}',
    }) as StoreWsMessage;
    expect(oversizedCssMsg.artboard?.id).toBe('a1');
    expect(oversizedCssMsg.compiledCss).toBeUndefined();
  });

  it('caps cumulative batch bytes cleanly so remaining items fall back to REST', () => {
    const a1 = makeArtboard({ id: 'a1', html: 'a'.repeat(60) });
    const a2 = makeArtboard({ id: 'a2', html: 'b'.repeat(60) });
    const a3 = makeArtboard({ id: 'a3', html: 'c'.repeat(60) });
    const msg = buildArtboardPushMessage(
      [makeEvent('a1'), makeEvent('a2'), makeEvent('a3')],
      new Map([
        ['a1', a1],
        ['a2', a2],
        ['a3', a3],
      ]),
      { maxBatchBytes: 130, getCachedCompiledCss: () => undefined },
    ) as StoreWsBatchMessage;

    expect(msg.type).toBe('artboards:batch');
    expect(msg.items).toHaveLength(3);
    expect(msg.items[0]?.artboard?.id).toBe('a1');
    expect(msg.items[1]?.artboard?.id).toBe('a2');
    expect(msg.items[2]?.artboard).toBeUndefined();
  });
});

describe('WS push payload enrichment, coalescing, and batch REST fallback', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    clearCompiledCssCache();
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-ws-push-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()?.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('pushes committed snapshot + cached compiledCss on single event and coalesces createArtboardsBatch into 1 artboards:batch', async () => {
    const handle = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'canvas.db'),
    });
    handles.push(handle);

    const boardA = await handle.store.createBoard({ name: 'Board A' });
    const boardB = await handle.store.createBoard({ name: 'Board B' });
    const clientA = await connectWs(handle.port, boardA.id);
    const clientB = await connectWs(handle.port, boardB.id);

    try {
      const sharedHtml = '<div class="p-4 bg-white text-slate-900">Cached TW</div>';
      const compiled = await compileArtboardTailwindCss(sharedHtml);
      expect(compiled.eligible).toBe(true);

      const single = await handle.store.createArtboard({
        boardId: boardA.id,
        title: 'Cached Screen',
        html: sharedHtml,
      });

      await waitForCount(clientA.messages, 1);
      const first = clientA.messages[0] as StoreWsMessage;
      expect(first.type).toBe('store:event');
      expect(first.event.type).toBe('artboard:changed');
      expect(first.artboard?.id).toBe(single.id);
      expect(first.artboard?.title).toBe('Cached Screen');
      if (compiled.eligible) {
        expect(first.compiledCss).toBe(compiled.css);
      }
      expect(clientB.messages).toHaveLength(0);

      // Batch create 4 screens -> single artboards:batch WS message!
      const batch = await handle.store.createArtboardsBatch({
        boardId: boardA.id,
        screens: [
          { title: 'S1', html: sharedHtml },
          { title: 'S2', html: '<div class="p-2">Uncached</div>' },
          { title: 'S3', html: '<div class="p-3">Uncached 3</div>' },
          { title: 'S4', html: '<div class="p-5">Uncached 4</div>' },
        ],
      });
      await waitForCount(clientA.messages, 2);
      // Give any accidental extra frames a brief chance to show up.
      await new Promise((r) => setTimeout(r, 30));

      const batchMsg = clientA.messages[1] as StoreWsBatchMessage;
      expect(batchMsg.type).toBe('artboards:batch');
      expect(batchMsg.boardId).toBe(boardA.id);
      expect(batchMsg.items).toHaveLength(4);
      expect(batchMsg.items.map((item) => item.artboard?.id)).toEqual(
        batch.artboards.map((a) => a.id),
      );
      if (compiled.eligible) {
        expect(batchMsg.items[0]?.compiledCss).toBe(compiled.css);
      }
      expect(batchMsg.items[1]?.compiledCss).toBeUndefined();
      expect(clientA.messages).toHaveLength(2);
      expect(clientB.messages).toHaveLength(0);

      // Batch REST fallback route ?ids=a,b filters cleanly to requested IDs.
      const subsetIds = [batch.artboards[0]!.id, batch.artboards[2]!.id];
      const res = await fetch(
        `http://127.0.0.1:${handle.port}/api/boards/${boardA.id}/artboards?ids=${subsetIds.join(',')}`,
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { artboards: Artboard[] };
      expect(data.artboards.map((a) => a.id).sort()).toEqual([...subsetIds].sort());

      // Delete in same tick after artboard:changed cancels pending snapshot; layout flushes first
      const deletedTarget = await handle.store.createArtboard({
        boardId: boardA.id,
        title: 'Transient',
        html: '<div>gone</div>',
      });
      await waitForCount(clientA.messages, 3);
      const beforeRaceCount = clientA.messages.length;

      // Trigger simultaneous update + delete inside the same turn
      await Promise.all([
        handle.store.updateArtboard(deletedTarget.id, { html: '<div>v2</div>' }),
        handle.store.deleteArtboard(deletedTarget.id),
      ]);
      await waitForCount(clientA.messages, beforeRaceCount + 1);
      await new Promise((r) => setTimeout(r, 30));
      const raceMsgs = clientA.messages.slice(beforeRaceCount) as StoreWsMessage[];
      expect(
        raceMsgs.some((m) => m.type === 'store:event' && m.event.type === 'artboard:deleted'),
      ).toBe(true);
      expect(
        raceMsgs.every((m) => m.type === 'store:event' && m.event.type !== 'artboard:changed'),
      ).toBe(true);

      // Update + layout emits artboard:changed BEFORE artboard:layout
      const layoutTarget = batch.artboards[1]!;
      const beforeLayoutCount = clientA.messages.length;
      const updatePromise = handle.store.updateArtboard(layoutTarget.id, {
        title: 'Moved After Update',
      });
      const layoutPromise = handle.store.updateArtboardLayout(layoutTarget.id, { x: 900, y: 120 });
      await Promise.all([updatePromise, layoutPromise]);
      await waitForCount(clientA.messages, beforeLayoutCount + 2);
      const layoutSeq = clientA.messages.slice(beforeLayoutCount) as StoreWsMessage[];
      expect(layoutSeq[0]?.event.type).toBe('artboard:changed');
      expect(layoutSeq[1]?.event.type).toBe('artboard:layout');
    } finally {
      clientA.ws.close();
      clientB.ws.close();
    }
  });
});
