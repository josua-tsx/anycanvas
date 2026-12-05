import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startCanvasServer, type CanvasServerHandle } from '../../src/server/server.js';
import {
  MAX_ARTBOARD_HTML_BYTES,
  type Artboard,
  type ArtboardVersion,
  type Board,
  type Comment,
  type HandoffPayload,
} from '../../src/shared/types.js';

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === 'text')?.text;
  if (!firstText) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(firstText) as T;
}

let tempDir = '';
let dbPath = '';
let handle: CanvasServerHandle;
let client: Client;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-mcp-'));
  dbPath = join(tempDir, 'canvas.db');
  handle = await startCanvasServer({
    port: 0,
    dbPath,
  });
  client = new Client({ name: 'test-http-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${handle.url}/mcp`), {
    requestInit: { headers: { Connection: 'close' } },
  });
  await client.connect(transport);
});

afterEach(async () => {
  await client.close();
  await handle.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('MCP Streamable HTTP Gateway (/mcp)', () => {
  it('executes the full board, design system, artboard, feedback, and handoff loop (FR-13, FR-14)', async () => {
    const toolsList = await client.listTools();
    const toolNames = toolsList.tools.map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'list_boards',
        'create_board',
        'get_design_system',
        'update_design_system',
        'list_artboards',
        'get_artboard',
        'create_artboard',
        'update_artboard',
        'delete_artboard',
        'get_board_feedback',
        'resolve_comment',
        'export_handoff',
      ]),
    );

    // 1. create_board & list_boards
    const createBoardRes = await client.callTool({
      name: 'create_board',
      arguments: {
        name: 'Checkout Flow',
        designMd: '# Checkout\nMinimalist cards',
        tokensCss: ':root { --brand: #4f46e5; }',
      },
    });
    expect(createBoardRes.isError).not.toBe(true);
    const { board } = parseToolJson<{ board: Board }>(createBoardRes);
    expect(board.name).toBe('Checkout Flow');

    const listBoardsRes = await client.callTool({ name: 'list_boards', arguments: {} });
    const { boards } = parseToolJson<{ boards: Board[] }>(listBoardsRes);
    expect(boards).toHaveLength(1);
    expect(boards[0]?.id).toBe(board.id);

    // 2. get_design_system & update_design_system
    const getDsRes = await client.callTool({
      name: 'get_design_system',
      arguments: { boardId: board.id },
    });
    const ds = parseToolJson<{
      boardId: string;
      designMd: string;
      tokensCss: string;
      linkedDesignMdPath: string | null;
    }>(getDsRes);
    expect(ds.designMd).toBe('# Checkout\nMinimalist cards');
    expect(ds.tokensCss).toBe(':root { --brand: #4f46e5; }');

    const updateDsRes = await client.callTool({
      name: 'update_design_system',
      arguments: {
        boardId: board.id,
        designMd: '# Checkout v2',
        tokensCss: ':root { --brand: #0ea5e9; }',
      },
    });
    const updatedBoard = parseToolJson<{ board: Board }>(updateDsRes).board;
    expect(updatedBoard.designMd).toBe('# Checkout v2');
    expect(updatedBoard.tokensCss).toBe(':root { --brand: #0ea5e9; }');

    // 3. create_artboard (including idempotencyKey) & list_artboards & get_artboard
    const createArt1Res = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Cart Summary',
        html: '<section><h1>Cart</h1></section>',
        idempotencyKey: 'cart-v1',
        tokensCss: ':root { --card-radius: 16px; }',
        source: { agent: 'antigravity', model: 'gemini' },
      },
    });
    const art1 = parseToolJson<{ artboard: Artboard }>(createArt1Res).artboard;
    expect(art1.title).toBe('Cart Summary');
    expect(art1.source).toEqual({ agent: 'antigravity', model: 'gemini' });

    const createArt1Retry = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Cart Summary Duplicate',
        html: '<div>Should not overwrite</div>',
        idempotencyKey: 'cart-v1',
      },
    });
    const art1Retry = parseToolJson<{ artboard: Artboard }>(createArt1Retry).artboard;
    expect(art1Retry.id).toBe(art1.id);
    expect(art1Retry.html).toBe('<section><h1>Cart</h1></section>');

    const createArt2Res = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Payment Step',
        html: '<section><h1>Payment</h1></section>',
        viewportPreset: 'mobile',
      },
    });
    const art2 = parseToolJson<{ artboard: Artboard }>(createArt2Res).artboard;

    const listArtRes = await client.callTool({
      name: 'list_artboards',
      arguments: { boardId: board.id },
    });
    const listedArtboards = parseToolJson<{ artboards: Array<{ id: string; title: string }> }>(
      listArtRes,
    ).artboards;
    expect(listedArtboards).toHaveLength(2);

    const getArtRes = await client.callTool({
      name: 'get_artboard',
      arguments: { artboardId: art1.id },
    });
    const artDetails = parseToolJson<{
      artboard: Artboard;
      boardTokensCss: string;
      versions: Array<Omit<ArtboardVersion, 'html'>>;
    }>(getArtRes);
    expect(artDetails.artboard.html).toBe('<section><h1>Cart</h1></section>');
    expect(artDetails.boardTokensCss).toBe(':root { --brand: #0ea5e9; }');
    expect(artDetails.versions).toHaveLength(1);

    // 4. Open comment -> get_board_feedback -> update_artboard -> resolve_comment
    const openComment = await handle.store.createComment({
      artboardId: art1.id,
      selector: 'h1',
      elementSnippet: 'Cart',
      xPct: 25,
      yPct: 12,
      body: 'Use larger heading and add subtotal row',
    });

    const feedbackRes = await client.callTool({
      name: 'get_board_feedback',
      arguments: { boardId: board.id },
    });
    const feedback = parseToolJson<{
      boardId: string;
      tokensCss: string;
      artboardTokenOverrides: Array<{ artboardId: string; title: string; tokensCss: string }>;
      openComments: Comment[];
    }>(feedbackRes);
    expect(feedback.tokensCss).toBe(':root { --brand: #0ea5e9; }');
    expect(feedback.artboardTokenOverrides).toEqual([
      {
        artboardId: art1.id,
        title: 'Cart Summary',
        tokensCss: ':root { --card-radius: 16px; }',
      },
    ]);
    expect(feedback.openComments).toHaveLength(1);
    expect(feedback.openComments[0]?.id).toBe(openComment.id);

    const updateArtRes = await client.callTool({
      name: 'update_artboard',
      arguments: {
        artboardId: art1.id,
        html: '<section><h1 class="text-3xl">Cart</h1><p>Subtotal: $42</p></section>',
        note: 'Addressed feedback',
        source: { agent: 'cursor', model: 'claude' },
      },
    });
    const updatedArt1 = parseToolJson<{ artboard: Artboard }>(updateArtRes).artboard;
    expect(updatedArt1.currentVersionId).not.toBe(art1.currentVersionId);

    const resolveRes = await client.callTool({
      name: 'resolve_comment',
      arguments: { commentId: openComment.id },
    });
    const resolvedComment = parseToolJson<{ comment: Comment }>(resolveRes).comment;
    expect(resolvedComment.status).toBe('resolved');

    // 5. export_handoff (full and filtered)
    const fullHandoffRes = await client.callTool({
      name: 'export_handoff',
      arguments: { boardId: board.id },
    });
    const fullHandoff = parseToolJson<HandoffPayload>(fullHandoffRes);
    expect(fullHandoff.board.id).toBe(board.id);
    expect(fullHandoff.designMd).toBe('# Checkout v2');
    expect(fullHandoff.tokensCss).toBe(':root { --brand: #0ea5e9; }');
    expect(fullHandoff.artboards).toHaveLength(2);
    expect(fullHandoff.artboards[0]).toMatchObject({
      id: art1.id,
      title: 'Cart Summary',
      versionNumber: 2,
      tokensCss: ':root { --card-radius: 16px; }',
      source: { agent: 'cursor', model: 'claude' },
    });
    expect(fullHandoff.resolvedComments).toHaveLength(1);

    const filteredHandoffRes = await client.callTool({
      name: 'export_handoff',
      arguments: { boardId: board.id, artboardIds: [art2.id] },
    });
    const filteredHandoff = parseToolJson<HandoffPayload>(filteredHandoffRes);
    expect(filteredHandoff.artboards).toHaveLength(1);
    expect(filteredHandoff.artboards[0]?.id).toBe(art2.id);
    expect(filteredHandoff.resolvedComments).toHaveLength(0);

    // 6. delete_artboard
    const delRes = await client.callTool({
      name: 'delete_artboard',
      arguments: { artboardId: art2.id },
    });
    const delPayload = parseToolJson<{ deleted: boolean; artboardId: string }>(delRes);
    expect(delPayload).toEqual({ deleted: true, artboardId: art2.id });
    expect(await handle.store.getArtboard(art2.id)).toBeNull();
  });

  it('rejects invalid MCP arguments, unknown IDs, invalid viewports, and >512KB HTML without corrupting state (FR-15)', async () => {
    const boardRes = await client.callTool({
      name: 'create_board',
      arguments: { name: 'Validation Board' },
    });
    const board = parseToolJson<{ board: Board }>(boardRes).board;

    const artRes = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Stable Screen',
        html: '<div>Original</div>',
      },
    });
    const artboard = parseToolJson<{ artboard: Artboard }>(artRes).artboard;

    const missingBoardName = await client.callTool({
      name: 'create_board',
      arguments: {},
    });
    expect(missingBoardName.isError).toBe(true);

    const missingHtml = await client.callTool({
      name: 'create_artboard',
      arguments: { boardId: board.id, title: 'No HTML' },
    });
    expect(missingHtml.isError).toBe(true);

    const unknownBoard = await client.callTool({
      name: 'list_artboards',
      arguments: { boardId: 'missing-board' },
    });
    expect(unknownBoard.isError).toBe(true);

    const unknownArtboard = await client.callTool({
      name: 'get_artboard',
      arguments: { artboardId: 'missing-artboard' },
    });
    expect(unknownArtboard.isError).toBe(true);

    const unknownComment = await client.callTool({
      name: 'resolve_comment',
      arguments: { commentId: 'missing-comment' },
    });
    expect(unknownComment.isError).toBe(true);

    const unknownHandoffArtboard = await client.callTool({
      name: 'export_handoff',
      arguments: { boardId: board.id, artboardIds: ['missing-artboard'] },
    });
    expect(unknownHandoffArtboard.isError).toBe(true);

    const badViewport = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Bad Viewport',
        html: '<div>x</div>',
        viewportPreset: 'ultrawide',
      },
    });
    expect(badViewport.isError).toBe(true);

    const oversized = await client.callTool({
      name: 'update_artboard',
      arguments: {
        artboardId: artboard.id,
        html: 'x'.repeat(MAX_ARTBOARD_HTML_BYTES + 1),
      },
    });
    expect(oversized.isError).toBe(true);

    // Existing state remains completely intact
    const current = await handle.store.getArtboard(artboard.id);
    expect(current?.html).toBe('<div>Original</div>');
    expect(await handle.store.listArtboards(board.id)).toHaveLength(1);
    expect(await handle.store.listArtboardVersions(artboard.id)).toHaveLength(1);
  });

  it('recovers stateless /mcp calls seamlessly across a real server restart (NFR-Durable)', async () => {
    const createdBoard = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'create_board',
        arguments: { name: 'Persistent Board', designMd: '# Persistent' },
      }),
    ).board;

    const createdArtboard = parseToolJson<{ artboard: Artboard }>(
      await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: createdBoard.id,
          title: 'Survives Restart',
          html: '<div>v1</div>',
        },
      }),
    ).artboard;

    const samePort = handle.port;
    await handle.close();

    // Restart server on same port and same SQLite DB file
    handle = await startCanvasServer({
      port: samePort,
      dbPath,
    });

    // Existing MCP client calls continue working without re-initializing a session
    const boardsRes = await client.callTool({ name: 'list_boards', arguments: {} });
    expect(boardsRes.isError).not.toBe(true);
    const boards = parseToolJson<{ boards: Board[] }>(boardsRes).boards;
    expect(boards).toHaveLength(1);
    expect(boards[0]?.id).toBe(createdBoard.id);

    const updateRes = await client.callTool({
      name: 'update_artboard',
      arguments: {
        artboardId: createdArtboard.id,
        html: '<div>v2 after restart</div>',
      },
    });
    expect(updateRes.isError).not.toBe(true);
    const updated = parseToolJson<{ artboard: Artboard }>(updateRes).artboard;
    expect(updated.html).toBe('<div>v2 after restart</div>');

    const getRes = await client.callTool({
      name: 'get_artboard',
      arguments: { artboardId: createdArtboard.id },
    });
    const details = parseToolJson<{
      artboard: Artboard;
      versions: Array<Omit<ArtboardVersion, 'html'>>;
    }>(getRes);
    expect(details.versions).toHaveLength(2);
  });

  it('returns 405 Allow: POST on GET and DELETE /mcp for stateless Streamable HTTP compliance', async () => {
    const getRes = await fetch(`${handle.url}/mcp`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
    });
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('allow')).toBe('POST');

    const delRes = await fetch(`${handle.url}/mcp`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(405);
    expect(delRes.headers.get('allow')).toBe('POST');
  });
});
