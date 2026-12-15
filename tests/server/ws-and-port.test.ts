import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  type CanvasServerHandle,
  PortInUseError,
  resolveServerPort,
  startCanvasServer,
} from '../../src/server/server.js';
import { DEFAULT_PORT, type StoreWsMessage, type WsServerMessage } from '../../src/shared/types.js';

function connectWs(
  port: number,
  boardId?: string,
): Promise<{ ws: WebSocket; messages: WsServerMessage[] }> {
  const query = boardId ? `?boardId=${encodeURIComponent(boardId)}` : '';
  const url = `ws://127.0.0.1:${port}/ws${query}`;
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

async function waitForCount(messages: WsServerMessage[], expectedCount: number): Promise<number> {
  const start = performance.now();
  while (messages.length < expectedCount) {
    if (performance.now() - start > 1000) {
      throw new Error(
        `Timed out waiting for ${expectedCount} WS messages (got ${messages.length})`,
      );
    }
    await new Promise((r) => setTimeout(r, 5));
  }
  return performance.now() - start;
}

let tempDir = '';
const handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-ws-'));
});

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) {
      await h.close();
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe('WebSocket live sync & port handling (FR-5, NFR-Perf-WS, NFR-Port)', () => {
  it('broadcasts store changes over WebSocket scoped by boardId in < 250ms', async () => {
    const handle = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'canvas.db'),
    });
    handles.push(handle);

    const boardA = await handle.store.createBoard({ name: 'Board A' });
    const boardB = await handle.store.createBoard({ name: 'Board B' });

    const clientA1 = await connectWs(handle.port, boardA.id);
    const clientA2 = await connectWs(handle.port, boardA.id);
    const clientB = await connectWs(handle.port, boardB.id);
    const globalClient = await connectWs(handle.port);

    try {
      const artboardA = await handle.store.createArtboard({
        boardId: boardA.id,
        title: 'Hero',
        html: '<div>v1</div>',
      });

      const [tA1, tA2, tGlobal1] = await Promise.all([
        waitForCount(clientA1.messages, 1),
        waitForCount(clientA2.messages, 1),
        waitForCount(globalClient.messages, 1),
      ]);
      expect(tA1).toBeLessThan(250);
      expect(tA2).toBeLessThan(250);
      expect(tGlobal1).toBeLessThan(250);
      expect((clientA1.messages[0] as StoreWsMessage | undefined)?.event.type).toBe(
        'artboard:changed',
      );
      expect((clientA1.messages[0] as StoreWsMessage | undefined)?.event.entityId).toBe(
        artboardA.id,
      );
      expect(clientB.messages).toHaveLength(0);

      await handle.store.updateArtboard(artboardA.id, { html: '<div>v2</div>' });
      const [uA1, uA2] = await Promise.all([
        waitForCount(clientA1.messages, 2),
        waitForCount(clientA2.messages, 2),
      ]);
      expect(uA1).toBeLessThan(250);
      expect(uA2).toBeLessThan(250);
      expect(clientB.messages).toHaveLength(0);

      await handle.store.deleteArtboard(artboardA.id);
      await Promise.all([
        waitForCount(clientA1.messages, 3),
        waitForCount(clientA2.messages, 3),
        waitForCount(globalClient.messages, 3),
      ]);
      expect((clientA1.messages[2] as StoreWsMessage | undefined)?.event.type).toBe(
        'artboard:deleted',
      );
      expect(clientB.messages).toHaveLength(0);

      await handle.store.createArtboard({
        boardId: boardB.id,
        title: 'B Frame',
        html: '<div>B</div>',
      });
      await Promise.all([
        waitForCount(clientB.messages, 1),
        waitForCount(globalClient.messages, 4),
      ]);
      expect(clientA1.messages).toHaveLength(3);
    } finally {
      clientA1.ws.close();
      clientA2.ws.close();
      clientB.ws.close();
      globalClient.ws.close();
    }
  });

  it('resolves PORT defaults/overrides, rejects invalid ports, and surfaces actionable EADDRINUSE errors (NFR-Port)', async () => {
    expect(resolveServerPort(undefined, undefined)).toBe(DEFAULT_PORT);
    expect(resolveServerPort(undefined, '4322')).toBe(4322);
    expect(resolveServerPort(4500, '4322')).toBe(4500);
    expect(() => resolveServerPort(undefined, 'not-a-number')).toThrow();
    expect(() => resolveServerPort(undefined, '70000')).toThrow();

    const first = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'first.db'),
    });
    handles.push(first);

    let caught: unknown;
    try {
      const conflict = await startCanvasServer({
        port: first.port,
        dbPath: join(tempDir, 'second.db'),
      });
      handles.push(conflict);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(PortInUseError);
    const portErr = caught as PortInUseError;
    expect(portErr.code).toBe('EADDRINUSE');
    expect(portErr.port).toBe(first.port);
    expect(portErr.message).toContain('PORT=');

    const prevPort = process.env.PORT;
    process.env.PORT = '0';
    try {
      const envStarted = await startCanvasServer({
        dbPath: join(tempDir, 'env.db'),
      });
      handles.push(envStarted);
      expect(envStarted.port).not.toBe(first.port);

      const health = await fetch(`${envStarted.url}/api/health`);
      expect(health.status).toBe(200);
      const body = (await health.json()) as { status: string; port: number };
      expect(body.status).toBe('ok');
      expect(body.port).toBe(envStarted.port);
    } finally {
      if (prevPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = prevPort;
      }
    }
  });

  it('broadcasts agent:activity WS frames to connected clients on MCP tool start and finish', async () => {
    const server = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'activity-ws.db'),
    });
    handles.push(server);

    const conn = await connectWs(server.port);
    const client = new Client({ name: 'ws-activity-client', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
        requestInit: { headers: { Connection: 'close' } },
      }),
    );
    try {
      await client.callTool({ name: 'boards', arguments: { action: 'list' } });
      await waitForCount(conn.messages, 2);
      const activityMsgs = conn.messages.filter(
        (m): m is Extract<WsServerMessage, { type: 'agent:activity' }> =>
          m.type === 'agent:activity',
      );
      expect(
        activityMsgs.some(
          (m) => m.activity.status === 'creating' && m.activity.toolName === 'boards',
        ),
      ).toBe(true);
      expect(activityMsgs.at(-1)?.activity.status).toBe('creating');
      expect(activityMsgs.at(-1)?.activity.activeCount).toBe(0);
    } finally {
      await client.close();
      conn.ws.close();
    }
  });

  it('broadcasts artboard:layout WS delta with exact layout coordinates (AC-4)', async () => {
    const server = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'layout-ws.db'),
    });
    handles.push(server);

    const board = await server.store.createBoard({ name: 'WS Layout' });
    const artboard = await server.store.createArtboard({
      boardId: board.id,
      title: 'Frame',
      html: '<div>Frame</div>',
    });

    const conn = await connectWs(server.port, board.id);
    try {
      const moved = await server.store.updateArtboardLayout(artboard.id, {
        x: 500,
        y: 250,
        width: 390,
        height: 844,
        viewportPreset: 'mobile',
      });
      await waitForCount(conn.messages, 1);
      const msg = conn.messages[0] as StoreWsMessage;
      expect(msg.type).toBe('store:event');
      expect(msg.event).toMatchObject({
        type: 'artboard:layout',
        boardId: board.id,
        entityId: artboard.id,
        layout: {
          x: 500,
          y: 250,
          width: 390,
          height: 844,
          viewportPreset: 'mobile',
          updatedAt: moved.updatedAt,
        },
      });
    } finally {
      conn.ws.close();
    }
  });
});
