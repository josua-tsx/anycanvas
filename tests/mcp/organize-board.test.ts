import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { startCanvasServer } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { isArtboardInSection } from '../../src/shared/section-geometry.js';
import type { StoreChangeEvent, WsServerMessage } from '../../src/shared/types.js';

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  if (!first) {
    throw new Error(`Expected text content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(first) as T;
}

async function connectInMemory(
  store: SqliteCanvasStore,
  extra?: Partial<Parameters<typeof createCanvasMcpServer>[0]>,
) {
  const server = createCanvasMcpServer({ store, ...extra });
  const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'organize-mcp-test', version: '1.0.0' });
  await Promise.all([server.connect(sTrans), client.connect(cTrans)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe('MCP organize_board & page scoping (AC-5, AC-6, AC-10)', () => {
  it('supports page CRUD/reorder, page-scoped boards(get), create_artboards(pageId/sectionId), and update_artboard(pageId)', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const { client, close } = await connectInMemory(store, { workspaceId: 'ws-a' });

    try {
      const boardA = await store.createBoard({ name: 'Board A', workspaceId: 'ws-a' });
      const boardB = await store.createBoard({ name: 'Board B', workspaceId: 'ws-a' });
      const boardOtherWs = await store.createBoard({ name: 'Other WS', workspaceId: 'ws-b' });
      const [pageA1] = await store.listBoardPages(boardA.id);
      const [pageB1] = await store.listBoardPages(boardB.id);
      const [pageOtherWs] = await store.listBoardPages(boardOtherWs.id);

      // 1. organize_board create_page / update_page / reorder_pages
      const createdPageRes = parseJson<{ page: { id: string; name: string; position: number } }>(
        await client.callTool({
          name: 'organize_board',
          arguments: { action: 'create_page', boardId: boardA.id, name: 'Flows' },
        }),
      );
      expect(createdPageRes.page.name).toBe('Flows');
      expect(createdPageRes.page.position).toBe(1);
      const pageA2Id = createdPageRes.page.id;

      const updatedPageRes = parseJson<{ page: { id: string; name: string } }>(
        await client.callTool({
          name: 'organize_board',
          arguments: {
            action: 'update_page',
            boardId: boardA.id,
            pageId: pageA2Id,
            name: 'Checkout Flows',
          },
        }),
      );
      expect(updatedPageRes.page.name).toBe('Checkout Flows');

      const reorderedRes = parseJson<{ pages: Array<{ id: string; position: number }> }>(
        await client.callTool({
          name: 'organize_board',
          arguments: {
            action: 'reorder_pages',
            boardId: boardA.id,
            pageIds: [pageA2Id, pageA1!.id],
          },
        }),
      );
      expect(reorderedRes.pages.map((p) => p.id)).toEqual([pageA2Id, pageA1!.id]);

      // Cross-board & cross-workspace page rejects on organize_board
      const crossBoardUpdate = await client.callTool({
        name: 'organize_board',
        arguments: { action: 'update_page', boardId: boardA.id, pageId: pageB1!.id, name: 'Nope' },
      });
      expect(crossBoardUpdate.isError).toBe(true);
      expect(parseJson<{ code: string }>(crossBoardUpdate).code).toBe('VALIDATION_ERROR');

      const crossWsUpdate = await client.callTool({
        name: 'organize_board',
        arguments: {
          action: 'update_page',
          boardId: boardA.id,
          pageId: pageOtherWs!.id,
          name: 'Nope',
        },
      });
      expect(crossWsUpdate.isError).toBe(true);
      expect(parseJson<{ code: string }>(crossWsUpdate).code).toBe('NOT_FOUND');

      // 2. create_artboards with batch-level pageId & sectionId
      const secOnPage1 = await store.createBoardSection({
        boardId: boardA.id,
        pageId: pageA1!.id,
        title: 'Landing',
        x: 0,
        y: 0,
        width: 400,
        height: 300,
      });

      const createdOnPage2 = parseJson<{
        artboards: Array<{ id: string; pageId: string; title: string }>;
      }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: boardA.id,
            pageId: pageA2Id,
            screens: [
              { title: 'Cart', html: '<main><h1>Cart</h1></main>' },
              { title: 'Pay', html: '<main><h1>Pay</h1></main>' },
            ],
          },
        }),
      );
      expect(createdOnPage2.artboards.every((a) => a.pageId === pageA2Id)).toBe(true);

      const createdInSection = parseJson<{
        artboards: Array<{ id: string; pageId: string; x: number; y: number }>;
      }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: boardA.id,
            sectionId: secOnPage1.id,
            screens: [{ title: 'Hero', html: '<main><h1>Hero</h1></main>' }],
          },
        }),
      );
      expect(createdInSection.artboards[0]?.pageId).toBe(pageA1!.id);
      const expandedSec = await store.getBoardSection(secOnPage1.id);
      const heroArtboard = await store.getArtboard(createdInSection.artboards[0]!.id);
      expect(isArtboardInSection(heroArtboard!, expandedSec!)).toBe(true);

      // Conflicting (pageId, sectionId) rejects without mutating state
      const countBeforeConflict = (await store.listArtboards(boardA.id)).length;
      const conflictRes = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: boardA.id,
          pageId: pageA2Id,
          sectionId: secOnPage1.id,
          screens: [{ title: 'Conflict', html: '<main><h1>Conflict</h1></main>' }],
        },
      });
      expect(conflictRes.isError).toBe(true);
      expect(parseJson<{ code: string }>(conflictRes).code).toBe('VALIDATION_ERROR');
      expect(await store.listArtboards(boardA.id)).toHaveLength(countBeforeConflict);

      // Unknown / cross-board / cross-workspace pageId on create_artboards rejects without mutating
      for (const [badPageId, expectedCode] of [
        ['missing-page', 'NOT_FOUND'],
        [pageOtherWs!.id, 'NOT_FOUND'],
        [pageB1!.id, 'VALIDATION_ERROR'],
      ] as const) {
        const res = await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: boardA.id,
            pageId: badPageId,
            screens: [{ title: 'Bad', html: '<main><h1>Bad</h1></main>' }],
          },
        });
        expect(res.isError).toBe(true);
        expect(parseJson<{ code: string }>(res).code).toBe(expectedCode);
      }
      expect(await store.listArtboards(boardA.id)).toHaveLength(countBeforeConflict);

      // 3. boards(get) returns pages summary and filters by optional pageId
      const boardGetAll = parseJson<{
        pages: Array<{ id: string; name: string; position: number }>;
        artboards: Array<{ id: string; pageId: string }>;
      }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'get', boardId: boardA.id },
        }),
      );
      expect(boardGetAll.pages.map((p) => p.id)).toEqual([pageA2Id, pageA1!.id]);
      expect(boardGetAll.artboards).toHaveLength(3);

      const boardGetPage2 = parseJson<{
        pages: Array<{ id: string }>;
        artboards: Array<{ id: string; pageId: string }>;
      }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'get', boardId: boardA.id, pageId: pageA2Id },
        }),
      );
      expect(boardGetPage2.pages).toHaveLength(2);
      expect(boardGetPage2.artboards).toHaveLength(2);
      expect(boardGetPage2.artboards.every((a) => a.pageId === pageA2Id)).toBe(true);

      const badGetCrossBoard = await client.callTool({
        name: 'boards',
        arguments: { action: 'get', boardId: boardA.id, pageId: pageB1!.id },
      });
      expect(badGetCrossBoard.isError).toBe(true);
      expect(parseJson<{ code: string }>(badGetCrossBoard).code).toBe('VALIDATION_ERROR');

      const badGetCrossWs = await client.callTool({
        name: 'boards',
        arguments: { action: 'get', boardId: boardA.id, pageId: pageOtherWs!.id },
      });
      expect(badGetCrossWs.isError).toBe(true);
      expect(parseJson<{ code: string }>(badGetCrossWs).code).toBe('NOT_FOUND');

      // 4. update_artboard accepts pageId and rejects bad pageIds without mutation
      const moved = parseJson<{ artboardSummary: { id: string; pageId: string } }>(
        await client.callTool({
          name: 'update_artboard',
          arguments: { artboardId: heroArtboard!.id, pageId: pageA2Id },
        }),
      );
      expect(moved.artboardSummary.pageId).toBe(pageA2Id);

      const badMoveCrossBoard = await client.callTool({
        name: 'update_artboard',
        arguments: { artboardId: heroArtboard!.id, pageId: pageB1!.id },
      });
      expect(badMoveCrossBoard.isError).toBe(true);
      expect(parseJson<{ code: string }>(badMoveCrossBoard).code).toBe('VALIDATION_ERROR');
      expect((await store.getArtboard(heroArtboard!.id))?.pageId).toBe(pageA2Id);

      const badMoveCrossWs = await client.callTool({
        name: 'update_artboard',
        arguments: { artboardId: heroArtboard!.id, pageId: pageOtherWs!.id },
      });
      expect(badMoveCrossWs.isError).toBe(true);
      expect(parseJson<{ code: string }>(badMoveCrossWs).code).toBe('NOT_FOUND');
      expect((await store.getArtboard(heroArtboard!.id))?.pageId).toBe(pageA2Id);

      // 5. delete_page works when >1 page remains, rejects deleting last remaining page
      const delPage2 = await client.callTool({
        name: 'organize_board',
        arguments: { action: 'delete_page', boardId: boardA.id, pageId: pageA2Id },
      });
      expect(delPage2.isError).not.toBe(true);
      expect(await store.listBoardPages(boardA.id)).toHaveLength(1);

      const delLastPage = await client.callTool({
        name: 'organize_board',
        arguments: { action: 'delete_page', boardId: boardA.id, pageId: pageA1!.id },
      });
      expect(delLastPage.isError).toBe(true);
      expect(parseJson<{ code: string }>(delLastPage).code).toBe('VALIDATION_ERROR');
      expect(await store.listBoardPages(boardA.id)).toHaveLength(1);
    } finally {
      await close();
      store.close();
    }
  });

  it('organizes screens transactionally with omitted-pageId resolution, unlisted clearance, idempotent upserts, and atomic rollback (AC-6)', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const { client, close } = await connectInMemory(store, { workspaceId: 'ws-a' });

    try {
      const board = await store.createBoard({ name: 'Org Board', workspaceId: 'ws-a' });
      const otherBoard = await store.createBoard({ name: 'Other Board', workspaceId: 'ws-a' });
      const foreignBoard = await store.createBoard({ name: 'Foreign', workspaceId: 'ws-b' });

      const [page1] = await store.listBoardPages(board.id);
      const page2 = await store.createBoardPage({ boardId: board.id, name: 'App' });

      const unlistedOnPage2 = await store.createArtboard({
        boardId: board.id,
        pageId: page2.id,
        title: 'Pinned Reference',
        html: '<main>Ref</main>',
        x: 0,
        y: 100,
        width: 1280,
        height: 800,
      });
      const a1 = await store.createArtboard({
        boardId: board.id,
        pageId: page2.id,
        title: 'Sign In',
        html: '<main>Sign In</main>',
        width: 390,
        height: 844,
      });
      const a2 = await store.createArtboard({
        boardId: board.id,
        pageId: page1!.id,
        title: 'Sign Up',
        html: '<main>Sign Up</main>',
        width: 390,
        height: 844,
      });
      const a3 = await store.createArtboard({
        boardId: board.id,
        pageId: page1!.id,
        title: 'Home',
        html: '<main>Home</main>',
        width: 1280,
        height: 900,
      });
      const otherBoardArt = await store.createArtboard({
        boardId: otherBoard.id,
        title: 'Other',
        html: '<main>Other</main>',
      });
      const foreignArt = await store.createArtboard({
        boardId: foreignBoard.id,
        title: 'Foreign',
        html: '<main>Foreign</main>',
      });

      // Capture events strictly post-commit
      const events: StoreChangeEvent[] = [];
      const unsub = store.subscribe((ev) => {
        events.push(ev);
      });

      // Omitted pageId resolves to first listed artboard's current page (page2)
      const org1 = parseJson<{
        page: { id: string };
        sections: Array<{
          id: string;
          title: string;
          color: string;
          x: number;
          y: number;
          width: number;
          height: number;
          pageId: string;
        }>;
        artboards: Array<{ id: string; pageId: string; x: number; y: number }>;
      }>(
        await client.callTool({
          name: 'organize_board',
          arguments: {
            action: 'organize',
            boardId: board.id,
            sections: [
              { title: 'Authentication', color: 'mint', artboardIds: [a1.id, a2.id] },
              { title: 'Core App', color: 'violet', artboardIds: [a3.id] },
            ],
          },
        }),
      );
      unsub();

      expect(org1.page.id).toBe(page2.id);
      expect(org1.sections).toHaveLength(2);
      // Starts 80px below unlistedOnPage2 (y=100, height=800 -> bottom=900 -> startY=980)
      expect(org1.sections[0]!.y).toBe(980);
      expect(org1.sections[0]!.color).toBe('mint');
      expect(org1.sections[1]!.y).toBe(org1.sections[0]!.y + org1.sections[0]!.height + 80);
      expect(org1.sections[1]!.color).toBe('violet');
      expect(org1.artboards.every((a) => a.pageId === page2.id)).toBe(true);
      // Unlisted artboard stayed untouched
      const unlistedAfter = await store.getArtboard(unlistedOnPage2.id);
      expect(unlistedAfter?.x).toBe(0);
      expect(unlistedAfter?.y).toBe(100);
      expect(unlistedAfter?.pageId).toBe(page2.id);
      // Post-commit events emitted
      expect(events.some((e) => e.type === 'artboard:changed' && e.entityId === a2.id)).toBe(true);
      expect(events.some((e) => e.type === 'section:created')).toBe(true);

      // Repeat call with normalized title casing is idempotent (same section IDs & bounds)
      const org2 = parseJson<{
        sections: Array<{ id: string; x: number; y: number; width: number; height: number }>;
        artboards: Array<{ id: string; x: number; y: number }>;
      }>(
        await client.callTool({
          name: 'organize_board',
          arguments: {
            action: 'organize',
            boardId: board.id,
            pageId: page2.id,
            sections: [
              { title: '  authentication  ', artboardIds: [a1.id, a2.id] },
              { title: 'core app', artboardIds: [a3.id] },
            ],
          },
        }),
      );
      expect(org2.sections.map((s) => s.id)).toEqual(org1.sections.map((s) => s.id));
      expect(org2.sections.map((s) => [s.x, s.y, s.width, s.height])).toEqual(
        org1.sections.map((s) => [s.x, s.y, s.width, s.height]),
      );
      expect(await store.listBoardSections(board.id)).toHaveLength(2);

      // Snapshot state before atomic rollback checks
      const artboardsBefore = await store.listArtboards(board.id);
      const sectionsBefore = await store.listBoardSections(board.id);

      const invalidCases: Array<{
        label: string;
        args: Record<string, unknown>;
        code: 'VALIDATION_ERROR' | 'NOT_FOUND';
      }> = [
        {
          label: 'empty sections',
          args: { action: 'organize', boardId: board.id, sections: [] },
          code: 'VALIDATION_ERROR',
        },
        {
          label: 'empty sections[].artboardIds',
          args: {
            action: 'organize',
            boardId: board.id,
            sections: [{ title: 'Empty', artboardIds: [] }],
          },
          code: 'VALIDATION_ERROR',
        },
        {
          label: 'duplicate normalized title',
          args: {
            action: 'organize',
            boardId: board.id,
            sections: [
              { title: 'Auth', artboardIds: [a1.id] },
              { title: '  auth  ', artboardIds: [a2.id] },
            ],
          },
          code: 'VALIDATION_ERROR',
        },
        {
          label: 'duplicate artboardIds across sections',
          args: {
            action: 'organize',
            boardId: board.id,
            sections: [
              { title: 'One', artboardIds: [a1.id] },
              { title: 'Two', artboardIds: [a1.id, a2.id] },
            ],
          },
          code: 'VALIDATION_ERROR',
        },
        {
          label: 'unknown artboardId',
          args: {
            action: 'organize',
            boardId: board.id,
            sections: [{ title: 'Bad', artboardIds: [a1.id, 'no-such-artboard'] }],
          },
          code: 'NOT_FOUND',
        },
        {
          label: 'cross-workspace artboardId',
          args: {
            action: 'organize',
            boardId: board.id,
            sections: [{ title: 'Bad', artboardIds: [a1.id, foreignArt.id] }],
          },
          code: 'NOT_FOUND',
        },
        {
          label: 'cross-board artboardId',
          args: {
            action: 'organize',
            boardId: board.id,
            sections: [{ title: 'Bad', artboardIds: [a1.id, otherBoardArt.id] }],
          },
          code: 'VALIDATION_ERROR',
        },
      ];

      for (const tc of invalidCases) {
        const res = await client.callTool({ name: 'organize_board', arguments: tc.args });
        expect(res.isError, tc.label).toBe(true);
        expect(parseJson<{ code: string }>(res).code, tc.label).toBe(tc.code);
      }

      // Zero partial writes after all rejected calls
      expect(await store.listArtboards(board.id)).toEqual(artboardsBefore);
      expect(await store.listBoardSections(board.id)).toEqual(sectionsBefore);
    } finally {
      await close();
      store.close();
    }
  });

  it('enforces assertMcpWriteRole (viewer -> FORBIDDEN) on all mutating MCP actions while keeping read actions allowed (AC-10)', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const { client, close } = await connectInMemory(store, {
      workspaceId: 'ws-team',
      workspaceRole: 'viewer',
    });

    try {
      const board = await store.createBoard({ name: 'Team Board', workspaceId: 'ws-team' });
      const [page1] = await store.listBoardPages(board.id);
      const page2 = await store.createBoardPage({ boardId: board.id, name: 'Second' });
      const a1 = await store.createArtboard({
        boardId: board.id,
        title: 'Screen 1',
        html: '<main><h1>One</h1></main>',
      });
      const a2 = await store.createArtboard({
        boardId: board.id,
        title: 'Screen 2',
        html: '<main><h1>Two</h1></main>',
      });
      const comment = await store.createComment({
        artboardId: a1.id,
        selector: 'h1',
        elementSnippet: 'One',
        xPct: 10,
        yPct: 10,
        body: 'Note',
      });
      const flow = await store.createFlow({
        boardId: board.id,
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
      });

      // Read actions succeed for viewer
      for (const readCall of [
        { name: 'boards', arguments: { action: 'list' } },
        { name: 'boards', arguments: { action: 'get', boardId: board.id } },
        { name: 'design_system', arguments: { action: 'get', boardId: board.id } },
        { name: 'get_artboard', arguments: { artboardId: a1.id } },
        { name: 'board_feedback', arguments: { action: 'get', boardId: board.id } },
        { name: 'board_references', arguments: { action: 'list', boardId: board.id } },
        { name: 'manage_flows', arguments: { action: 'list', boardId: board.id } },
      ]) {
        const res = await client.callTool(readCall);
        expect(res.isError, `${readCall.name} read should succeed`).not.toBe(true);
      }

      // All mutating actions reject with FORBIDDEN
      const writeCalls = [
        {
          name: 'organize_board',
          arguments: { action: 'create_page', boardId: board.id, name: 'New' },
        },
        {
          name: 'organize_board',
          arguments: { action: 'update_page', boardId: board.id, pageId: page1!.id, name: 'Edit' },
        },
        {
          name: 'organize_board',
          arguments: { action: 'delete_page', boardId: board.id, pageId: page2.id },
        },
        {
          name: 'organize_board',
          arguments: {
            action: 'reorder_pages',
            boardId: board.id,
            pageIds: [page2.id, page1!.id],
          },
        },
        {
          name: 'organize_board',
          arguments: {
            action: 'organize',
            boardId: board.id,
            sections: [{ title: 'Group', artboardIds: [a1.id] }],
          },
        },
        { name: 'boards', arguments: { action: 'create', name: 'Nope' } },
        { name: 'boards', arguments: { action: 'update', boardId: board.id, name: 'Nope' } },
        {
          name: 'design_system',
          arguments: { action: 'update', boardId: board.id, designMd: '# Nope' },
        },
        {
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [{ title: 'Nope', html: '<main>Nope</main>' }],
          },
        },
        { name: 'update_artboard', arguments: { artboardId: a1.id, title: 'Nope' } },
        { name: 'delete_artboard', arguments: { artboardId: a1.id } },
        {
          name: 'board_feedback',
          arguments: { action: 'resolve', boardId: board.id, commentIds: [comment.id] },
        },
        {
          name: 'board_references',
          arguments: { action: 'add', boardId: board.id, filename: 'ref.png' },
        },
        {
          name: 'manage_flows',
          arguments: {
            action: 'create',
            boardId: board.id,
            fromArtboardId: a2.id,
            toArtboardId: a1.id,
          },
        },
        {
          name: 'manage_flows',
          arguments: { action: 'update', flowId: flow.id, label: 'Nope' },
        },
        { name: 'manage_flows', arguments: { action: 'delete', flowId: flow.id } },
      ];

      for (const writeCall of writeCalls) {
        const res = await client.callTool(writeCall);
        expect(res.isError, `${writeCall.name} should reject viewer`).toBe(true);
        expect(parseJson<{ code: string }>(res).code, writeCall.name).toBe('FORBIDDEN');
      }

      // Verify zero mutations occurred
      expect(await store.listBoardPages(board.id)).toHaveLength(2);
      expect(await store.listArtboards(board.id)).toHaveLength(2);
      expect(await store.listBoardSections(board.id)).toHaveLength(0);
    } finally {
      await close();
      store.close();
    }
  });

  it('broadcasts post-commit WS updates when organize_board runs over HTTP MCP (AC-6)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'oc-organize-ws-'));
    const handle = await startCanvasServer({ port: 0, dbPath: join(tempDir, 'canvas.db') });
    const mcpClient = new Client({ name: 'organize-ws-mcp', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${handle.url}/mcp`), {
      requestInit: { headers: { Connection: 'close' } },
    });
    await mcpClient.connect(transport);

    const board = await handle.store.createBoard({ name: 'WS Org Board' });
    const a1 = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Step 1',
      html: '<main>1</main>',
    });
    const a2 = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Step 2',
      html: '<main>2</main>',
    });

    const received: WsServerMessage[] = [];
    const ws = new WebSocket(`${handle.url.replace(/^http/, 'ws')}/ws?boardId=${board.id}`, {
      headers: { Origin: handle.url },
    });

    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      ws.on('message', (raw) => {
        received.push(JSON.parse(raw.toString('utf8')) as WsServerMessage);
      });

      const res = await mcpClient.callTool({
        name: 'organize_board',
        arguments: {
          action: 'organize',
          boardId: board.id,
          sections: [{ title: 'Wizard', color: 'sky', artboardIds: [a1.id, a2.id] }],
        },
      });
      expect(res.isError).not.toBe(true);

      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 3000;
        const tick = () => {
          const hasSection = received.some(
            (m) => m.type === 'store:event' && m.event.type === 'section:created',
          );
          const hasArtboards = received.some(
            (m) =>
              m.type === 'artboards:batch' ||
              (m.type === 'store:event' && m.event.type === 'artboard:changed'),
          );
          if (hasSection && hasArtboards) {
            resolve();
            return;
          }
          if (Date.now() > deadline) {
            reject(new Error(`Timed out waiting for WS events; got: ${JSON.stringify(received)}`));
            return;
          }
          setTimeout(tick, 25);
        };
        tick();
      });
    } finally {
      ws.close();
      await mcpClient.close();
      await handle.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
