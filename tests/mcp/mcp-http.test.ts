import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AssetStore, LocalDiskAssetStore } from '../../src/server/asset-store.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../src/shared/mcp-instructions.js';
import {
  type Artboard,
  type ArtboardAuditReport,
  type ArtboardCritiquePayload,
  type ArtboardVersion,
  type Board,
  type BoardBrief,
  type BoardReference,
  type Comment,
  type DesignPreset,
  type HandoffPayload,
  MAX_ARTBOARD_HTML_BYTES,
  type TweakControl,
  type TweakControlTarget,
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
  }, 30_000);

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
  }, 30_000);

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
  }, 30_000);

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

  it('exposes v2.0 design brain tools, native image/text references, screenshot_artboard vision, and MCP prompts (AC-1..AC-4, AC-7..AC-11)', async () => {
    const toolsList = await client.listTools();
    expect(toolsList.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'list_design_presets',
        'apply_design_preset',
        'import_design_tokens',
        'list_board_references',
        'get_board_reference',
        'audit_artboard',
        'screenshot_artboard',
      ]),
    );

    const presetsRes = await client.callTool({ name: 'list_design_presets', arguments: {} });
    const { presets } = parseToolJson<{ presets: DesignPreset[] }>(presetsRes);
    expect(presets).toHaveLength(4);
    expect(presets.map((p) => p.id)).toEqual([
      'web-app',
      'mobile-app',
      'landing-page',
      'slide-deck',
    ]);

    const { board } = parseToolJson<{ board: Board }>(
      await client.callTool({ name: 'create_board', arguments: { name: 'MCP V2 Board' } }),
    );

    const legacyPreset = await client.callTool({
      name: 'apply_design_preset',
      arguments: { boardId: board.id, presetId: 'editorial-print' },
    });
    expect(legacyPreset.isError).toBe(true);

    const applied = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'apply_design_preset',
        arguments: { boardId: board.id, presetId: 'web-app' },
      }),
    );
    expect(applied.board.tokensCss).toContain('--space-unit');

    const badPreset = await client.callTool({
      name: 'apply_design_preset',
      arguments: { boardId: board.id, presetId: 'does-not-exist' },
    });
    expect(badPreset.isError).toBe(true);

    const tokensFile = join(tempDir, 'tokens.css');
    writeFileSync(tokensFile, ':root { --custom-mcp-token: #0ea5e9; }', 'utf8');
    const imported = parseToolJson<{ board: Board; importedCount: number }>(
      await client.callTool({
        name: 'import_design_tokens',
        arguments: { boardId: board.id, localPath: tokensFile },
      }),
    );
    expect(imported.importedCount).toBe(1);
    expect(imported.board.tokensCss).toContain('--custom-mcp-token: #0ea5e9;');

    // Attach image, doc, and PDF via REST so MCP can read references
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await fetch(`${handle.url}/api/boards/${board.id}/references`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'shot.png', role: 'inspiration', dataUrl: tinyPng }),
    });
    await fetch(`${handle.url}/api/boards/${board.id}/references`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'notes.md', role: 'spec', text: '# Spec Notes' }),
    });
    const minPdf =
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n5 0 obj\n<< /Length 42 >>\nstream\nBT /F1 18 Tf 72 700 Td (MCP PDF Content) Tj ET\nendstream\nendobj\ntrailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF';
    await fetch(`${handle.url}/api/boards/${board.id}/references`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'deck.pdf',
        role: 'brand',
        dataUrl: `data:application/pdf;base64,${Buffer.from(minPdf, 'latin1').toString('base64')}`,
      }),
    });

    const refsList = parseToolJson<{ references: BoardReference[] }>(
      await client.callTool({ name: 'list_board_references', arguments: { boardId: board.id } }),
    ).references;
    expect(refsList).toHaveLength(3);

    const imgRefRes = await client.callTool({
      name: 'get_board_reference',
      arguments: { referenceId: refsList.find((r) => r.kind === 'image')!.id },
    });
    expect((imgRefRes.content as Array<{ type: string }>).some((b) => b.type === 'image')).toBe(
      true,
    );

    const docRefRes = await client.callTool({
      name: 'get_board_reference',
      arguments: { referenceId: refsList.find((r) => r.kind === 'doc')!.id },
    });
    expect(
      (docRefRes.content as Array<{ type: string; text?: string }>).some((b) =>
        b.text?.includes('# Spec Notes'),
      ),
    ).toBe(true);

    const pdfRefRes = await client.callTool({
      name: 'get_board_reference',
      arguments: { referenceId: refsList.find((r) => r.kind === 'pdf')!.id },
    });
    const pdfBlocks = pdfRefRes.content as Array<{ type: string; text?: string }>;
    expect(pdfBlocks.some((b) => b.text?.includes('MCP PDF Content'))).toBe(true);
    expect(pdfBlocks.some((b) => b.type === 'image')).toBe(true);

    // Create artboard with issues + verify audit attached on create & get_board_feedback
    const sloppyRes = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Landing',
        html: '<main style="width:1600px;background:#ffffff;"><p style="color:#cccccc;background:#ffffff">Lorem ipsum</p></main>',
      },
    });
    const sloppyPayload = parseToolJson<{ artboard: Artboard; audit: ArtboardAuditReport }>(
      sloppyRes,
    );
    expect(sloppyPayload.audit.issues.some((i) => i.ruleId === 'LOREM_IPSUM')).toBe(true);

    const screenshotFrameRes = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Pasted Ref',
        html: '<div class="bg-[#100e0c]"><img src="/oc-assets/x.png" /></div>',
        source: { agent: 'screenshot' },
      },
    });
    const screenshotPayload = parseToolJson<{ artboard: Artboard; audit: ArtboardAuditReport }>(
      screenshotFrameRes,
    );
    expect(screenshotPayload.audit.issues).toEqual([]);

    const feedbackPayload = parseToolJson<{
      openAuditIssues: Array<{ artboardId: string; issues: Array<{ ruleId: string }> }>;
    }>(
      await client.callTool({
        name: 'get_board_feedback',
        arguments: { boardId: board.id },
      }),
    );
    expect(
      feedbackPayload.openAuditIssues.some((e) => e.artboardId === sloppyPayload.artboard.id),
    ).toBe(true);
    expect(
      feedbackPayload.openAuditIssues.some((e) => e.artboardId === screenshotPayload.artboard.id),
    ).toBe(false);

    // Real Chromium screenshot_artboard returns image block + folded LOW_CONTRAST_COMPUTED + HORIZONTAL_OVERFLOW
    const shotRes = await client.callTool({
      name: 'screenshot_artboard',
      arguments: { artboardId: sloppyPayload.artboard.id },
    });
    expect(shotRes.isError).not.toBe(true);
    const shotBlocks = shotRes.content as Array<{ type: string; mimeType?: string; text?: string }>;
    expect(shotBlocks.some((b) => b.type === 'image' && b.mimeType === 'image/png')).toBe(true);
    const shotJson = JSON.parse(shotBlocks.find((b) => b.type === 'text')!.text!) as {
      audit: ArtboardAuditReport;
    };
    expect(shotJson.audit.mode).toBe('chromium');
    const ruleIds = new Set(shotJson.audit.issues.map((i) => i.ruleId));
    expect(ruleIds.has('HORIZONTAL_OVERFLOW')).toBe(true);
    expect(ruleIds.has('LOW_CONTRAST_COMPUTED')).toBe(true);

    // Update artboard to clean HTML -> audit clears
    const cleanRes = await client.callTool({
      name: 'update_artboard',
      arguments: {
        artboardId: sloppyPayload.artboard.id,
        html: `
          <main style="background:var(--surface-canvas);color:var(--ink-primary);font-family:var(--font-sans);padding:32px;display:flex;flex-direction:column;gap:120px;">
            <h1 style="margin:0;font-size:36px;">Swiss Ledger</h1>
            <h2 style="margin:0;font-size:22px;">Quarterly Cashflow</h2>
            <p style="margin:0;font-size:14px;">Operating revenue grew 24% year over year.</p>
            <p style="margin:0;font-size:14px;">Customer retention held steady across enterprise tiers.</p>
            <p style="margin:0;font-size:14px;">All disbursements reconciled on schedule.</p>
          </main>
        `,
      },
    });
    const cleanPayload = parseToolJson<{ audit: ArtboardAuditReport }>(cleanRes);
    expect(cleanPayload.audit.issues).toEqual([]);

    // MCP Prompts: listPrompts + getPrompt
    const promptsList = await client.listPrompts();
    expect(promptsList.prompts.map((p) => p.name)).toEqual(
      expect.arrayContaining(['design_brief', 'critique_artboard']),
    );

    const briefPrompt = await client.getPrompt({
      name: 'design_brief',
      arguments: { boardId: board.id, goal: 'Build a pricing page', variantCount: '3' },
    });
    expect(JSON.stringify(briefPrompt.messages)).toContain('Web App');
    expect(JSON.stringify(briefPrompt.messages)).toContain('3');

    await expect(
      client.getPrompt({
        name: 'design_brief',
        arguments: { boardId: board.id, variantCount: '99' },
      }),
    ).rejects.toThrow();
    await expect(
      client.getPrompt({
        name: 'critique_artboard',
        arguments: { artboardId: 'missing-artboard' },
      }),
    ).rejects.toThrow();
  }, 30_000);

  it('returns static_fallback from screenshot_artboard when renderer is unavailable (AC-10)', async () => {
    const stubRenderer: ScreenshotRenderer = {
      isAvailable: async () => false,
      captureHtml: async () => ({
        mode: 'static_fallback',
        fallbackReason: 'No Chromium binary installed',
      }),
      renderPdfPages: async () => [],
      close: async () => {},
    };
    const subDir = mkdtempSync(join(tmpdir(), 'oc-mcp-fallback-'));
    const fallbackServer = await startCanvasServer({
      port: 0,
      dbPath: join(subDir, 'canvas.db'),
      assetsDir: join(subDir, 'assets'),
      screenshotRenderer: stubRenderer,
    });
    const c = new Client({ name: 'fallback-client', version: '1.0.0' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`${fallbackServer.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );

    try {
      const { board } = parseToolJson<{ board: Board }>(
        await c.callTool({ name: 'create_board', arguments: { name: 'Fallback' } }),
      );
      const { artboard } = parseToolJson<{ artboard: Artboard }>(
        await c.callTool({
          name: 'create_artboard',
          arguments: { boardId: board.id, title: 'Screen', html: '<div>Hello</div>' },
        }),
      );
      const shot = await c.callTool({
        name: 'screenshot_artboard',
        arguments: { artboardId: artboard.id },
      });
      const parsed = parseToolJson<{ audit: ArtboardAuditReport }>(shot);
      expect(parsed.audit.mode).toBe('static_fallback');
      expect(parsed.audit.fallbackReason).toContain('No Chromium');
    } finally {
      await c.close();
      await fallbackServer.close();
      rmSync(subDir, { recursive: true, force: true });
    }
  });

  it('sends visual-craft instructions on initialize and returns auto-vision PNG + audit + critique on HTML/token writes (AC-1, AC-2)', async () => {
    expect(client.getInstructions()).toBe(OPEN_CANVAS_MCP_INSTRUCTIONS);

    const { board } = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'create_board',
        arguments: {
          name: 'Auto Vision Board',
          designMd: '# Vision System',
          tokensCss:
            ':root { --bg: #ffffff; --ink: #111827; --font-sans: "Plus Jakarta Sans", sans-serif; }',
        },
      }),
    );

    const html = `
      <main style="background:var(--bg);color:var(--ink);font-family:var(--font-sans);padding:32px;display:flex;flex-direction:column;gap:120px;">
        <h1 style="margin:0;font-size:36px;">Auto Vision Hero</h1>
        <h2 style="margin:0;font-size:22px;">System Hierarchy</h2>
        <p style="margin:0;font-size:14px;">Primary ledger summary and quarterly snapshot.</p>
        <p style="margin:0;font-size:14px;">Secondary detail row with tokenized ink.</p>
        <p style="margin:0;font-size:14px;">Footer status indicator.</p>
      </main>
    `;

    // Omitting includeScreenshot defaults to auto-capturing viewport PNG + audit + critique
    const createdRes = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Auto Vision Screen',
        html,
        idempotencyKey: 'auto-vision-1',
      },
    });
    expect(createdRes.isError).not.toBe(true);
    const createdBlocks = createdRes.content as Array<{
      type: string;
      text?: string;
      data?: string;
      mimeType?: string;
    }>;
    const createdPayload = JSON.parse(createdBlocks.find((b) => b.type === 'text')!.text!) as {
      artboard: Artboard;
      audit: ArtboardAuditReport;
      critique: ArtboardCritiquePayload;
    };
    expect(createdPayload.audit.mode).toBe('chromium');
    expect(createdPayload.critique.missingDesignSystem).toBe(false);
    expect(createdPayload.critique.rubric.length).toBeGreaterThan(0);
    expect(createdPayload.critique.nextAction.length).toBeGreaterThan(0);
    const createdImage = createdBlocks.find((b) => b.type === 'image');
    expect(createdImage?.mimeType).toBe('image/png');
    const createdPng = Buffer.from(createdImage!.data!, 'base64');
    expect(Array.from(createdPng.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // Idempotent retry reuses existing artboard without duplicating version and still returns screenshot
    const retryRes = await client.callTool({
      name: 'create_artboard',
      arguments: {
        boardId: board.id,
        title: 'Auto Vision Screen Retry',
        html: '<div>Ignored</div>',
        idempotencyKey: 'auto-vision-1',
      },
    });
    const retryBlocks = retryRes.content as Array<{ type: string; text?: string }>;
    const retryPayload = JSON.parse(retryBlocks.find((b) => b.type === 'text')!.text!) as {
      artboard: Artboard;
      audit: ArtboardAuditReport;
    };
    expect(retryPayload.artboard.id).toBe(createdPayload.artboard.id);
    expect(retryBlocks.some((b) => b.type === 'image')).toBe(true);
    expect(await handle.store.listArtboardVersions(createdPayload.artboard.id)).toHaveLength(1);

    // update_artboard modifying tokensCss (with explicit includeScreenshot: true) captures PNG
    const updatedRes = await client.callTool({
      name: 'update_artboard',
      arguments: {
        artboardId: createdPayload.artboard.id,
        tokensCss: ':root { --ink: #0f172a; }',
        includeScreenshot: true,
      },
    });
    const updatedBlocks = updatedRes.content as Array<{
      type: string;
      text?: string;
      data?: string;
      mimeType?: string;
    }>;
    const updatedPayload = JSON.parse(updatedBlocks.find((b) => b.type === 'text')!.text!) as {
      audit: ArtboardAuditReport;
      critique: ArtboardCritiquePayload;
    };
    expect(updatedPayload.audit.mode).toBe('chromium');
    expect(updatedPayload.critique.nextAction.length).toBeGreaterThan(0);
    const updatedImg = updatedBlocks.find((b) => b.type === 'image');
    expect(updatedImg?.mimeType).toBe('image/png');
    expect(Array.from(Buffer.from(updatedImg!.data!, 'base64').subarray(0, 4))).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
  }, 30_000);

  it('skips Chromium capture on includeScreenshot:false, screenshot frames, and metadata-only updates (AC-3)', async () => {
    let captureCount = 0;
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async () => {
        captureCount += 1;
        return { mode: 'static_fallback', fallbackReason: 'unexpected' };
      },
      renderPdfPages: async () => [],
      close: async () => {},
    };
    const subDir = mkdtempSync(join(tmpdir(), 'oc-mcp-spy-'));
    const spyServer = await startCanvasServer({
      port: 0,
      dbPath: join(subDir, 'canvas.db'),
      assetsDir: join(subDir, 'assets'),
      screenshotRenderer: spyRenderer,
    });
    const c = new Client({ name: 'spy-client', version: '1.0.0' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`${spyServer.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );

    try {
      const { board } = parseToolJson<{ board: Board }>(
        await c.callTool({ name: 'create_board', arguments: { name: 'Spy Board' } }),
      );

      // 1. create_artboard with includeScreenshot: false
      const optOutCreate = await c.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Opt Out',
          html: '<main><h1>Draft</h1></main>',
          includeScreenshot: false,
        },
      });
      const optOutBlocks = optOutCreate.content as Array<{ type: string; text?: string }>;
      expect(optOutBlocks.some((b) => b.type === 'image')).toBe(false);
      const optOutPayload = JSON.parse(optOutBlocks[0]!.text!) as {
        artboard: Artboard;
        audit: ArtboardAuditReport;
        critique: ArtboardCritiquePayload;
      };
      expect(optOutPayload.audit.mode).toBe('static');
      expect(optOutPayload.critique).toBeDefined();

      // 2. Pasted screenshot frame omitting includeScreenshot skips Chromium & returns issues: []
      const shotFrameCreate = await c.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Pasted Screenshot',
          html: '<img src="/oc-assets/pasted.png" />',
          source: { agent: 'screenshot' },
        },
      });
      const shotFrameBlocks = shotFrameCreate.content as Array<{ type: string; text?: string }>;
      expect(shotFrameBlocks.some((b) => b.type === 'image')).toBe(false);
      const shotFramePayload = JSON.parse(shotFrameBlocks[0]!.text!) as {
        audit: ArtboardAuditReport;
      };
      expect(shotFramePayload.audit.mode).toBe('static');
      expect(shotFramePayload.audit.issues).toEqual([]);

      // 3. update_artboard with includeScreenshot: false
      const optOutUpdate = await c.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: optOutPayload.artboard.id,
          html: '<main><h1>Draft v2</h1></main>',
          includeScreenshot: false,
        },
      });
      expect(
        (optOutUpdate.content as Array<{ type: string }>).some((b) => b.type === 'image'),
      ).toBe(false);
      expect(parseToolJson<{ audit: ArtboardAuditReport }>(optOutUpdate).audit.mode).toBe('static');

      // 4. Metadata-only update_artboard (title/width/height/viewportPreset)
      const metaUpdate = await c.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: optOutPayload.artboard.id,
          title: 'Renamed Draft',
          viewportPreset: 'tablet',
          width: 768,
          height: 900,
        },
      });
      expect((metaUpdate.content as Array<{ type: string }>).some((b) => b.type === 'image')).toBe(
        false,
      );
      expect(parseToolJson<{ audit: ArtboardAuditReport }>(metaUpdate).audit.mode).toBe('static');

      expect(captureCount).toBe(0);
    } finally {
      await c.close();
      await spyServer.close();
      rmSync(subDir, { recursive: true, force: true });
    }
  });

  it('persists writes and returns static_fallback cleanly when Chromium fails or throws on create/update (AC-4)', async () => {
    const throwingRenderer: ScreenshotRenderer = {
      isAvailable: async () => false,
      captureHtml: async () => {
        throw new Error('Chromium process crashed');
      },
      renderPdfPages: async () => [],
      close: async () => {},
    };
    const subDir = mkdtempSync(join(tmpdir(), 'oc-mcp-throw-'));
    const failServer = await startCanvasServer({
      port: 0,
      dbPath: join(subDir, 'canvas.db'),
      assetsDir: join(subDir, 'assets'),
      screenshotRenderer: throwingRenderer,
    });
    const c = new Client({ name: 'throw-client', version: '1.0.0' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`${failServer.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );

    try {
      const { board } = parseToolJson<{ board: Board }>(
        await c.callTool({ name: 'create_board', arguments: { name: 'Fail Board' } }),
      );

      const createRes = await c.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Resilient Create',
          html: '<main><p>Lorem ipsum</p></main>',
        },
      });
      expect(createRes.isError).not.toBe(true);
      const createBlocks = createRes.content as Array<{ type: string; text?: string }>;
      expect(createBlocks.some((b) => b.type === 'image')).toBe(false);
      const created = JSON.parse(createBlocks[0]!.text!) as {
        artboard: Artboard;
        audit: ArtboardAuditReport;
        critique: ArtboardCritiquePayload;
      };
      expect(created.audit.mode).toBe('static_fallback');
      expect(created.audit.fallbackReason).toContain('Chromium process crashed');
      expect(created.audit.issues.some((i) => i.ruleId === 'LOREM_IPSUM')).toBe(true);
      expect(await failServer.store.getArtboard(created.artboard.id)).not.toBeNull();

      const updateRes = await c.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: created.artboard.id,
          html: '<main><h1>Fixed Copy</h1></main>',
        },
      });
      expect(updateRes.isError).not.toBe(true);
      const updateBlocks = updateRes.content as Array<{ type: string; text?: string }>;
      expect(updateBlocks.some((b) => b.type === 'image')).toBe(false);
      const updated = JSON.parse(updateBlocks[0]!.text!) as {
        artboard: Artboard;
        audit: ArtboardAuditReport;
      };
      expect(updated.audit.mode).toBe('static_fallback');
      expect(updated.audit.fallbackReason).toContain('Chromium process crashed');
      expect((await failServer.store.getArtboard(created.artboard.id))?.html).toBe(
        '<main><h1>Fixed Copy</h1></main>',
      );
    } finally {
      await c.close();
      await failServer.close();
      rmSync(subDir, { recursive: true, force: true });
    }
  });

  it('supports compare_with_reference prompt with image/PDF refs and rejects invalid or unreadable inputs (AC-7)', async () => {
    const promptsList = await client.listPrompts();
    expect(promptsList.prompts.map((p) => p.name)).toContain('compare_with_reference');

    const { board } = parseToolJson<{ board: Board }>(
      await client.callTool({ name: 'create_board', arguments: { name: 'Compare Board' } }),
    );
    const { board: otherBoard } = parseToolJson<{ board: Board }>(
      await client.callTool({ name: 'create_board', arguments: { name: 'Other Board' } }),
    );

    const { artboard } = parseToolJson<{ artboard: Artboard }>(
      await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Candidate',
          html: '<main><h1>Candidate Screen</h1></main>',
          includeScreenshot: false,
        },
      }),
    );

    // Zero visual references -> InvalidParams
    await expect(
      client.getPrompt({
        name: 'compare_with_reference',
        arguments: { artboardId: artboard.id },
      }),
    ).rejects.toThrow();

    // Attach a doc-only reference -> still zero visual references & explicit non-visual ref rejected
    const docRes = await fetch(`${handle.url}/api/boards/${board.id}/references`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'notes.md', role: 'spec', text: '# Notes' }),
    });
    const docRef = ((await docRes.json()) as { reference: BoardReference }).reference;
    expect(docRef.id).toBeTruthy();
    await expect(
      client.getPrompt({
        name: 'compare_with_reference',
        arguments: { artboardId: artboard.id, referenceId: docRef.id },
      }),
    ).rejects.toThrow();
    await expect(
      client.getPrompt({
        name: 'compare_with_reference',
        arguments: { artboardId: artboard.id },
      }),
    ).rejects.toThrow();

    // Attach an image reference on another board -> cross-board referenceId rejected
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const otherImgRes = await fetch(`${handle.url}/api/boards/${otherBoard.id}/references`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'other.png', role: 'inspiration', dataUrl: tinyPng }),
    });
    const otherImgRef = ((await otherImgRes.json()) as { reference: BoardReference }).reference;
    expect(otherImgRef.id).toBeTruthy();
    await expect(
      client.getPrompt({
        name: 'compare_with_reference',
        arguments: { artboardId: artboard.id, referenceId: otherImgRef.id },
      }),
    ).rejects.toThrow();

    // Attach valid image reference on target board -> returns reference image + artboard PNG + checklist
    const imgRes = await fetch(`${handle.url}/api/boards/${board.id}/references`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'hero-ref.png', role: 'inspiration', dataUrl: tinyPng }),
    });
    const imgRef = ((await imgRes.json()) as { reference: BoardReference }).reference;
    expect(imgRef.id).toBeTruthy();

    const cmpExplicit = await client.getPrompt({
      name: 'compare_with_reference',
      arguments: { artboardId: artboard.id, referenceId: imgRef.id },
    });
    const explicitImages = cmpExplicit.messages.filter((m) => m.content.type === 'image');
    expect(explicitImages).toHaveLength(2);
    expect(JSON.stringify(cmpExplicit.messages)).toContain('hero-ref.png');

    // Omitting referenceId picks first readable visual reference
    const cmpAuto = await client.getPrompt({
      name: 'compare_with_reference',
      arguments: { artboardId: artboard.id },
    });
    expect(cmpAuto.messages.filter((m) => m.content.type === 'image')).toHaveLength(2);

    // Unknown artboardId rejected
    await expect(
      client.getPrompt({
        name: 'compare_with_reference',
        arguments: { artboardId: 'missing-artboard' },
      }),
    ).rejects.toThrow();

    // Missing blob on disk: explicit referenceId rejects, omitted skips to next readable PDF preview
    const subDir = mkdtempSync(join(tmpdir(), 'oc-mcp-blob-'));
    const diskAssets = new LocalDiskAssetStore(join(subDir, 'assets'));
    let dropMissingKey = '';
    const flakyAssetStore: AssetStore = {
      put: (bytes, mime, ext) => diskAssets.put(bytes, mime, ext),
      get: async (key) => (key === dropMissingKey ? null : diskAssets.get(key)),
      getUrl: (key) => diskAssets.getUrl(key),
    };
    const subServer = await startCanvasServer({
      port: 0,
      dbPath: join(subDir, 'canvas.db'),
      assetStore: flakyAssetStore,
    });
    const subClient = new Client({ name: 'blob-client', version: '1.0.0' });
    await subClient.connect(
      new StreamableHTTPClientTransport(new URL(`${subServer.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );

    try {
      const { board: b2 } = parseToolJson<{ board: Board }>(
        await subClient.callTool({ name: 'create_board', arguments: { name: 'Blob Board' } }),
      );
      const { artboard: a2 } = parseToolJson<{ artboard: Artboard }>(
        await subClient.callTool({
          name: 'create_artboard',
          arguments: {
            boardId: b2.id,
            title: 'Screen',
            html: '<main><h1>Check</h1></main>',
            includeScreenshot: false,
          },
        }),
      );
      const r1 = (
        (await (
          await fetch(`${subServer.url}/api/boards/${b2.id}/references`, {
            method: 'POST',
            headers: { Origin: subServer.url, 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: 'missing.png', role: 'brand', dataUrl: tinyPng }),
          })
        ).json()) as { reference: BoardReference }
      ).reference;
      expect(r1.assetKey).toBeTruthy();
      const minPdf =
        '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n5 0 obj\n<< /Length 42 >>\nstream\nBT /F1 18 Tf 72 700 Td (PDF Preview) Tj ET\nendstream\nendobj\ntrailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF';
      await fetch(`${subServer.url}/api/boards/${b2.id}/references`, {
        method: 'POST',
        headers: { Origin: subServer.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: 'backup.pdf',
          role: 'brand',
          dataUrl: `data:application/pdf;base64,${Buffer.from(minPdf, 'latin1').toString('base64')}`,
        }),
      });

      dropMissingKey = r1.assetKey!;
      await expect(
        subClient.getPrompt({
          name: 'compare_with_reference',
          arguments: { artboardId: a2.id, referenceId: r1.id },
        }),
      ).rejects.toThrow();

      // Omitting referenceId skips r1 and falls back to backup.pdf page preview
      const fallbackCmp = await subClient.getPrompt({
        name: 'compare_with_reference',
        arguments: { artboardId: a2.id },
      });
      expect(fallbackCmp.messages.filter((m) => m.content.type === 'image')).toHaveLength(2);
      expect(JSON.stringify(fallbackCmp.messages)).toContain('backup.pdf');
    } finally {
      await subClient.close();
      await subServer.close();
      rmSync(subDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('supports source-first MCP tools (merge apply, scan_codebase_design_system, set_decided_artboard) and extract_design_system prompt (AC-1..AC-3, AC-5, AC-6)', async () => {
    const { mkdirSync } = await import('node:fs');
    const toolsList = await client.listTools();
    expect(toolsList.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['scan_codebase_design_system', 'set_decided_artboard']),
    );
    const promptsList = await client.listPrompts();
    expect(promptsList.prompts.map((p) => p.name)).toContain('extract_design_system');

    const { board } = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'create_board',
        arguments: {
          name: 'Source-First MCP Board',
          designMd: '# Existing\n\n## Brand\n- Pine `#14532d`',
          tokensCss: ':root { --brand-primary: #14532d; }',
        },
      }),
    );

    // 1. apply_design_preset with mode: 'merge' preserves --brand-primary and ## Brand
    const mergedPreset = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'apply_design_preset',
        arguments: { boardId: board.id, presetId: 'web-app', mode: 'merge' },
      }),
    );
    expect(mergedPreset.board.tokensCss).toContain('--brand-primary: #14532d;');
    expect(mergedPreset.board.tokensCss).toContain('--space-unit: 8px;');
    expect(mergedPreset.board.designMd).toContain('## Brand');
    expect(mergedPreset.board.designMd).toContain('## Structure & Viewport');

    // 2. scan_codebase_design_system dryRun: true vs default dryRun: false
    const repoDir = join(tempDir, 'mcp-repo');
    mkdirSync(repoDir, { recursive: true });
    writeFileSync(
      join(repoDir, 'DESIGN.md'),
      '# Repo System\n\n## Surface\n- Warm `#fafaf9`',
      'utf8',
    );
    writeFileSync(join(repoDir, 'tokens.css'), ':root { --repo-accent: #ea580c; }', 'utf8');

    const dryScan = parseToolJson<{ scan: { tokenCount: number }; board: Board }>(
      await client.callTool({
        name: 'scan_codebase_design_system',
        arguments: { boardId: board.id, rootPath: repoDir, dryRun: true },
      }),
    );
    expect(dryScan.scan.tokenCount).toBe(1);
    expect(dryScan.board.tokensCss).not.toContain('--repo-accent');

    const commitScan = parseToolJson<{ scan: { tokenCount: number }; board: Board }>(
      await client.callTool({
        name: 'scan_codebase_design_system',
        arguments: { boardId: board.id, rootPath: repoDir },
      }),
    );
    expect(commitScan.board.tokensCss).toContain('--repo-accent: #ea580c;');
    expect(commitScan.board.tokensCss).toContain('--brand-primary: #14532d;');

    const badScan = await client.callTool({
      name: 'scan_codebase_design_system',
      arguments: { boardId: board.id, rootPath: join(tempDir, 'missing-repo') },
    });
    expect(badScan.isError).toBe(true);

    // 3. set_decided_artboard + get_design_system + design_brief anchor
    const { artboard } = parseToolJson<{ artboard: Artboard }>(
      await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Canonical Dashboard',
          html: '<style>:root { --decided-pill: 999px; }</style><main><h1>Canonical</h1></main>',
          includeScreenshot: false,
        },
      }),
    );

    const previewDecided = parseToolJson<{
      board: Board;
      promotedPreview: { tokenCount: number; tokensCss: string } | null;
    }>(
      await client.callTool({
        name: 'set_decided_artboard',
        arguments: {
          boardId: board.id,
          artboardId: artboard.id,
          promoteSystem: true,
          dryRun: true,
        },
      }),
    );
    expect(previewDecided.promotedPreview?.tokensCss).toContain('--decided-pill: 999px;');
    expect(previewDecided.board.decidedArtboardId).toBeNull();

    const setDecided = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'set_decided_artboard',
        arguments: { boardId: board.id, artboardId: artboard.id, promoteSystem: true },
      }),
    );
    expect(setDecided.board.decidedArtboardId).toBe(artboard.id);

    const ds = parseToolJson<{
      decidedArtboardId: string | null;
      decidedArtboardTitle: string | null;
    }>(await client.callTool({ name: 'get_design_system', arguments: { boardId: board.id } }));
    expect(ds.decidedArtboardId).toBe(artboard.id);
    expect(ds.decidedArtboardTitle).toBe('Canonical Dashboard');

    const brief = await client.getPrompt({
      name: 'design_brief',
      arguments: { boardId: board.id },
    });
    expect(JSON.stringify(brief.messages)).toContain('Canonical Dashboard');
    expect(JSON.stringify(brief.messages)).toContain(artboard.id);

    // 4. extract_design_system prompt with visual ref + codebasePath + missing blob warning + InvalidParams
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await fetch(`${handle.url}/api/boards/${board.id}/references`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'brand-shot.png', role: 'brand', dataUrl: tinyPng }),
    });

    const extractRes = await client.getPrompt({
      name: 'extract_design_system',
      arguments: { boardId: board.id, codebasePath: repoDir },
    });
    expect(extractRes.messages.some((m) => m.content.type === 'image')).toBe(true);
    const extractText = JSON.stringify(extractRes.messages);
    expect(extractText).toContain('brand-shot.png');
    expect(extractText).toContain('--repo-accent: #ea580c;');
    expect(extractText).toContain('update_design_system');

    await expect(
      client.getPrompt({
        name: 'extract_design_system',
        arguments: { boardId: 'missing-board-id' },
      }),
    ).rejects.toThrow();

    await expect(
      client.getPrompt({
        name: 'extract_design_system',
        arguments: { boardId: board.id, codebasePath: join(tempDir, 'nonexistent-dir') },
      }),
    ).rejects.toThrow();

    // Missing reference blob on disk emits warning note instead of failing prompt
    const missingBlobDir = mkdtempSync(join(tmpdir(), 'oc-extract-missing-blob-'));
    const diskAssets = new LocalDiskAssetStore(join(missingBlobDir, 'assets'));
    let dropKey = '';
    const partialAssetStore: AssetStore = {
      put: (bytes, mime, ext) => diskAssets.put(bytes, mime, ext),
      get: async (key) => (key === dropKey ? null : diskAssets.get(key)),
      getUrl: (key) => diskAssets.getUrl(key),
    };
    const partialSrv = await startCanvasServer({
      port: 0,
      dbPath: join(missingBlobDir, 'canvas.db'),
      assetStore: partialAssetStore,
    });
    const partialClient = new Client({ name: 'extract-blob-client', version: '1.0.0' });
    await partialClient.connect(
      new StreamableHTTPClientTransport(new URL(`${partialSrv.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );

    try {
      const { board: bMissing } = parseToolJson<{ board: Board }>(
        await partialClient.callTool({ name: 'create_board', arguments: { name: 'Missing Blob' } }),
      );
      const uploadedRef = (
        (await (
          await fetch(`${partialSrv.url}/api/boards/${bMissing.id}/references`, {
            method: 'POST',
            headers: { Origin: partialSrv.url, 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: 'lost.png', role: 'inspiration', dataUrl: tinyPng }),
          })
        ).json()) as { reference: BoardReference }
      ).reference;
      dropKey = uploadedRef.assetKey!;

      const warnedExtract = await partialClient.getPrompt({
        name: 'extract_design_system',
        arguments: { boardId: bMissing.id },
      });
      expect(JSON.stringify(warnedExtract.messages)).toContain('lost.png');
      expect(JSON.stringify(warnedExtract.messages).toLowerCase()).toContain('unavailable');
    } finally {
      await partialClient.close();
      await partialSrv.close();
      rmSync(missingBlobDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('supports list_board_briefs, complete_board_brief, get_board_feedback pendingBriefs+tags, and AgentActivityTracker transitions', async () => {
    const { board } = parseToolJson<{ board: Board }>(
      await client.callTool({ name: 'create_board', arguments: { name: 'Briefs & Activity MCP' } }),
    );
    const { artboard } = parseToolJson<{ artboard: Artboard }>(
      await client.callTool({
        name: 'create_artboard',
        arguments: { boardId: board.id, title: 'Hero', html: '<main>Hero</main>' },
      }),
    );

    // Create tagged region comment + pending brief via REST
    const commentRes = await fetch(`${handle.url}/api/artboards/${artboard.id}/comments`, {
      method: 'POST',
      headers: { Origin: handle.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        selector: 'main',
        elementSnippet: 'Hero',
        xPct: 10,
        yPct: 12,
        wPct: 50,
        hPct: 30,
        tag: 'contrast',
        body: 'Refine card contrast',
      }),
    });
    expect(commentRes.status).toBe(201);
    const createdBriefRes = (await (
      await fetch(`${handle.url}/api/boards/${board.id}/briefs`, {
        method: 'POST',
        headers: { Origin: handle.url, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intent: 'polish',
          fidelity: 'high-fi',
          prompt: 'Polish hero hierarchy',
          targetArtboardIds: [artboard.id],
        }),
      })
    ).json()) as { brief: BoardBrief };
    const briefId = createdBriefRes.brief.id;

    // get_board_feedback surfaces pendingBriefs and comment tag/region
    const feedback = parseToolJson<{
      openComments: Comment[];
      pendingBriefs: BoardBrief[];
    }>(
      await client.callTool({
        name: 'get_board_feedback',
        arguments: { boardId: board.id },
      }),
    );
    expect(feedback.openComments).toHaveLength(1);
    expect(feedback.openComments[0]?.tag).toBe('contrast');
    expect(feedback.openComments[0]?.wPct).toBe(50);
    expect(feedback.pendingBriefs.map((b) => b.id)).toEqual([briefId]);

    // list_board_briefs + complete_board_brief (idempotent)
    const listed = parseToolJson<{ briefs: BoardBrief[] }>(
      await client.callTool({
        name: 'list_board_briefs',
        arguments: { boardId: board.id, status: 'pending' },
      }),
    );
    expect(listed.briefs.map((b) => b.id)).toEqual([briefId]);

    const completed = parseToolJson<{ brief: BoardBrief }>(
      await client.callTool({
        name: 'complete_board_brief',
        arguments: { briefId },
      }),
    );
    expect(completed.brief.status).toBe('done');
    expect(completed.brief.completedAt).not.toBeNull();

    const completedAgain = parseToolJson<{ brief: BoardBrief }>(
      await client.callTool({
        name: 'complete_board_brief',
        arguments: { briefId },
      }),
    );
    expect(completedAgain.brief.completedAt).toBe(completed.brief.completedAt);

    // AgentActivityTracker error capture + clear verified via GET /api/agent-activity
    const errRes = await client.callTool({
      name: 'get_artboard',
      arguments: { artboardId: 'missing-id' },
    });
    expect(errRes.isError).toBe(true);
    const errActivity = (await (await fetch(`${handle.url}/api/agent-activity`)).json()) as {
      activity: { status: string; lastError: string | null; toolName: string | null };
    };
    expect(errActivity.activity.status).toBe('idle');
    expect(errActivity.activity.lastError).toBeTruthy();

    await client.callTool({ name: 'list_boards', arguments: {} });
    const clearedActivity = (await (await fetch(`${handle.url}/api/agent-activity`)).json()) as {
      activity: { status: string; lastError: string | null };
    };
    expect(clearedActivity.activity.lastError).toBeNull();
  }, 30_000);

  it('supports tweakControls on create/update/get_artboard, auto-vision on tweak-only update, get_board_feedback artboardTweakStates, and export_handoff', async () => {
    const capturedHtmls: string[] = [];
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async ({ html }) => {
        capturedHtmls.push(html);
        return {
          mode: 'chromium',
          pngBytes: new Uint8Array([137, 80, 78, 71]),
          domMetrics: {
            horizontalOverflowPx: 0,
            clippedSelectors: [],
            lowContrastSelectors: [],
            brokenImages: [],
            runtimeErrors: [],
          },
        };
      },
      renderPdfPages: async () => [],
      close: async () => {},
    };

    const mcpDir = mkdtempSync(join(tmpdir(), 'oc-mcp-tweaks-'));
    const srv = await startCanvasServer({
      port: 0,
      dbPath: join(mcpDir, 'canvas.db'),
      screenshotRenderer: spyRenderer,
    });
    const mcpClient = new Client({ name: 'tweak-mcp-client', version: '1.0.0' });
    await mcpClient.connect(
      new StreamableHTTPClientTransport(new URL(`${srv.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );

    try {
      const { board } = parseToolJson<{ board: Board }>(
        await mcpClient.callTool({
          name: 'create_board',
          arguments: { name: 'MCP Tweaks Board', tokensCss: ':root { --accent: #3b82f6; }' },
        }),
      );

      const controls: TweakControl[] = [
        {
          id: 'accent',
          label: 'Accent',
          kind: 'color',
          target: { type: 'css-var', name: '--accent' },
          value: '#3b82f6',
          defaultValue: '#3b82f6',
        },
        {
          id: 'density',
          label: 'Density',
          kind: 'select',
          target: { type: 'data-attr', name: 'data-density' },
          options: [
            { label: 'Compact', value: 'compact' },
            { label: 'Comfortable', value: 'comfortable' },
          ],
          value: 'compact',
          defaultValue: 'comfortable',
        },
      ];

      // 1. create_artboard with tweakControls
      const createdRes = await mcpClient.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Hero',
          html: '<main>Hero</main>',
          tweakControls: controls,
          includeScreenshot: false,
        },
      });
      expect(createdRes.isError).not.toBe(true);
      const { artboard } = parseToolJson<{ artboard: Artboard }>(createdRes);
      expect(artboard.tweakControls).toEqual(controls);

      // 2. get_artboard returns tweakControls
      const fetched = parseToolJson<{ artboard: Artboard }>(
        await mcpClient.callTool({
          name: 'get_artboard',
          arguments: { artboardId: artboard.id },
        }),
      );
      expect(fetched.artboard.tweakControls).toEqual(controls);

      // 3. Invalid tweakControls (e.g. data-open-canvas-*) rejects without mutating stored state
      const invalidRes = await mcpClient.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: artboard.id,
          tweakControls: [
            {
              ...controls[1]!,
              target: { type: 'data-attr', name: 'data-open-canvas-layer' },
            },
          ],
          includeScreenshot: false,
        },
      });
      expect(invalidRes.isError).toBe(true);
      const afterInvalid = parseToolJson<{ artboard: Artboard }>(
        await mcpClient.callTool({ name: 'get_artboard', arguments: { artboardId: artboard.id } }),
      );
      expect(afterInvalid.artboard.tweakControls).toEqual(controls);

      // 4. Omitting tweakControls on update_artboard preserves existing controls
      await mcpClient.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: artboard.id,
          tokensCss: ':root { --accent: #10b981; }',
          includeScreenshot: false,
        },
      });
      const afterOmit = parseToolJson<{ artboard: Artboard }>(
        await mcpClient.callTool({ name: 'get_artboard', arguments: { artboardId: artboard.id } }),
      );
      expect(afterOmit.artboard.tweakControls).toEqual(controls);

      // 5. tweakControls-only update_artboard triggers auto-vision capture (and honors includeScreenshot: false)
      expect(capturedHtmls).toHaveLength(0);
      const updatedWithShot = await mcpClient.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: artboard.id,
          tweakControls: controls,
        },
      });
      expect(updatedWithShot.isError).not.toBe(true);
      expect(capturedHtmls).toHaveLength(1);
      expect(capturedHtmls[0]).toContain('data-open-canvas-layer="artboard-tweak-defaults"');
      expect(capturedHtmls[0]).toContain('data-density="compact"');
      expect(
        (updatedWithShot.content as Array<{ type: string }>).some((b) => b.type === 'image'),
      ).toBe(true);

      await mcpClient.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: artboard.id,
          tweakControls: controls,
          includeScreenshot: false,
        },
      });
      expect(capturedHtmls).toHaveLength(1);

      // 6. get_board_feedback projects artboardTweakStates with effective css-var and data-attr values
      const feedback = parseToolJson<{
        artboardTweakStates: Array<{
          artboardId: string;
          title: string;
          controls: Array<{
            id: string;
            label: string;
            target: TweakControlTarget;
            value: string;
            defaultValue: string;
          }>;
        }>;
      }>(
        await mcpClient.callTool({
          name: 'get_board_feedback',
          arguments: { boardId: board.id },
        }),
      );
      expect(feedback.artboardTweakStates).toEqual([
        {
          artboardId: artboard.id,
          title: 'Hero',
          controls: [
            {
              id: 'accent',
              label: 'Accent',
              target: { type: 'css-var', name: '--accent' },
              value: '#10b981',
              defaultValue: '#3b82f6',
            },
            {
              id: 'density',
              label: 'Density',
              target: { type: 'data-attr', name: 'data-density' },
              value: 'compact',
              defaultValue: 'comfortable',
            },
          ],
        },
      ]);

      // 7. export_handoff includes tweakControls on each HandoffArtboard
      const handoff = parseToolJson<HandoffPayload>(
        await mcpClient.callTool({
          name: 'export_handoff',
          arguments: { boardId: board.id },
        }),
      );
      expect(handoff.artboards[0]?.tweakControls).toEqual(controls);

      // 8. Passing null clears tweakControls
      const cleared = parseToolJson<{ artboard: Artboard }>(
        await mcpClient.callTool({
          name: 'update_artboard',
          arguments: {
            artboardId: artboard.id,
            tweakControls: null,
            includeScreenshot: false,
          },
        }),
      );
      expect(cleared.artboard.tweakControls).toEqual([]);
    } finally {
      await mcpClient.close();
      await srv.close();
      rmSync(mcpDir, { recursive: true, force: true });
    }
  }, 30_000);
});
