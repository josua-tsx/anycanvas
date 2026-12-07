import type { WsServerMessage } from '../../shared/types.js';

export interface CanvasWsOptions {
  onMessage: (message: WsServerMessage) => void;
  onReconnect?: () => void;
}

/**
 * Connects to `/ws` with exponential backoff reconnection on unexpected close.
 */
export function connectCanvasWs(options: CanvasWsOptions): () => void {
  let closedByCaller = false;
  let ws: WebSocket | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;
  let hasConnectedOnce = false;

  const connect = () => {
    if (closedByCaller) {
      return;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      const wasReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      attempt = 0;
      if (wasReconnect) {
        options.onReconnect?.();
      }
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as WsServerMessage;
        if (parsed && (parsed.type === 'store:event' || parsed.type === 'agent:activity')) {
          options.onMessage(parsed);
        }
      } catch {
        // Ignore malformed messages.
      }
    };

    ws.onclose = () => {
      if (closedByCaller) {
        return;
      }
      const delayMs = Math.min(1000 * 2 ** attempt, 10_000);
      attempt += 1;
      retryTimer = window.setTimeout(connect, delayMs);
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (ws) {
      ws.close();
      ws = null;
    }
  };
}
