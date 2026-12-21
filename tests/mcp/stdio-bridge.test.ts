import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveBridgeUrl } from '../../src/mcp/stdio-bridge.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../src/shared/mcp-instructions.js';
import type { Board, HandoffPayload } from '../../src/shared/types.js';

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === 'text')?.text;
  if (!firstText) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(firstText) as T;
}

async function getUnusedPort(): Promise<number> {
  return await new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        rejectPort(new Error('Could not determine ephemeral port'));
        return;
      }
      const port = addr.port;
      srv.close((err) => {
        if (err) rejectPort(err);
        else resolvePort(port);
      });
    });
  });
}

let tempDir = '';
let handle: CanvasServerHandle | undefined;
const bridgeScript = resolve(process.cwd(), 'src/mcp/stdio-bridge.ts');

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-stdio-'));
});

afterEach(async () => {
  if (handle) {
    await handle.close();
    handle = undefined;
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Thin stdio MCP bridge (FR-14, AC-1)', () => {
  it('resolves target URL from --url, OPEN_CANVAS_URL, PORT, and default 4321', () => {
    expect(resolveBridgeUrl([], {})).toBe('http://127.0.0.1:4321/mcp');
    expect(resolveBridgeUrl([], { PORT: '4322' })).toBe('http://127.0.0.1:4322/mcp');
    expect(
      resolveBridgeUrl([], { OPEN_CANVAS_URL: 'http://127.0.0.1:5000/mcp', PORT: '4322' }),
    ).toBe('http://127.0.0.1:5000/mcp');
    expect(
      resolveBridgeUrl(['--url', 'http://localhost:6001/mcp'], {
        OPEN_CANVAS_URL: 'http://127.0.0.1:5000/mcp',
      }),
    ).toBe('http://localhost:6001/mcp');
    expect(resolveBridgeUrl(['--url=http://localhost:6002/mcp'], {})).toBe(
      'http://localhost:6002/mcp',
    );
  });

  it('bridges stdio tool calls end-to-end against the live local HTTP /mcp server', async () => {
    handle = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'canvas.db'),
    });

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', bridgeScript, '--url', `${handle.url}/mcp`],
      stderr: 'pipe',
    });
    const client = new Client({ name: 'test-stdio-client', version: '1.0.0' });
    await client.connect(transport);

    try {
      const instructions = client.getInstructions();
      expect(instructions).toBe(OPEN_CANVAS_MCP_INSTRUCTIONS);
      expect(instructions).toContain('tweakControls');
      expect(instructions).toContain(':root[data-');
      expect(instructions).toContain('artboardTweakStates');
      expect(instructions?.toLowerCase()).toContain('mini-dot');
      expect(instructions).toContain('export_handoff');
      expect(instructions).toContain('tokensCss');
      expect(instructions).toContain('assets');

      const tools = await client.listTools();
      expect(tools.tools).toHaveLength(12);
      expect(tools.tools.map((t) => t.name)).toContain('export_handoff');
      expect(tools.tools.map((t) => t.name)).toContain('organize_board');

      const board = parseToolJson<{ board: Board }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'create', name: 'Stdio Board', designMd: '# Stdio' },
        }),
      ).board;

      const artboard = parseToolJson<{ artboardSummary: { id: string } }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [{ title: 'Hero', html: '<div>Initial</div>' }],
          },
        }),
      ).artboardSummary;

      const comment = await handle.store.createComment({
        artboardId: artboard.id,
        selector: 'div',
        elementSnippet: 'Initial',
        xPct: 10,
        yPct: 10,
        body: 'Make it pop',
      });

      const feedback = parseToolJson<{ openComments: Array<{ id: string }> }>(
        await client.callTool({
          name: 'board_feedback',
          arguments: { action: 'get', boardId: board.id },
        }),
      );
      expect(feedback.openComments.map((c) => c.id)).toEqual([comment.id]);

      await client.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: artboard.id,
          edits: [{ oldText: 'Initial', newText: 'Updated' }],
        },
      });

      await client.callTool({
        name: 'board_feedback',
        arguments: { action: 'resolve', boardId: board.id, commentIds: [comment.id] },
      });

      const handoff = parseToolJson<HandoffPayload>(
        await client.callTool({
          name: 'export_handoff',
          arguments: { boardId: board.id },
        }),
      );
      expect(handoff.artboards[0]?.versionNumber).toBe(2);
      expect(handoff.resolvedComments).toHaveLength(1);

      // Prompts forwarding & upstream McpError preservation over stdio (AC-11)
      const prompts = await client.listPrompts();
      expect(prompts.prompts.map((p) => p.name)).toEqual(
        expect.arrayContaining([
          'design_brief',
          'critique_artboard',
          'compare_with_reference',
          'extract_design_system',
        ]),
      );

      const brief = await client.getPrompt({
        name: 'design_brief',
        arguments: { boardId: board.id, goal: 'Hero screen', variantCount: '2' },
      });
      expect(JSON.stringify(brief.messages)).toContain('Stdio Board');

      let invalidPromptMsg = '';
      try {
        await client.getPrompt({
          name: 'design_brief',
          arguments: { boardId: 'nonexistent-board-id' },
        });
        expect.fail('Expected McpError for unknown boardId');
      } catch (err) {
        invalidPromptMsg = err instanceof Error ? err.message : String(err);
      }
      expect(invalidPromptMsg).toContain('Board not found');
      expect(invalidPromptMsg).not.toContain('Failed to connect to Open Canvas MCP server');

      // inspect_artboard works over stdio with raised 30s timeout and returns <=800px JPEG
      const shot = await client.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: artboard.id },
      });
      expect(shot.isError).not.toBe(true);
      const imgBlock = (shot.content as Array<{ type: string; mimeType?: string }>).find(
        (b) => b.type === 'image',
      );
      expect(imgBlock?.mimeType).toBe('image/jpeg');
    } finally {
      await client.close();
    }
  }, 30_000);

  it('fails fast with an actionable error naming the unreachable URL when the local server is down', async () => {
    const unusedPort = await getUnusedPort();
    const unreachableUrl = `http://127.0.0.1:${unusedPort}/mcp`;

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', bridgeScript, '--url', unreachableUrl],
      stderr: 'pipe',
    });
    const client = new Client({ name: 'test-stdio-down', version: '1.0.0' });
    await client.connect(transport);

    try {
      const start = performance.now();
      let caughtMessage = '';
      try {
        await client.listTools();
        expect.fail('Expected listTools to fail when target server is unreachable');
      } catch (err) {
        caughtMessage = err instanceof Error ? err.message : String(err);
      }
      const elapsed = performance.now() - start;

      expect(elapsed).toBeLessThan(3000);
      expect(caughtMessage).toContain(unreachableUrl);
    } finally {
      await client.close();
    }
  });
});
