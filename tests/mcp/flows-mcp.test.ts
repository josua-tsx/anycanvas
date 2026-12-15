import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Board, Flow, HandoffPayload } from '../../src/shared/types.js';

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

describe('MCP manage_flows, update_board & feedback/handoff (AC-6, AC-8, AC-9)', () => {
  it('creates, lists, updates, deletes flows via manage_flows and surfaces them in get_board_feedback and export_handoff', async () => {
    const { board } = parseToolJson<{ board: Board }>(
      await client.callTool({ name: 'boards', arguments: { action: 'create', name: 'MCP Flows' } }),
    );
    const { artboardSummary: a1 } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'Home', html: '<button data-flow="next">Next</button>' }],
        },
      }),
    );
    const { artboardSummary: a2 } = parseToolJson<{ artboardSummary: { id: string } }>(
      await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'Settings', html: '<div>Settings</div>' }],
        },
      }),
    );

    const { board: pinned } = parseToolJson<{ board: Board }>(
      await client.callTool({
        name: 'boards',
        arguments: { action: 'update', boardId: board.id, prototypeStartArtboardId: a1.id },
      }),
    );
    expect(pinned.prototypeStartArtboardId).toBe(a1.id);

    const { flow: created } = parseToolJson<{ flow: Flow }>(
      await client.callTool({
        name: 'manage_flows',
        arguments: {
          action: 'create',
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
      name: 'manage_flows',
      arguments: {
        action: 'create',
        boardId: board.id,
        fromArtboardId: a1.id,
        toArtboardId: a1.id,
      },
    });
    expect(badRes.isError).toBe(true);

    // Missing required flowId on update returns VALIDATION_ERROR
    const missingFlowId = await client.callTool({
      name: 'manage_flows',
      arguments: { action: 'update', label: 'No ID' },
    });
    expect(missingFlowId.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(missingFlowId).code).toBe('VALIDATION_ERROR');

    const { flows: listed } = parseToolJson<{ flows: Flow[] }>(
      await client.callTool({
        name: 'manage_flows',
        arguments: { action: 'list', boardId: board.id },
      }),
    );
    expect(listed.map((f) => f.id)).toEqual([created.id]);

    const { flow: updated } = parseToolJson<{ flow: Flow }>(
      await client.callTool({
        name: 'manage_flows',
        arguments: {
          action: 'update',
          flowId: created.id,
          transition: 'instant',
          label: 'Settings',
        },
      }),
    );
    expect(updated.transition).toBe('instant');
    expect(updated.label).toBe('Settings');

    await fetch(`${handle.url}/api/boards/${board.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: handle.url },
      body: JSON.stringify({
        title: 'Design Rationale',
        body: 'Keep header minimal',
        x: 100,
        y: 100,
        color: 'sky',
      }),
    });

    const feedbackDefault = parseToolJson<{
      prototypeStartArtboardId: string | null;
      flows?: Flow[];
      notes: Array<{ id: string; title: string; body: string; color: string; updatedAt: string }>;
    }>(
      await client.callTool({
        name: 'board_feedback',
        arguments: { action: 'get', boardId: board.id },
      }),
    );
    expect(feedbackDefault.prototypeStartArtboardId).toBe(a1.id);
    expect(feedbackDefault.flows).toBeUndefined();
    expect(feedbackDefault.notes).toHaveLength(1);
    expect(feedbackDefault.notes[0]).toMatchObject({
      title: 'Design Rationale',
      body: 'Keep header minimal',
      color: 'sky',
    });

    const feedbackWithFlows = parseToolJson<{
      prototypeStartArtboardId: string | null;
      flows: Flow[];
    }>(
      await client.callTool({
        name: 'board_feedback',
        arguments: { action: 'get', boardId: board.id, includeFlows: true },
      }),
    );
    expect(feedbackWithFlows.prototypeStartArtboardId).toBe(a1.id);
    expect(feedbackWithFlows.flows.map((f) => f.id)).toEqual([created.id]);

    const handoff = parseToolJson<HandoffPayload>(
      await client.callTool({ name: 'export_handoff', arguments: { boardId: board.id } }),
    );
    expect(handoff.board.prototypeStartArtboardId).toBe(a1.id);
    expect(handoff.flows.map((f) => f.id)).toEqual([created.id]);

    const delRes = parseToolJson<{ deleted: boolean }>(
      await client.callTool({
        name: 'manage_flows',
        arguments: { action: 'delete', flowId: created.id },
      }),
    );
    expect(delRes.deleted).toBe(true);
  });
});
