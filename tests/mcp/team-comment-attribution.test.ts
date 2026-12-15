import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content.find((item) => item.type === 'text')?.text;
  if (!text) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(text) as T;
}

describe('team comment attribution in get_board_feedback', () => {
  const handles: CanvasServerHandle[] = [];
  let tempDir = '';

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('returns member author name and type on open comments', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-mcp-'));
    const handle = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'canvas.db'),
    });
    handles.push(handle);
    const board = await handle.store.createBoard({ name: 'Studio' });
    const artboard = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Hero',
      html: '<main>Hello</main>',
    });
    await handle.store.createComment({
      artboardId: artboard.id,
      selector: '',
      elementSnippet: '',
      xPct: 10,
      yPct: 20,
      body: 'Tighten the hero',
      authorUserId: 'user-1',
      authorName: 'Ada Lovelace',
      authorType: 'member',
    });

    const client = new Client({ name: 'team-comment-mcp', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${handle.url}/mcp`), {
      requestInit: { headers: { Connection: 'close' } },
    });
    await client.connect(transport);
    try {
      const feedback = parseToolJson<{
        openComments: Array<{ authorType: string; authorName: string; authorUserId: string }>;
      }>(
        await client.callTool({
          name: 'board_feedback',
          arguments: { action: 'get', boardId: board.id },
        }),
      );
      expect(feedback.openComments[0]).toMatchObject({
        authorType: 'member',
        authorName: 'Ada Lovelace',
        authorUserId: 'user-1',
        body: 'Tighten the hero',
      });
    } finally {
      await client.close();
    }
  });
});
