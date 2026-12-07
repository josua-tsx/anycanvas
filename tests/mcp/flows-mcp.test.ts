import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board, Flow, HandoffPayload } from '../../src/shared/types.js';

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === 'text')?.text;
  if (!firstText) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(firstText) as T;
}

let tempDir = '';
let handle: CanvasServerHandle;
let client: Client;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-flows-mcp-'));
  handle = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });
  client = new Client({ name: 'test-flows-mcp', version: '1.0.0' });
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

describe('MCP flow tools, set_prototype_start_artboard & feedback/handoff (AC-6, AC-8)', () => {
  it('creates, lists, updates, deletes flows and surfaces them in get_board_feedback and export_handoff', async () => {
    const { board } = parseToolJson<{ board: Board }>(
      await client.callTool({ name: 'create_board', arguments: { name: 'MCP Flows' } }),
    );
    const { artboard: a1 } = parseToolJson<{ artboard: Artboard }>(
      await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Home',
          html: '<button data-flow="next">Next</button>',
          includeScreenshot: false,
        },
      }),
    );
    const { artboard: a2 } = parseToolJson<{ artboard: Artboard }>(
      await client.callTool({
        name: 'create_artboard',
        arguments: {
          boardId: board.id,
          title: 'Settings',
          html: '<div>Settings</div>',
          includeScreenshot: false,
        },
      }),
    );

    const { board: pinned } = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'set_prototype_start_artboard',
        arguments: { boardId: board.id, artboardId: a1.id },
      }),
    );
    expect(pinned.prototypeStartArtboardId).toBe(a1.id);

    const { flow: created } = parseToolJson<{ flow: Flow }>(
      await client.callTool({
        name: 'create_flow',
        arguments: {
          boardId: board.id,
          fromArtboardId: a1.id,
          toArtboardId: a2.id,
          triggerSelector: '[data-flow="next"]',
          label: 'Open Settings',
          transition: 'slide-left',
        },
      }),
    );
    expect(created.label).toBe('Open Settings');

    // Self-loop returns MCP error
    const badRes = await client.callTool({
      name: 'create_flow',
      arguments: {
        boardId: board.id,
        fromArtboardId: a1.id,
        toArtboardId: a1.id,
      },
    });
    expect(badRes.isError).toBe(true);

    const { flows: listed } = parseToolJson<{ flows: Flow[] }>(
      await client.callTool({ name: 'list_flows', arguments: { boardId: board.id } }),
    );
    expect(listed.map((f) => f.id)).toEqual([created.id]);

    const { flow: updated } = parseToolJson<{ flow: Flow }>(
      await client.callTool({
        name: 'update_flow',
        arguments: { flowId: created.id, transition: 'instant', label: 'Settings' },
      }),
    );
    expect(updated.transition).toBe('instant');
    expect(updated.label).toBe('Settings');

    const feedback = parseToolJson<{
      prototypeStartArtboardId: string | null;
      flows: Flow[];
    }>(await client.callTool({ name: 'get_board_feedback', arguments: { boardId: board.id } }));
    expect(feedback.prototypeStartArtboardId).toBe(a1.id);
    expect(feedback.flows.map((f) => f.id)).toEqual([created.id]);

    const handoff = parseToolJson<HandoffPayload>(
      await client.callTool({ name: 'export_handoff', arguments: { boardId: board.id } }),
    );
    expect(handoff.board.prototypeStartArtboardId).toBe(a1.id);
    expect(handoff.flows.map((f) => f.id)).toEqual([created.id]);

    const delRes = parseToolJson<{ deleted: boolean }>(
      await client.callTool({ name: 'delete_flow', arguments: { flowId: created.id } }),
    );
    expect(delRes.deleted).toBe(true);
  });
});
