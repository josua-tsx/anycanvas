import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import {
  AUTO_STAGGER_GAP_PX,
  MAX_ARTBOARD_HTML_BYTES,
  VIEWPORT_WIDTHS,
} from '../../src/shared/types.js';

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  return JSON.parse(first!) as T;
}

describe('create_artboards batch (AC-2, AC-3)', () => {
  it('commits screens, flows, start/decided pointers, rowid order, and idempotent retries', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const server = createCanvasMcpServer({ store });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'batch-mcp', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);

    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'create', name: 'Batch Board' },
        }),
      );

      const created = parseJson<{
        artboards: Array<{ id: string; title: string; x: number; status: string }>;
        flows: Array<{ fromArtboardId: string; toArtboardId: string }>;
        board: { decidedArtboardId: string | null; prototypeStartArtboardId: string | null };
      }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              { ref: 'home', title: 'Home', html: '<main>Home</main>', idempotencyKey: 'home-v1' },
              { ref: 'cart', title: 'Cart', html: '<main>Cart</main>', idempotencyKey: 'cart-v1' },
              { ref: 'pay', title: 'Pay', html: '<main>Pay</main>' },
            ],
            flows: [
              { fromRef: 'home', toRef: 'cart', triggerSelector: '[data-flow="next"]' },
              { fromRef: 'cart', toRef: 'pay' },
            ],
            prototypeStartRef: 'home',
            decidedRef: 'home',
          },
        }),
      );

      expect(created.artboards.map((a) => a.title)).toEqual(['Home', 'Cart', 'Pay']);
      expect(created.artboards[0]?.status).toBe('decided');
      expect(created.artboards[1]?.x).toBe(
        created.artboards[0]!.x + VIEWPORT_WIDTHS.desktop + AUTO_STAGGER_GAP_PX,
      );
      expect(created.flows).toHaveLength(2);
      expect(created.board.prototypeStartArtboardId).toBe(created.artboards[0]?.id);
      expect(created.board.decidedArtboardId).toBe(created.artboards[0]?.id);

      const listed = parseJson<{ artboards: Array<{ id: string; title: string }> }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'get', boardId: board.id },
        }),
      );
      expect(listed.artboards.map((a) => a.title)).toEqual(['Home', 'Cart', 'Pay']);

      const retry = parseJson<{
        artboards: Array<{ id: string }>;
        flows: Array<{ id: string }>;
      }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              {
                ref: 'home',
                title: 'Home',
                html: '<main>Home 2</main>',
                idempotencyKey: 'home-v1',
              },
              {
                ref: 'cart',
                title: 'Cart',
                html: '<main>Cart 2</main>',
                idempotencyKey: 'cart-v1',
              },
            ],
            flows: [{ fromRef: 'home', toRef: 'cart', triggerSelector: '[data-flow="next"]' }],
          },
        }),
      );
      expect(retry.artboards.map((a) => a.id)).toEqual([
        created.artboards[0]?.id,
        created.artboards[1]?.id,
      ]);
      expect(await store.listArtboards(board.id)).toHaveLength(3);
      expect(await store.listFlows(board.id)).toHaveLength(2);
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });

  it('rejects invalid batches and rolls back atomically', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const server = createCanvasMcpServer({ store });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'batch-invalid', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);

    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'create', name: 'Invalid Batch' },
        }),
      );
      const before = (await store.listArtboards(board.id)).length;

      const empty = await client.callTool({
        name: 'create_artboards',
        arguments: { boardId: board.id, screens: [] },
      });
      expect(empty.isError).toBe(true);

      const tooMany = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: Array.from({ length: 13 }, (_, i) => ({
            title: `S${i}`,
            html: `<main>${i}</main>`,
          })),
        },
      });
      expect(tooMany.isError).toBe(true);

      const dupRef = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            { ref: 'a', title: 'A', html: '<main>A</main>' },
            { ref: 'a', title: 'B', html: '<main>B</main>' },
          ],
        },
      });
      expect(dupRef.isError).toBe(true);

      const dupKey = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            { title: 'A', html: '<main>A</main>', idempotencyKey: 'k1' },
            { title: 'B', html: '<main>B</main>', idempotencyKey: 'k1' },
          ],
        },
      });
      expect(dupKey.isError).toBe(true);

      const unknownStart = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ ref: 'home', title: 'Home', html: '<main>H</main>' }],
          prototypeStartRef: 'missing',
        },
      });
      expect(unknownStart.isError).toBe(true);

      const selfFlow = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ ref: 'home', title: 'Home', html: '<main>H</main>' }],
          flows: [{ fromRef: 'home', toRef: 'home' }],
        },
      });
      expect(selfFlow.isError).toBe(true);

      const screenshotMulti = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          includeScreenshot: true,
          screens: [
            { title: 'A', html: '<main>A</main>' },
            { title: 'B', html: '<main>B</main>' },
          ],
        },
      });
      expect(screenshotMulti.isError).toBe(true);

      const hugeHtml = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'Huge', html: 'x'.repeat(MAX_ARTBOARD_HTML_BYTES + 1) }],
        },
      });
      expect(hugeHtml.isError).toBe(true);

      const unknownDecided = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ ref: 'home', title: 'Home', html: '<main>H</main>' }],
          decidedRef: 'missing',
        },
      });
      expect(unknownDecided.isError).toBe(true);

      const unknownFlowRef = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ ref: 'home', title: 'Home', html: '<main>H</main>' }],
          flows: [{ fromRef: 'home', toRef: 'missing' }],
        },
      });
      expect(unknownFlowRef.isError).toBe(true);

      const ambiguousEndpoint = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            { ref: 'a', title: 'A', html: '<main>A</main>' },
            { ref: 'b', title: 'B', html: '<main>B</main>' },
          ],
          flows: [{ fromRef: 'a', fromArtboardId: 'also-set', toRef: 'b' }],
        },
      });
      expect(ambiguousEndpoint.isError).toBe(true);

      const unknownFlowArtboard = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ ref: 'a', title: 'A', html: '<main>A</main>' }],
          flows: [{ fromRef: 'a', toArtboardId: 'no-such-artboard' }],
        },
      });
      expect(unknownFlowArtboard.isError).toBe(true);

      const tooManyFlows = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            { ref: 'a', title: 'A', html: '<main>A</main>' },
            { ref: 'b', title: 'B', html: '<main>B</main>' },
          ],
          flows: Array.from({ length: 101 }, (_, i) => ({
            fromRef: 'a',
            toRef: 'b',
            triggerSelector: `#t${i}`,
          })),
        },
      });
      expect(tooManyFlows.isError).toBe(true);

      const missingClone = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'Clone', cloneFromArtboardId: 'no-such-artboard' }],
        },
      });
      expect(missingClone.isError).toBe(true);

      expect(await store.listArtboards(board.id)).toHaveLength(before);
      expect(await store.listFlows(board.id)).toHaveLength(0);
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });

  it('accepts screens, flows, and tweakControls sent as JSON strings (Gemini clients)', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const server = createCanvasMcpServer({ store });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'gemini-like', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);

    try {
      const board = await store.createBoard({ name: 'Stringly Board' });
      const tweak = {
        id: 'accent',
        label: 'Accent',
        kind: 'color',
        target: { type: 'css-var', name: '--accent' },
        value: '#c2381c',
        defaultValue: '#c2381c',
      };
      const created = parseJson<{ artboards: Array<{ id: string; title: string }> }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              JSON.stringify({ ref: 'a', title: 'A', html: '<main>A</main>' }),
              JSON.stringify({ ref: 'b', title: 'B', html: '<main>B</main>' }),
            ],
            flows: [JSON.stringify({ fromRef: 'a', toRef: 'b' })],
          },
        }),
      );
      expect(created.artboards.map((a) => a.title)).toEqual(['A', 'B']);
      expect(await store.listFlows(board.id)).toHaveLength(1);

      const patched = await client.callTool({
        name: 'update_artboard',
        arguments: { artboardId: created.artboards[0]!.id, tweakControls: [JSON.stringify(tweak)] },
      });
      expect(patched.isError).not.toBe(true);
      expect((await store.getArtboard(created.artboards[0]!.id))?.tweakControls[0]?.id).toBe(
        'accent',
      );

      const bad = await client.callTool({
        name: 'create_artboards',
        arguments: { boardId: board.id, screens: ['just text'] },
      });
      expect(parseJson<{ error: string }>(bad).error).toContain('(got string)');
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });
});
