import { getRequestListener } from '@hono/node-server';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { DEFAULT_HOST, DEFAULT_PORT } from '../shared/types.js';
import { mountApiRoutes } from './routes.js';
import { mountMcpRoutes } from './mcp.js';
import { createSecurityMiddleware, isAllowedLocalhostHost } from './security.js';
import type { CanvasStore } from './store/canvas-store.js';
import { SqliteCanvasStore } from './store/sqlite-canvas-store.js';
import { mountVendorRoutes } from './vendor.js';
import { attachWebSocketServer } from './ws.js';

export class PortInUseError extends Error {
  readonly code = 'EADDRINUSE';
  readonly port: number;
  readonly host: string;

  constructor(port: number, host: string) {
    super(
      `Port ${port} on ${host} is already in use (EADDRINUSE). Free the port or restart with PORT=${port === DEFAULT_PORT ? DEFAULT_PORT + 1 : port + 1}.`,
    );
    this.name = 'PortInUseError';
    this.port = port;
    this.host = host;
  }
}

/**
 * Resolves the TCP port from an explicit option, `PORT` env var, or default (4321).
 */
export function resolveServerPort(
  explicitPort?: number,
  envPort: string | undefined = process.env.PORT,
): number {
  if (explicitPort !== undefined) {
    if (!Number.isInteger(explicitPort) || explicitPort < 0 || explicitPort > 65535) {
      throw new RangeError(`Invalid port: ${explicitPort}. Expected an integer between 0 and 65535.`);
    }
    return explicitPort;
  }
  if (envPort !== undefined && envPort.trim().length > 0) {
    const trimmed = envPort.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new RangeError(`Invalid PORT environment variable: "${envPort}".`);
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
      throw new RangeError(`Invalid PORT environment variable: "${envPort}" (out of range).`);
    }
    return parsed;
  }
  return DEFAULT_PORT;
}

export interface CreateCanvasAppOptions {
  store: CanvasStore;
  getPort?: () => number;
  mountMcp?: (app: Hono) => void;
}

/**
 * Builds the Hono application with route-aware localhost security middleware,
 * `/vendor/*` CORS assets, `/api/*` REST routes, and optional `/mcp` routes.
 */
export function createCanvasApp(options: CreateCanvasAppOptions): Hono {
  const app = new Hono();
  app.use('*', createSecurityMiddleware());
  mountVendorRoutes(app);
  mountApiRoutes(app, options.store, options.getPort ?? (() => DEFAULT_PORT));
  if (options.mountMcp) {
    options.mountMcp(app);
  } else {
    mountMcpRoutes(app, options.store);
  }
  return app;
}

export interface StartCanvasServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  store?: CanvasStore;
  mountMcp?: (app: Hono) => void;
}

export interface CanvasServerHandle {
  url: string;
  port: number;
  host: string;
  store: CanvasStore;
  close: () => Promise<void>;
}

/**
 * Starts the Local Canvas HTTP + WebSocket server bound to localhost (`127.0.0.1`).
 */
export async function startCanvasServer(
  options: StartCanvasServerOptions = {},
): Promise<CanvasServerHandle> {
  const host = options.host ?? DEFAULT_HOST;
  const requestedPort = resolveServerPort(options.port);
  const ownsStore = options.store === undefined;
  const dbPath = options.dbPath ?? join(homedir(), '.open-canvas', 'canvas.db');
  const store = options.store ?? new SqliteCanvasStore(dbPath);

  let boundPort = requestedPort;
  const app = createCanvasApp({
    store,
    getPort: () => boundPort,
    mountMcp: options.mountMcp,
  });

  const requestListener = getRequestListener(app.fetch);
  const httpServer: Server = createServer((req, res) => {
    if (!isAllowedLocalhostHost(req.headers.host)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden: non-localhost Host');
      return;
    }
    return requestListener(req, res);
  });
  const wsHandle = attachWebSocketServer(httpServer, store);

  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      const onError = (err: NodeJS.ErrnoException) => {
        httpServer.off('listening', onListening);
        if (err.code === 'EADDRINUSE') {
          rejectListen(new PortInUseError(requestedPort, host));
        } else {
          rejectListen(err);
        }
      };
      const onListening = () => {
        httpServer.off('error', onError);
        const addr = httpServer.address();
        if (addr && typeof addr === 'object') {
          boundPort = addr.port;
        }
        resolveListen();
      };
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(requestedPort, host);
    });
  } catch (err) {
    await wsHandle.close();
    if (ownsStore) {
      store.close();
    }
    throw err;
  }

  let closed = false;
  return {
    url: `http://${host}:${boundPort}`,
    port: boundPort,
    host,
    store,
    close: async () => {
      if (closed) {
        return;
      }
      closed = true;
      await wsHandle.close();
      await new Promise<void>((resolveClose, rejectClose) => {
        httpServer.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
      });
      if (ownsStore) {
        store.close();
      }
    },
  };
}
