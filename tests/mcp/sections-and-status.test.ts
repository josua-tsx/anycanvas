import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  return JSON.parse(first!) as T;
}

describe('MCP boards(get) status filtering and artboard status (AC-1)', () => {
  it('creates screens via create_artboards, filters by status on boards(get), and updates status', async () => {
    const store = new SqliteCanvasStore(':memory:');
    const server = createCanvasMcpServer({ store });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'status-mcp-test', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);

    try {
      const { board } = parseJson<{ board: { id: string; designSkillId: string } }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'create', name: 'Status Board' },
        }),
      );
      expect(board.designSkillId).toBe('neutral');

      const a1Res = parseJson<{
        artboardSummary: { id: string; status: string };
      }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              {
                title: 'Login',
                html: '<main>Login</main>',
                status: 'decided',
                idempotencyKey: 'login-v1',
              },
            ],
          },
        }),
      );
      expect(a1Res.artboardSummary.status).toBe('decided');

      const a1Retry = parseJson<{ artboardSummary: { id: string } }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              {
                title: 'Login Retry',
                html: '<main>Retry</main>',
                idempotencyKey: 'login-v1',
              },
            ],
          },
        }),
      );
      expect(a1Retry.artboardSummary.id).toBe(a1Res.artboardSummary.id);

      const draftRes = parseJson<{ artboardSummary: { id: string } }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [{ title: 'Signup', html: '<main>Signup</main>' }],
          },
        }),
      );

      const listed = parseJson<{
        designSkillId: string;
        flowCount: number;
        artboards: Array<{ id: string; status: string }>;
      }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'get', boardId: board.id },
        }),
      );
      expect(listed.designSkillId).toBe('neutral');
      expect(listed.flowCount).toBe(0);
      expect(listed.artboards).toHaveLength(2);

      const decided = parseJson<{ artboards: Array<{ id: string; status: string }> }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'get', boardId: board.id, status: 'decided' },
        }),
      );
      expect(decided.artboards.map((a) => a.id)).toEqual([a1Res.artboardSummary.id]);

      const badStatusList = await client.callTool({
        name: 'boards',
        arguments: { action: 'get', boardId: board.id, status: 'invalid' },
      });
      expect(badStatusList.isError).toBe(true);
      expect(parseJson<{ code: string }>(badStatusList).code).toBe('VALIDATION_ERROR');

      const updatedStatus = parseJson<{ artboardSummary: { id: string; status: string } }>(
        await client.callTool({
          name: 'update_artboard',
          arguments: { artboardId: draftRes.artboardSummary.id, status: 'decided' },
        }),
      );
      expect(updatedStatus.artboardSummary.status).toBe('decided');

      const badStatusCreate = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'BadStatus', html: '<main>Bad</main>', status: 'approved' }],
        },
      });
      expect(badStatusCreate.isError).toBe(true);
      expect(parseJson<{ code: string }>(badStatusCreate).code).toBe('VALIDATION_ERROR');
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });
});
