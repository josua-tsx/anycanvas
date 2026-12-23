import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import {
  type AgentActivityWsMessage,
  type BoardPresenceUser,
  LOCAL_WORKSPACE_ID,
  type PresenceStateWsMessage,
  type StoreChangeEvent,
  type StoreWsMessage,
  type ThumbnailReadyWsMessage,
  type WorkspaceRole,
} from '../shared/types.js';
import type { AgentActivityTracker } from './agent-activity.js';
import type { AssetStore } from './asset-store.js';
import { authenticateWsUpgrade } from './auth-middleware.js';
import type { SqliteAuthStore } from './auth-store.js';
import { SlidingWindowRateLimiter } from './rate-limit.js';
import { createDefaultLocalRuntimeConfig, type ServerRuntimeConfig } from './runtime-config.js';
import { validateWsUpgradeRequest } from './security.js';
import type { CanvasStore } from './store/canvas-store.js';
import type { ThumbnailService } from './thumbnail-service.js';
import type { RuntimeWorkspaceKind } from './workspace-quota.js';
import { buildArtboardPushMessage, loadCommittedArtboardsSync } from './ws-payload.js';

export const WS_MAX_INBOUND_PAYLOAD_BYTES = 16 * 1024;
const PRESENCE_MAX_BYTES = 1024;
const PRESENCE_RATE_WINDOW_MS = 60_000;
/**
 * Per-socket inbound `presence:update` budget. The 20s heartbeat only needs 3/min, but
 * `setPresenceEditing` fires unthrottled on every drag/resize/inspect transition, so the
 * ceiling leaves room for human interaction bursts while still bounding fan-out amplification.
 */
const PRESENCE_MAX_PER_WINDOW = 60;
const DEFAULT_PRESENCE_TIMEOUT_MS = 45_000;
const DEFAULT_PRESENCE_SWEEP_MS = 15_000;

export interface PresenceTiming {
  now?: () => number;
  sweepMs?: number;
  timeoutMs?: number;
}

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

export const WS_CLOSE_REASON_MAX_BYTES = 123;

export function formatMembershipRevokedReason(workspaceName: string): string {
  const full = `Membership revoked:${workspaceName}`;
  let result = '';
  let usedBytes = 0;
  for (const ch of full) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (usedBytes + chBytes > WS_CLOSE_REASON_MAX_BYTES) {
      break;
    }
    result += ch;
    usedBytes += chBytes;
  }
  return result;
}

export interface WebSocketServerHandle {
  closeSessionSockets: (sessionId: string) => void;
  closeSessionsForWorkspaceChange: (sessionIds: readonly string[]) => void;
  closeSessionsForMembershipRevoked: (sessionIds: readonly string[], workspaceName: string) => void;
  close: () => Promise<void>;
}

interface WsClientMeta {
  boardId: string | null;
  workspaceId: string;
  workspaceKind: RuntimeWorkspaceKind;
  sessionId: string | null;
  expiresAtMs: number | null;
  userId: string;
  userName: string | null;
  avatarUrl: string | null;
  role: WorkspaceRole;
  activeBoardId: string | null;
  editingArtboardId: string | null;
  lastPresenceAtMs: number;
  presenceTimedOut: boolean;
}

