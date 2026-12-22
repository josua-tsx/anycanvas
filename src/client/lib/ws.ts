import type { WsServerMessage } from '../../shared/types.js';

export type WsConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface CanvasWsOptions {
  onMessage: (message: WsServerMessage) => void;
  onOpen?: (isReconnect: boolean) => void;
  onReconnect?: () => void;
  onStatusChange?: (status: WsConnectionStatus) => void;
  cloudMode?: boolean;
  onUnauthorized?: () => void;
  onWorkspaceChanged?: () => void;
  onMembershipRevoked?: (workspaceName: string) => void;
}

export interface CanvasWsHandle {
  close: () => void;
  send: (payload: unknown) => void;
  reconnect: () => void;
}

/**
 * Connects to `/ws` with exponential backoff reconnection on unexpected close.
 */
export function connectCanvasWs(options: CanvasWsOptions): CanvasWsHandle {
  let closedByCaller = false;
  let ws: WebSocket | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;
  let hasConnectedOnce = false;
  let pendingPayload: string | null = null;

  const connect = () => {
    if (closedByCaller) {
      return;
    }
    options.onStatusChange?.('connecting');
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      const wasReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      attempt = 0;
      options.onStatusChange?.('connected');
      options.onOpen?.(wasReconnect);
      if (wasReconnect) {
        options.onReconnect?.();
      }
      if (pendingPayload && ws?.readyState === WebSocket.OPEN) {
        ws.send(pendingPayload);
      }
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as WsServerMessage;
        if (
          parsed &&
          (parsed.type === 'store:event' ||
            parsed.type === 'artboards:batch' ||
            parsed.type === 'agent:activity' ||
            parsed.type === 'presence:state' ||
            parsed.type === 'thumbnail:ready')
        ) {
          options.onMessage(parsed);
        }
      } catch {
        // Ignore malformed messages.
      }
    };

    ws.onclose = (event) => {
      if (closedByCaller) {
        return;
      }
      options.onStatusChange?.('disconnected');
      if (event.code === 4401) {
        closedByCaller = true;
        options.onUnauthorized?.();
        return;
      }
      if (event.code === 4403) {
        const prefix = 'Membership revoked:';
        const workspaceName = event.reason.startsWith(prefix)
          ? event.reason.slice(prefix.length).trim()
          : '';
        options.onMembershipRevoked?.(workspaceName);
        options.onWorkspaceChanged?.();
        return;
      }
      if (event.code === 4409) {
        options.onWorkspaceChanged?.();
      }
      const scheduleReconnect = () => {
        if (closedByCaller) {
          return;
        }
        const delayMs = event.code === 4409 ? 50 : Math.min(1000 * 2 ** attempt, 10_000);
        attempt += 1;
        retryTimer = window.setTimeout(connect, delayMs);
      };
      if (options.cloudMode && event.code === 1006) {
        void fetch('/api/auth/me')
          .then((res) => {
            if (res.status === 401) {
              closedByCaller = true;
              options.onUnauthorized?.();
              return;
            }
            scheduleReconnect();
          })
          .catch(() => {
            scheduleReconnect();
          });
        return;
      }
      scheduleReconnect();
    };
  };

  const handleForceDrop = () => {
    if (closedByCaller) {
      return;
    }
    if (ws) {
      ws.close();
    }
  };
  window.addEventListener('oc:force-ws-drop', handleForceDrop);

  connect();

  return {
    close: () => {
      closedByCaller = true;
      window.removeEventListener('oc:force-ws-drop', handleForceDrop);
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (ws) {
        ws.close();
        ws = null;
      }
    },
    send: (payload) => {
      pendingPayload = JSON.stringify(payload);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(pendingPayload);
      }
    },
    reconnect: () => {
      if (closedByCaller) {
        return;
      }
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (ws && ws.readyState !== WebSocket.CLOSED) {
        ws.onclose = null;
        ws.close();
      }
      attempt = 0;
      connect();
    },
  };
}
