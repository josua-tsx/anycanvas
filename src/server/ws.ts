import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  type AgentActivityWsMessage,
  LOCAL_WORKSPACE_ID,
  type StoreWsMessage,
} from '../shared/types.js';
import type { AgentActivityTracker } from './agent-activity.js';
import { authenticateWsUpgrade } from './auth-middleware.js';
import type { SqliteAuthStore } from './auth-store.js';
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
  closeSessionsForWorkspaceChange: (sessionIds: readonly string[]) => void;
  close: () => Promise<void>;
}

interface WsClientMeta {
  boardId: string | null;
  workspaceId: string;
  sessionId: string | null;
  expiresAtMs: number | null;
}

/**
 * Attaches the `/ws` WebSocket server to an HTTP server and broadcasts CanvasStore
 * change events and AgentActivityTracker updates strictly within the caller's workspaceId.
 */
export function attachWebSocketServer(
  server: Server,
  store: CanvasStore,
  agentActivity?: AgentActivityTracker,
  runtimeConfig: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
  authStore?: SqliteAuthStore,
): WebSocketServerHandle {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Map<WebSocket, WsClientMeta>();

  const ensureClientSessionActive = (ws: WebSocket, meta: WsClientMeta): boolean => {
    if (runtimeConfig.mode !== 'cloud' || !meta.sessionId || meta.expiresAtMs === null) {
      return true;
    }
    const now = authStore?.nowMs() ?? Date.now();
    if (now < meta.expiresAtMs) {
      return true;
    }
    const session = authStore?.getSessionById(meta.sessionId) ?? null;
    if (!session) {
      ws.close(4401, 'Session expired');
      clients.delete(ws);
      return false;
    }
    const refreshedExpiresMs = Date.parse(session.expiresAt);
    if (Number.isNaN(refreshedExpiresMs) || refreshedExpiresMs <= now) {
      ws.close(4401, 'Session expired');
      clients.delete(ws);
      return false;
    }
    meta.expiresAtMs = refreshedExpiresMs;
    return true;
  };

  const onUpgrade = (req: import('node:http').IncomingMessage, socket: Duplex, head: Buffer) => {
    void (async () => {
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

      const authResult = authenticateWsUpgrade(req, runtimeConfig, authStore);
      if (!authResult.ok) {
        rejectUpgrade(socket, authResult.status, 'Unauthorized', authResult.message);
        return;
      }

      const boardIdParam = url.searchParams.get('boardId');
      const scopedBoardId = boardIdParam && boardIdParam.length > 0 ? boardIdParam : null;
      const { principal } = authResult;

      if (runtimeConfig.mode === 'cloud' && scopedBoardId !== null) {
        const ownerWorkspaceId = await store.getBoardWorkspaceId(scopedBoardId);
        if (ownerWorkspaceId !== principal.workspaceId) {
          rejectUpgrade(socket, 404, 'Not Found', 'Board not found');
          return;
        }
      }

      const expiresAtMs = principal.expiresAt ? Date.parse(principal.expiresAt) : null;
      const meta: WsClientMeta = {
        boardId: scopedBoardId,
        workspaceId: principal.workspaceId,
        sessionId: principal.sessionId ?? null,
        expiresAtMs: expiresAtMs !== null && !Number.isNaN(expiresAtMs) ? expiresAtMs : null,
      };

      wss.handleUpgrade(req, socket, head, (ws) => {
        clients.set(ws, meta);
        ws.on('close', () => {
          clients.delete(ws);
        });
        ws.on('error', () => {
          clients.delete(ws);
        });
      });
    })().catch(() => {
      if (!socket.destroyed) {
        rejectUpgrade(socket, 500, 'Internal Server Error', 'Internal Server Error');
      }
    });
  };

  server.on('upgrade', onUpgrade);

  const unsubscribe = store.subscribe((event) => {
    const eventWorkspaceId = event.workspaceId ?? LOCAL_WORKSPACE_ID;
    const message: StoreWsMessage = { type: 'store:event', event };
    const serialized = JSON.stringify(message);
    for (const [ws, meta] of clients) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (meta.workspaceId !== eventWorkspaceId) {
        continue;
      }
      if (meta.boardId !== null && meta.boardId !== event.boardId) {
        continue;
      }
      if (!ensureClientSessionActive(ws, meta)) {
        continue;
      }
      ws.send(serialized);
    }
  });

  const unsubscribeActivity = agentActivity
    ? agentActivity.subscribe((activity, workspaceId) => {
        const message: AgentActivityWsMessage = { type: 'agent:activity', activity };
        const serialized = JSON.stringify(message);
        for (const [ws, meta] of clients) {
          if (ws.readyState !== WebSocket.OPEN) {
            continue;
          }
          if (meta.workspaceId !== workspaceId) {
            continue;
          }
          if (!ensureClientSessionActive(ws, meta)) {
            continue;
          }
          ws.send(serialized);
        }
      })
    : () => {};

  return {
    closeSessionSockets: (sessionId: string) => {
      for (const [ws, meta] of clients) {
        if (meta.sessionId === sessionId) {
          clients.delete(ws);
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(4401, 'Session revoked');
          }
        }
      }
    },
    closeSessionsForWorkspaceChange: (sessionIds: readonly string[]) => {
      if (sessionIds.length === 0) {
        return;
      }
      const ids = new Set(sessionIds);
      for (const [ws, meta] of clients) {
        if (meta.sessionId !== null && ids.has(meta.sessionId)) {
          clients.delete(ws);
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(4409, 'Workspace changed');
          }
        }
      }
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