function messageBytes(data: RawData): Buffer {
  if (typeof data === 'string') {
    return Buffer.from(data);
  }
  if (Buffer.isBuffer(data)) {
    return data;
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return Buffer.from(data);
}

/**
 * Attaches the `/ws` WebSocket server to an HTTP server and broadcasts CanvasStore
 * change events, AgentActivityTracker updates, and team board presence strictly
 * within the caller's workspaceId.
 */
export function attachWebSocketServer(
  server: Server,
  store: CanvasStore,
  agentActivity?: AgentActivityTracker,
  runtimeConfig: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
  authStore?: SqliteAuthStore,
  presenceTiming?: PresenceTiming,
  thumbnailService?: ThumbnailService,
  assetStore?: AssetStore,
): WebSocketServerHandle {
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: WS_MAX_INBOUND_PAYLOAD_BYTES,
  });
  const clients = new Map<WebSocket, WsClientMeta>();
  const now = presenceTiming?.now ?? (() => Date.now());
  const timeoutMs = presenceTiming?.timeoutMs ?? DEFAULT_PRESENCE_TIMEOUT_MS;
  const sweepMs = presenceTiming?.sweepMs ?? DEFAULT_PRESENCE_SWEEP_MS;
  const presenceLimiter = new SlidingWindowRateLimiter({
    windowMs: PRESENCE_RATE_WINDOW_MS,
    now,
  });

  const visibleOnBoard = (meta: WsClientMeta, workspaceId: string, boardId: string): boolean => {
    const nowMs = now();
    return (
      meta.workspaceId === workspaceId &&
      meta.activeBoardId === boardId &&
      !meta.presenceTimedOut &&
      meta.lastPresenceAtMs > 0 &&
      nowMs - meta.lastPresenceAtMs < timeoutMs
    );
  };

  const presenceUsers = (workspaceId: string, boardId: string): BoardPresenceUser[] => {
    const grouped = new Map<string, WsClientMeta[]>();
    for (const [ws, meta] of clients) {
      if (ws.readyState !== WebSocket.OPEN || !visibleOnBoard(meta, workspaceId, boardId)) {
        continue;
      }
      const list = grouped.get(meta.userId) ?? [];
      list.push(meta);
      grouped.set(meta.userId, list);
    }
    const users: BoardPresenceUser[] = [];
    for (const [userId, metas] of grouped) {
      const latest = metas.reduce((left, right) =>
        left.lastPresenceAtMs >= right.lastPresenceAtMs ? left : right,
      );
      const editingMetas = metas.filter((meta) => meta.editingArtboardId !== null);
      const editingSource =
        editingMetas.length === 0
          ? null
          : editingMetas.reduce((left, right) =>
              left.lastPresenceAtMs >= right.lastPresenceAtMs ? left : right,
            );
      users.push({
        userId,
        name: latest.userName ?? '',
        avatarUrl: latest.avatarUrl,
        role: latest.role,
        editingArtboardId: editingSource?.editingArtboardId ?? null,
      });
    }
    users.sort((left, right) => left.userId.localeCompare(right.userId));
    return users;
  };

  const broadcastPresence = (workspaceId: string, boardId: string): void => {
    const message: PresenceStateWsMessage = {
      type: 'presence:state',
      boardId,
      users: presenceUsers(workspaceId, boardId),
    };
    const serialized = JSON.stringify(message);
    for (const [ws, meta] of clients) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (meta.workspaceId !== workspaceId || meta.activeBoardId !== boardId) {
        continue;
      }
      if (!ensureClientSessionActive(ws, meta)) {
        continue;
      }
      ws.send(serialized);
    }
  };

  const releaseClient = (ws: WebSocket): void => {
    const meta = clients.get(ws);
    if (!meta) {
      return;
    }
    clients.delete(ws);
    if (meta.activeBoardId && !meta.presenceTimedOut) {
      broadcastPresence(meta.workspaceId, meta.activeBoardId);
    }
  };

  const disconnectClient = (ws: WebSocket, code: number, reason: string): void => {
    const meta = clients.get(ws);
    if (!meta) {
      return;
    }
    clients.delete(ws);
    const boardId = meta.activeBoardId;
    const workspaceId = meta.workspaceId;
    const announce = boardId !== null && !meta.presenceTimedOut;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(code, reason);
    }
    if (announce && boardId) {
      broadcastPresence(workspaceId, boardId);
    }
  };

  const ensureClientSessionActive = (ws: WebSocket, meta: WsClientMeta): boolean => {
    if (runtimeConfig.mode !== 'cloud' || !meta.sessionId || meta.expiresAtMs === null) {
      return true;
    }
    const nowMs = authStore?.nowMs() ?? Date.now();
    if (nowMs < meta.expiresAtMs) {
      return true;
    }
    const session = authStore?.getSessionById(meta.sessionId) ?? null;
    if (!session) {
      disconnectClient(ws, 4401, 'Session expired');
      return false;
    }
    const refreshedExpiresMs = Date.parse(session.expiresAt);
    if (Number.isNaN(refreshedExpiresMs) || refreshedExpiresMs <= nowMs) {
      disconnectClient(ws, 4401, 'Session expired');
      return false;
    }
    meta.expiresAtMs = refreshedExpiresMs;
    return true;
  };

  const handlePresenceUpdate = async (
    ws: WebSocket,
    meta: WsClientMeta,
    raw: Buffer,
  ): Promise<void> => {
    if (raw.byteLength > PRESENCE_MAX_BYTES) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') {
      return;
    }
    const body = parsed as {
      type?: unknown;
      boardId?: unknown;
      editingArtboardId?: unknown;
    };
    if (body.type !== 'presence:update') {
      return;
    }
    if (runtimeConfig.mode !== 'cloud' || meta.workspaceKind !== 'team') {
      return;
    }
    const presenceKey = meta.sessionId ?? meta.userId;
    if (!presenceLimiter.consume(`presence:${presenceKey}`, PRESENCE_MAX_PER_WINDOW).allowed) {
      return;
    }
    if (!(body.boardId === null || typeof body.boardId === 'string')) {
      return;
    }
    if (typeof body.boardId === 'string' && body.boardId.length === 0) {
      return;
    }
    const boardId = body.boardId;
    let editingArtboardId: string | null = null;
    if (typeof body.editingArtboardId === 'string' && body.editingArtboardId.length > 0) {
      editingArtboardId = body.editingArtboardId;
    }
    if (meta.role === 'viewer') {
      editingArtboardId = null;
    }
    if (boardId !== null) {
      const ownerWorkspaceId = await store.getBoardWorkspaceId(boardId);
      if (ownerWorkspaceId !== meta.workspaceId) {
        return;
      }
    }
    if (!clients.has(ws)) {
      return;
    }

    const nowMs = now();
    const previousBoardId = meta.activeBoardId;
    const before =
      previousBoardId === null
        ? ''
        : JSON.stringify(presenceUsers(meta.workspaceId, previousBoardId));
    meta.activeBoardId = boardId;
    meta.editingArtboardId = editingArtboardId;
    meta.lastPresenceAtMs = nowMs;
    meta.presenceTimedOut = false;
    if (previousBoardId && previousBoardId !== boardId) {
      broadcastPresence(meta.workspaceId, previousBoardId);
    }
    if (boardId === null) {
      return;
    }
    const after = JSON.stringify(presenceUsers(meta.workspaceId, boardId));
    if (previousBoardId !== boardId || before !== after) {
      broadcastPresence(meta.workspaceId, boardId);
      return;
    }
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'presence:state',
          boardId,
          users: presenceUsers(meta.workspaceId, boardId),
        } satisfies PresenceStateWsMessage),
      );
    }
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
        workspaceKind: principal.workspaceKind,
        sessionId: principal.sessionId ?? null,
        expiresAtMs: expiresAtMs !== null && !Number.isNaN(expiresAtMs) ? expiresAtMs : null,
        userId: principal.userId,
        userName: principal.userName,
        avatarUrl: principal.avatarUrl,
        role: principal.workspaceRole,
        activeBoardId: null,
        editingArtboardId: null,
        lastPresenceAtMs: 0,
        presenceTimedOut: false,
      };

      wss.handleUpgrade(req, socket, head, (ws) => {
        clients.set(ws, meta);
        let presenceInFlight = false;
        ws.on('message', (data) => {
          // Drop rather than queue: an unbounded promise chain lets one socket bank work.
          if (presenceInFlight) {
            return;
          }
          const raw = messageBytes(data);
          presenceInFlight = true;
          void handlePresenceUpdate(ws, meta, raw)
            .catch(() => {})
            .finally(() => {
              presenceInFlight = false;
            });
        });
        ws.on('close', () => {
          releaseClient(ws);
        });
        ws.on('error', () => {
          releaseClient(ws);
        });
      });
    })().catch(() => {
      if (!socket.destroyed) {
        rejectUpgrade(socket, 500, 'Internal Server Error', 'Internal Server Error');
      }
    });
  };

  server.on('upgrade', onUpgrade);

  const pruneStalePresence = (): void => {
    const nowMs = now();
    const dirty = new Map<string, { workspaceId: string; boardId: string }>();
    for (const meta of clients.values()) {
      if (!meta.activeBoardId || meta.presenceTimedOut || meta.lastPresenceAtMs <= 0) {
        continue;
      }
      if (nowMs - meta.lastPresenceAtMs < timeoutMs) {
        continue;
      }
      meta.presenceTimedOut = true;
      dirty.set(`${meta.workspaceId}\0${meta.activeBoardId}`, {
        workspaceId: meta.workspaceId,
        boardId: meta.activeBoardId,
      });
    }
    for (const target of dirty.values()) {
      broadcastPresence(target.workspaceId, target.boardId);
    }
  };

  const sweepTimer = setInterval(pruneStalePresence, sweepMs);
  sweepTimer.unref?.();

  interface PendingArtboardGroup {
    workspaceId: string;
    boardId: string;
    byEntityId: Map<string, StoreChangeEvent>;
  }
  const pendingArtboardEvents = new Map<string, PendingArtboardGroup>();
  let flushScheduled = false;
  let serverClosed = false;

  const hasMatchingClient = (workspaceId: string, boardId: string): boolean => {
    for (const [ws, meta] of clients) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (meta.workspaceId !== workspaceId) {
        continue;
      }
      if (meta.boardId !== null && meta.boardId !== boardId) {
        continue;
      }
      return true;
    }
    return false;
  };

  const sendToBoardClients = (workspaceId: string, boardId: string, serialized: string): void => {
    for (const [ws, meta] of clients) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (meta.workspaceId !== workspaceId) {
        continue;
      }
      if (meta.boardId !== null && meta.boardId !== boardId) {
        continue;
      }
      if (!ensureClientSessionActive(ws, meta)) {
        continue;
      }
      ws.send(serialized);
    }
  };

  const flushArtboardGroup = (groupKey: string): void => {
    const group = pendingArtboardEvents.get(groupKey);
    if (!group) {
      return;
    }
    pendingArtboardEvents.delete(groupKey);
    if (serverClosed || group.byEntityId.size === 0) {
      return;
    }
    if (!hasMatchingClient(group.workspaceId, group.boardId)) {
      return;
    }
    const events = Array.from(group.byEntityId.values());
    const artboardsById = loadCommittedArtboardsSync(
      store,
      assetStore,
      group.boardId,
      events.map((ev) => ev.entityId),
    );
    const message = buildArtboardPushMessage(events, artboardsById);
    sendToBoardClients(group.workspaceId, group.boardId, JSON.stringify(message));
  };

  const flushAllPendingArtboards = (): void => {
    flushScheduled = false;
    if (serverClosed || pendingArtboardEvents.size === 0) {
      pendingArtboardEvents.clear();
      return;
    }
    const keys = Array.from(pendingArtboardEvents.keys());
    for (const key of keys) {
      flushArtboardGroup(key);
    }
  };

  const unsubscribe = store.subscribe((event) => {
    const eventWorkspaceId = event.workspaceId ?? LOCAL_WORKSPACE_ID;
    const groupKey = `${eventWorkspaceId}\0${event.boardId}`;

    if (event.type === 'artboard:changed') {
      if (!hasMatchingClient(eventWorkspaceId, event.boardId)) {
        return;
      }
      let group = pendingArtboardEvents.get(groupKey);
      if (!group) {
        group = { workspaceId: eventWorkspaceId, boardId: event.boardId, byEntityId: new Map() };
        pendingArtboardEvents.set(groupKey, group);
      }
      group.byEntityId.set(event.entityId, event);
      if (!flushScheduled) {
        flushScheduled = true;
        queueMicrotask(flushAllPendingArtboards);
      }
      return;
    }

    if (event.type === 'artboard:deleted') {
      const group = pendingArtboardEvents.get(groupKey);
      if (group) {
        group.byEntityId.delete(event.entityId);
        if (group.byEntityId.size === 0) {
          pendingArtboardEvents.delete(groupKey);
        }
      }
    } else if (event.type === 'board:deleted') {
      pendingArtboardEvents.delete(groupKey);
    } else if (
      event.type === 'artboard:layout' ||
      event.type === 'flow:changed' ||
      event.type === 'flow-start:changed'
    ) {
      flushArtboardGroup(groupKey);
    }

    const message: StoreWsMessage = { type: 'store:event', event };
    sendToBoardClients(eventWorkspaceId, event.boardId, JSON.stringify(message));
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

  const unsubscribeThumbnails = thumbnailService
    ? thumbnailService.subscribeReady((msg: ThumbnailReadyWsMessage, workspaceId: string) => {
        const serialized = JSON.stringify(msg);
        for (const [ws, meta] of clients) {
          if (ws.readyState !== WebSocket.OPEN) {
            continue;
          }
          if (meta.workspaceId !== workspaceId) {
            continue;
          }
          if (meta.boardId !== null && meta.boardId !== msg.boardId) {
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
          disconnectClient(ws, 4401, 'Session revoked');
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
          disconnectClient(ws, 4409, 'Workspace changed');
        }
      }
    },
    closeSessionsForMembershipRevoked: (sessionIds: readonly string[], workspaceName: string) => {
      if (sessionIds.length === 0) {
        return;
      }
      const ids = new Set(sessionIds);
      const reason = formatMembershipRevokedReason(workspaceName);
      for (const [ws, meta] of clients) {
        if (meta.sessionId !== null && ids.has(meta.sessionId)) {
          disconnectClient(ws, 4403, reason);
        }
      }
    },
    close: async () => {
      serverClosed = true;
      pendingArtboardEvents.clear();
      clearInterval(sweepTimer);
      unsubscribe();
      unsubscribeActivity();
      unsubscribeThumbnails();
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
