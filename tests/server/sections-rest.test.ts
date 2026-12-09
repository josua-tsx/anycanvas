import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type {
  Board,
  BoardSection,
  StoreWsMessage,
  WsServerMessage,
} from '../../src/shared/types.js';

function connectWs(
  port: number,
  boardId: string,
): Promise<{ ws: WebSocket; messages: WsServerMessage[] }> {
  const url = `ws://127.0.0.1:${port}/ws?boardId=${encodeURIComponent(boardId)}`;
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

describe('Sections REST API & WebSocket sync', () => {
  let tempDir = '';
  let server: CanvasServerHandle | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = '';
    }
  });

  it('creates, lists, updates, and deletes sections with Origin enforcement, idempotency, validation, and WS sync', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-sections-rest-'));
    server = await startCanvasServer({ port: 0, dbPath: join(tempDir, 'canvas.db') });

    const b1Res = await fetch(`${server.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Sections REST A' }),
    });
    const { board: boardA } = (await b1Res.json()) as { board: Board };

    const b2Res = await fetch(`${server.url}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ name: 'Sections REST B' }),
    });
    const { board: boardB } = (await b2Res.json()) as { board: Board };

    // Origin check blocks cross-origin POST
    const badOrigin = await fetch(`${server.url}/api/boards/${boardA.id}/sections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ title: 'Evil', x: 10, y: 20 }),
    });
    expect(badOrigin.status).toBe(403);

    const wsA = await connectWs(server.port, boardA.id);
    const wsB = await connectWs(server.port, boardB.id);

    try {
      // Create with explicit id (idempotent migration support)
      const createRes = await fetch(`${server.url}/api/boards/${boardA.id}/sections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({
          id: 'legacy-sec-1',
          title: 'Spec A',
          x: 40,
          y: 80,
          width: 680,
          height: 540,
          color: '#0369a1',
        }),
      });
      expect(createRes.status).toBe(201);
      const { section } = (await createRes.json()) as { section: BoardSection };
      expect(section.id).toBe('legacy-sec-1');
      expect(section.title).toBe('Spec A');
      expect(section.color).toBe('#0369a1');

      await waitForCount(wsA.messages, 1);
      expect((wsA.messages[0] as StoreWsMessage).event.type).toBe('section:created');
      expect((wsA.messages[0] as StoreWsMessage).event.entityId).toBe(section.id);
      expect(wsB.messages).toHaveLength(0);

      // Idempotent retry with same id does not duplicate or emit a second WS event
      const retryRes = await fetch(`${server.url}/api/boards/${boardA.id}/sections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({
          id: 'legacy-sec-1',
          title: 'Spec A Retry',
          x: 999,
          y: 999,
        }),
      });
      expect(retryRes.status).toBe(201);
      const retryJson = (await retryRes.json()) as { section: BoardSection };
      expect(retryJson.section).toEqual(section);

      const listRes = await fetch(`${server.url}/api/boards/${boardA.id}/sections`);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { sections: BoardSection[] };
      expect(listJson.sections).toHaveLength(1);
      expect(wsA.messages).toHaveLength(1);

      // Update
      const patchRes = await fetch(`${server.url}/api/sections/${section.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Spec A Renamed', width: 720, height: 600 }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as { section: BoardSection };
      expect(patched.section.title).toBe('Spec A Renamed');
      expect(patched.section.width).toBe(720);
      expect(patched.section.height).toBe(600);

      await waitForCount(wsA.messages, 2);
      expect((wsA.messages[1] as StoreWsMessage).event.type).toBe('section:updated');
      expect(wsB.messages).toHaveLength(0);

      // Validation & Not Found errors
      const emptyTitleRes = await fetch(`${server.url}/api/boards/${boardA.id}/sections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: '   ', x: 0, y: 0 }),
      });
      expect(emptyTitleRes.status).toBe(400);

      const smallDimRes = await fetch(`${server.url}/api/sections/${section.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ width: 200, height: 150 }),
      });
      expect(smallDimRes.status).toBe(400);

      const missingBoardList = await fetch(`${server.url}/api/boards/missing-board/sections`);
      expect(missingBoardList.status).toBe(404);

      const missingBoardCreate = await fetch(`${server.url}/api/boards/missing-board/sections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'No Board', x: 0, y: 0 }),
      });
      expect(missingBoardCreate.status).toBe(404);

      const missingSectionPatch = await fetch(`${server.url}/api/sections/missing-section`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Nope' }),
      });
      expect(missingSectionPatch.status).toBe(404);

      const missingSectionDel = await fetch(`${server.url}/api/sections/missing-section`, {
        method: 'DELETE',
        headers: { Origin: server.url },
      });
      expect(missingSectionDel.status).toBe(404);

      // Delete
      const delRes = await fetch(`${server.url}/api/sections/${section.id}`, {
        method: 'DELETE',
        headers: { Origin: server.url },
      });
      expect(delRes.status).toBe(200);
      expect(await delRes.json()).toEqual({ deleted: true });

      await waitForCount(wsA.messages, 3);
      expect((wsA.messages[2] as StoreWsMessage).event.type).toBe('section:deleted');
      expect(wsB.messages).toHaveLength(0);

      const afterList = (await (
        await fetch(`${server.url}/api/boards/${boardA.id}/sections`)
      ).json()) as {
        sections: BoardSection[];
      };
      expect(afterList.sections).toHaveLength(0);
    } finally {
      wsA.ws.close();
      wsB.ws.close();
    }
  });
});
