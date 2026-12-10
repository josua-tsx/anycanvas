import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { AgentActivityWsMessage, StoreWsMessage } from '../shared/types.js';
import type { AgentActivityTracker } from './agent-activity.js';
import { createDefaultLocalRuntimeConfig, type ServerRuntimeConfig } from './runtime-config.js';
import { validateWsUpgradeRequest } from './security.js';
import type { CanvasStore } from './store/canvas-store.js';

function rejectUpgrade(socket: Duplex, status: number, statusText: string, body: string): void {
  const payload =
    `HTTP/1.1 ${status} ${statusText}\r\n` +
    `Connection: close\r\n` +
    `Content-Type: text/plain; charset=utf-8\r\n` +
    `Content-Length: ${Buffer.byteLength(body)}\r\n` +
    `\r\n` +
    body;
  socket.write(payload);
  socket.destroy();
}

export interface WebSocketServerHandle {
  closeSessionSockets: (sessionId: string) => void;
  close: () => Promise<void>;
}

/**
 * Attaches the `/ws` WebSocket server to an HTTP server and broadcasts CanvasStore
 * change events to connected clients scoped by optional `?boardId=` query param.
 */
export function attachWebSocketServer(
  server: Server,
  store: CanvasStore,
  agentActivity?: AgentActivityTracker,
  runtimeConfig: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
): WebSocketServerHandle {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Map<WebSocket, string | null>();

  const onUpgrade = (req: import('node:http').IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'Not Found', 'Not Found');
      return;
    }

    const validation = validateWsUpgradeRequest(req, runtimeConfig);
    if (!validation.ok) {
      rejectUpgrade(socket, validation.status, 'Forbidden', validation.message);
      return;
    }

    const boardIdParam = url.searchParams.get('boardId');
    const scopedBoardId = boardIdParam && boardIdParam.length > 0 ? boardIdParam : null;

    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.set(ws, scopedBoardId);
      ws.on('close', () => {
        clients.delete(ws);
      });
      ws.on('error', () => {
        clients.delete(ws);
      });
    });
  };

  server.on('upgrade', onUpgrade);

  const unsubscribe = store.subscribe((event) => {
    const message: StoreWsMessage = { type: 'store:event', event };
    const serialized = JSON.stringify(message);
    for (const [ws, subscribedBoardId] of clients) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (subscribedBoardId !== null && subscribedBoardId !== event.boardId) {
        continue;
      }
      ws.send(serialized);
    }
  });

  const unsubscribeActivity = agentActivity
    ? agentActivity.subscribe((activity) => {
        const message: AgentActivityWsMessage = { type: 'agent:activity', activity };
        const serialized = JSON.stringify(message);
        for (const [ws] of clients) {
          if (ws.readyState !== WebSocket.OPEN) {
            continue;
          }
          ws.send(serialized);
        }
      })
    : () => {};

  return {
    closeSessionSockets: (_sessionId: string) => {
      // Session-scoped WebSocket tracking is wired in Slice 3 (AC-4).
    },
    close: async () => {
      unsubscribe();
      unsubscribeActivity();
      server.off('upgrade', onUpgrade);
      for (const ws of clients.keys()) {
        ws.terminate();
      }
      clients.clear();
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
