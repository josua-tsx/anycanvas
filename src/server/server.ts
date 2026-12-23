import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import { matchSpaRoute } from '../shared/routes.js';
import { DEFAULT_HOST, DEFAULT_PORT, type RuntimeMode } from '../shared/types.js';
import { isVerifiedAdminUser } from './admin-auth.js';
import { AgentActivityTracker } from './agent-activity.js';
import { type AssetGcSweeperHandle, startAssetGcSweeper } from './asset-gc.js';
import type { AssetStore } from './asset-store.js';
import { mountAssetRoutes } from './assets.js';
import { createAdminApiMiddleware, createApiAuthMiddleware } from './auth-middleware.js';
import { SqliteAuthStore } from './auth-store.js';
import { createCompressionMiddleware } from './compression.js';
import { type GuestSweeperHandle, startGuestSweeper } from './guest-sweeper.js';
import { mountMcpRoutes } from './mcp.js';
import {
  mountAuthRoutes,
  type OAuthEndpointsConfig,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
} from './oauth.js';
import {
  createApiWriteRateLimitMiddleware,
  createAuthRateLimitMiddleware,
  SlidingWindowRateLimiter,
} from './rate-limit.js';
import { mountApiRoutes } from './routes.js';
import {
  createDefaultLocalRuntimeConfig,
  parseRuntimeConfig,
  type ServerRuntimeConfig,
} from './runtime-config.js';
import { createDefaultAssetStore } from './s3-asset-store.js';
import { createDefaultScreenshotRenderer, type ScreenshotRenderer } from './screenshot-renderer.js';
import {
  createSecurityMiddleware,
  isAllowedRequestHost,
  isCloudHealthLoopbackEligible,
} from './security.js';
import type { CanvasStore } from './store/canvas-store.js';
import { SqliteCanvasStore } from './store/sqlite-canvas-store.js';
import {
  configureTailwindCompilerPool,
  prewarmTailwindCompiler,
  shutdownTailwindCompilerPool,
} from './tailwind-compiler.js';

let activeServerHandles = 0;

import { ThumbnailService } from './thumbnail-service.js';
import { mountVendorRoutes } from './vendor.js';
import { VisionPriorityGate, wrapInteractiveScreenshotRenderer } from './vision-priority-gate.js';
import { attachWebSocketServer, type PresenceTiming } from './ws.js';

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
      throw new RangeError(
        `Invalid port: ${explicitPort}. Expected an integer between 0 and 65535.`,
      );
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
  authStore?: SqliteAuthStore;
  oauthEndpoints?: OAuthEndpointsConfig;
  guestIpLimiter?: SlidingWindowRateLimiter;
  seedGuestBoard?: (store: CanvasStore, workspaceId: string) => Promise<unknown>;
  onSessionRevoked?: (sessionId: string) => void;
  onWorkspaceSessionsChanged?: (sessionIds: readonly string[]) => void;
  onWorkspaceMembersRevoked?: (sessionIds: readonly string[], workspaceName: string) => void;
  assetsDir?: string;
  clientDir?: string;
  assetStore?: AssetStore;
  screenshotRenderer?: ScreenshotRenderer;
  thumbnailService?: ThumbnailService;
  rateLimiter?: SlidingWindowRateLimiter;
  feedbackRateLimiter?: SlidingWindowRateLimiter;
  billingRateLimiter?: SlidingWindowRateLimiter;
  agentActivity?: AgentActivityTracker;
  getPort?: () => number;
  getBaseUrl?: () => string;
  mountMcp?: (app: Hono) => void;
  runtimeConfig?: ServerRuntimeConfig;
}

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function findClientDistDir(): string {
  let current = resolve(import.meta.dirname);
  while (true) {
    if (existsSync(join(current, 'package.json'))) {
      return join(current, 'dist', 'client');
    }
    const parent = dirname(current);
    if (parent === current) {
      return join(process.cwd(), 'dist', 'client');
    }
    current = parent;
  }
}

function isVerifiedAdminRequest(
  cookieHeader: string | undefined,
  runtimeConfig: ServerRuntimeConfig,
  authStore?: SqliteAuthStore,
): boolean {
  if (runtimeConfig.mode !== 'cloud' || !authStore) {
    return false;
  }
  const cookies = parseCookieHeader(cookieHeader);
  const sessionToken = cookies[SESSION_COOKIE_NAME] ?? '';
  if (!sessionToken) {
    return false;
  }
  const verified = authStore.verifySession(sessionToken, {
    readOnly: true,
    proEmails: runtimeConfig.plans.proEmails,
  });
  if (!verified || verified.workspace.kind === 'guest') {
    return false;
  }
  return isVerifiedAdminUser(authStore, verified.user.id, runtimeConfig.adminEmails);
}

function mountStaticClientRoutes(
  app: Hono,
  options: { runtimeConfig: ServerRuntimeConfig; authStore?: SqliteAuthStore; clientDir?: string },
): void {
  const clientDir = resolve(options.clientDir ?? findClientDistDir());
  const clientDirPrefix = clientDir.endsWith(sep) ? clientDir : `${clientDir}${sep}`;

  app.get('*', (c, next) => {
    const reqPath = c.req.path;
    if (
      reqPath === '/api' ||
      reqPath.startsWith('/api/') ||
      reqPath === '/auth' ||
      reqPath.startsWith('/auth/') ||
      reqPath === '/mcp' ||
      reqPath.startsWith('/mcp/') ||
      reqPath === '/vendor' ||
      reqPath.startsWith('/vendor/') ||
      reqPath === '/oc-assets' ||
      reqPath.startsWith('/oc-assets/') ||
      reqPath === '/ws'
    ) {
      return next();
    }

    if (!existsSync(clientDir)) {
      return next();
    }

    const indexFile = join(clientDir, 'index.html');
    const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const candidate = resolve(clientDir, rel);
    let targetFile: string | null = null;
    let isStaticAsset = false;

    if (
      !reqPath.endsWith('/') &&
      candidate.startsWith(clientDirPrefix) &&
      candidate !== indexFile &&
      rel.toLowerCase() !== 'index.html' &&
      existsSync(candidate)
    ) {
      try {
        if (statSync(candidate).isFile()) {
          targetFile = candidate;
          isStaticAsset = true;
        }
      } catch {
        targetFile = null;
      }
    }

    if (isStaticAsset && targetFile) {
      const content = readFileSync(targetFile);
      const mime =
        STATIC_MIME_TYPES[extname(targetFile).toLowerCase()] ?? 'application/octet-stream';
      const cacheControl = reqPath.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600';
      return new Response(new Uint8Array(content), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Length': String(content.byteLength),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': cacheControl,
        },
      });
    }

    if (!existsSync(indexFile)) {
      return next();
    }

    const content = readFileSync(indexFile);
    const route = matchSpaRoute(reqPath, { isCloud: options.runtimeConfig.mode === 'cloud' });
    const baseHeaders: Record<string, string> = {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(content.byteLength),
      'X-Content-Type-Options': 'nosniff',
    };

    if (route.kind === 'admin') {
      const isAdmin = isVerifiedAdminRequest(
        c.req.header('cookie'),
        options.runtimeConfig,
        options.authStore,
      );
      if (isAdmin) {
        return new Response(new Uint8Array(content), {
          status: 200,
          headers: {
            ...baseHeaders,
            'X-Robots-Tag': 'noindex, nofollow, noarchive',
            'Cache-Control': 'private, no-store',
          },
        });
      }
      return new Response(new Uint8Array(content), {
        status: 404,
        headers: {
          ...baseHeaders,
          'X-Robots-Tag': 'noindex, nofollow',
          'Cache-Control': 'private, no-store',
        },
      });
    }

    if (route.kind === 'not-found') {
      return new Response(new Uint8Array(content), {
        status: 404,
        headers: {
          ...baseHeaders,
          'X-Robots-Tag': 'noindex, nofollow',
          'Cache-Control': 'private, no-store',
        },
      });
    }

    return new Response(new Uint8Array(content), {
      status: 200,
      headers: {
        ...baseHeaders,
        'Cache-Control': 'no-cache',
      },
    });
  });
}

/**
 * Builds the Hono application with route-aware localhost security middleware,
 * `/vendor/*` CORS assets, `/api/*` REST routes, optional `/mcp` routes, and SPA static fallback.
 */
export function createCanvasApp(options: CreateCanvasAppOptions): Hono {
  const app = new Hono();
  const assetsDir = options.assetsDir ?? join(homedir(), '.open-canvas', 'assets');
  const getPort = options.getPort ?? (() => DEFAULT_PORT);
  const runtimeConfig =
    options.runtimeConfig ?? createDefaultLocalRuntimeConfig({ port: options.getPort?.() });
  if (runtimeConfig.mode === 'cloud' && options.authStore) {
    options.authStore.reconcileAllWorkspacePlans(runtimeConfig.plans.proEmails);
  }
  const assetStore = options.assetStore ?? createDefaultAssetStore(runtimeConfig, assetsDir);
  const rawScreenshotRenderer =
    options.screenshotRenderer ?? createDefaultScreenshotRenderer(runtimeConfig);
  const agentActivity = options.agentActivity ?? new AgentActivityTracker();
  const rateLimiter = options.rateLimiter ?? new SlidingWindowRateLimiter();
  const feedbackRateLimiter =
    options.feedbackRateLimiter ?? new SlidingWindowRateLimiter({ windowMs: 15 * 60_000 });
  const billingRateLimiter =
    options.billingRateLimiter ?? new SlidingWindowRateLimiter({ windowMs: 3_600_000 });
  const guestIpLimiter =
    options.guestIpLimiter ?? new SlidingWindowRateLimiter({ windowMs: 3_600_000 });
  const getBaseUrl = options.getBaseUrl ?? (() => `http://${DEFAULT_HOST}:${getPort()}`);
  const shouldCreateThumbnailService =
    options.thumbnailService === undefined && options.store instanceof SqliteCanvasStore;
  const localGate = shouldCreateThumbnailService ? new VisionPriorityGate() : undefined;
  const screenshotRenderer = localGate
    ? wrapInteractiveScreenshotRenderer(rawScreenshotRenderer, localGate)
    : rawScreenshotRenderer;
  const thumbnailService =
    options.thumbnailService ??
    (shouldCreateThumbnailService
      ? new ThumbnailService({
          store: options.store,
          assetStore,
          screenshotRenderer: rawScreenshotRenderer,
          visionPriorityGate: localGate,
          runtimeConfig,
          authStore: options.authStore,
          rateLimiter,
          getBaseUrl,
        })
      : undefined);
  app.use('*', createSecurityMiddleware(runtimeConfig));
  app.use('*', createCompressionMiddleware());
  app.use('/auth/*', createAuthRateLimitMiddleware(runtimeConfig, rateLimiter));
  app.use('/api/*', createApiAuthMiddleware(runtimeConfig, options.authStore));
  app.use('/api/admin', createAdminApiMiddleware(runtimeConfig, options.authStore));
  app.use('/api/admin/*', createAdminApiMiddleware(runtimeConfig, options.authStore));
  app.use('/api/*', createApiWriteRateLimitMiddleware(runtimeConfig, rateLimiter));
  mountVendorRoutes(app, runtimeConfig);
  mountAssetRoutes(app, assetStore);
  mountAuthRoutes(app, {
    runtimeConfig,
    authStore: options.authStore,
    store: options.store,
    guestIpLimiter,
    seedGuestBoard: options.seedGuestBoard,
    oauthEndpoints: options.oauthEndpoints,
    onSessionRevoked: options.onSessionRevoked,
  });
  mountApiRoutes(
    app,
    options.store,
    getPort,
    assetsDir,
    assetStore,
    screenshotRenderer,
    agentActivity,
    runtimeConfig,
    options.authStore,
    options.onWorkspaceSessionsChanged,
    rateLimiter,
    options.onWorkspaceMembersRevoked,
    thumbnailService,
    feedbackRateLimiter,
    billingRateLimiter,
  );
  if (options.mountMcp) {
    options.mountMcp(app);
  } else {
    mountMcpRoutes(app, {
      store: options.store,
      authStore: options.authStore,
      rateLimiter,
      assetStore,
      screenshotRenderer,
      thumbnailService,
      agentActivity,
      getBaseUrl,
      runtimeConfig,
    });
  }
  mountStaticClientRoutes(app, {
    runtimeConfig,
    authStore: options.authStore,
    clientDir: options.clientDir,
  });
  return app;
}

export interface StartCanvasServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  assetsDir?: string;
  store?: CanvasStore;
  authStore?: SqliteAuthStore;
  oauthEndpoints?: OAuthEndpointsConfig;
  guestIpLimiter?: SlidingWindowRateLimiter;
  feedbackRateLimiter?: SlidingWindowRateLimiter;
  billingRateLimiter?: SlidingWindowRateLimiter;
  seedGuestBoard?: (store: CanvasStore, workspaceId: string) => Promise<unknown>;
  assetStore?: AssetStore;
  screenshotRenderer?: ScreenshotRenderer;
  mountMcp?: (app: Hono) => void;
  runtimeConfig?: ServerRuntimeConfig;
  env?: NodeJS.ProcessEnv;
  presenceTiming?: PresenceTiming;
}

export interface CanvasServerHandle {
  url: string;
  port: number;
  host: string;
  mode: RuntimeMode;
  runtimeConfig: ServerRuntimeConfig;
  store: CanvasStore;
  authStore: SqliteAuthStore;
  agentActivity: AgentActivityTracker;
  thumbnailService: ThumbnailService;
  guestSweeper?: GuestSweeperHandle;
  assetGcSweeper?: AssetGcSweeperHandle;
  close: () => Promise<void>;
}

/**
 * Starts the Open Canvas HTTP + WebSocket server in local or cloud mode.
 */
export async function startCanvasServer(
  options: StartCanvasServerOptions = {},
): Promise<CanvasServerHandle> {
  const runtimeConfig =
    options.runtimeConfig ??
    parseRuntimeConfig(options.env ?? process.env, {
      port: options.port,
      host: options.host,
      dbPath: options.dbPath,
    });
  configureTailwindCompilerPool({ workerCount: runtimeConfig.tailwindWorkers });
  activeServerHandles += 1;
  let releasedPool = false;
  const releaseTailwindPool = async (): Promise<void> => {
    if (releasedPool) {
      return;
    }
    releasedPool = true;
    activeServerHandles = Math.max(0, activeServerHandles - 1);
    if (activeServerHandles === 0) {
      await shutdownTailwindCompilerPool();
    }
  };
  const host = options.host ?? runtimeConfig.host;
  const requestedPort =
    options.port !== undefined ? resolveServerPort(options.port) : runtimeConfig.port;
  const ownsStore = options.store === undefined;
  const ownsAuthStore = options.authStore === undefined;
  const dbPath = options.dbPath ?? runtimeConfig.dbPath;
  const assetsDir = options.assetsDir ?? join(dirname(dbPath), 'assets');
  const store = options.store ?? new SqliteCanvasStore(dbPath);
  const authStore = options.authStore ?? new SqliteAuthStore(dbPath);
  const assetStore = options.assetStore ?? createDefaultAssetStore(runtimeConfig, assetsDir);
  const screenshotRenderer =
    options.screenshotRenderer ?? createDefaultScreenshotRenderer(runtimeConfig);
  const visionPriorityGate = new VisionPriorityGate();
  const interactiveScreenshotRenderer = wrapInteractiveScreenshotRenderer(
    screenshotRenderer,
    visionPriorityGate,
  );
  const agentActivity = new AgentActivityTracker();
  const rateLimiter = new SlidingWindowRateLimiter();
  let boundPort = requestedPort;
  const getBaseUrl = () => runtimeConfig.publicOrigin ?? `http://${host}:${boundPort}`;
  const thumbnailService = new ThumbnailService({
    store,
    assetStore,
    screenshotRenderer,
    visionPriorityGate,
    runtimeConfig,
    authStore,
    rateLimiter,
    getBaseUrl,
  });

  let wsHandle: ReturnType<typeof attachWebSocketServer> | null = null;
  const app = createCanvasApp({
    store,
    authStore,
    oauthEndpoints: options.oauthEndpoints,
    guestIpLimiter: options.guestIpLimiter,
    feedbackRateLimiter: options.feedbackRateLimiter,
    billingRateLimiter: options.billingRateLimiter,
    seedGuestBoard: options.seedGuestBoard,
    onSessionRevoked: (sessionId) => wsHandle?.closeSessionSockets(sessionId),
    onWorkspaceSessionsChanged: (sessionIds) =>
      wsHandle?.closeSessionsForWorkspaceChange(sessionIds),
    onWorkspaceMembersRevoked: (sessionIds, workspaceName) =>
      wsHandle?.closeSessionsForMembershipRevoked(sessionIds, workspaceName),
    assetsDir,
    assetStore,
    screenshotRenderer: interactiveScreenshotRenderer,
    thumbnailService,
    rateLimiter,
    agentActivity,
    getPort: () => boundPort,
    getBaseUrl,
    mountMcp: options.mountMcp,
    runtimeConfig,
  });

  const requestListener = getRequestListener(app.fetch);
  const httpServer: Server = createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    if (
      !isAllowedRequestHost(runtimeConfig, req.headers.host, {
        allowLoopback: isCloudHealthLoopbackEligible(runtimeConfig, method, pathname),
      })
    ) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden: disallowed Host');
      return;
    }
    return requestListener(req, res);
  });
  wsHandle = attachWebSocketServer(
    httpServer,
    store,
    agentActivity,
    runtimeConfig,
    authStore,
    options.presenceTiming,
    thumbnailService,
    assetStore,
  );
  const guestSweeper =
    runtimeConfig.mode === 'cloud'
      ? startGuestSweeper({
          authStore,
          onSessionRevoked: (sessionId) => wsHandle?.closeSessionSockets(sessionId),
        })
      : undefined;
  const assetGcSweeper =
    runtimeConfig.mode === 'cloud'
      ? startAssetGcSweeper({
          authStore,
          assetStore,
          intervalMs: runtimeConfig.assetGc.intervalMs,
          orphanGraceMs: runtimeConfig.assetGc.orphanGraceMs,
        })
      : undefined;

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
    thumbnailService.dispose();
    assetGcSweeper?.stop();
    guestSweeper?.stop();
    await wsHandle.close();
    await screenshotRenderer.close().catch(() => {});
    if (ownsAuthStore) {
      authStore.close();
    }
    if (ownsStore) {
      store.close();
    }
    await releaseTailwindPool();
    throw err;
  }

  // Non-blocking warm-up so the first MCP screen compile doesn't pay cold Tailwind init cost.
  void prewarmTailwindCompiler();

  let closed = false;
  return {
    url: `http://${host}:${boundPort}`,
    port: boundPort,
    host,
    mode: runtimeConfig.mode,
    runtimeConfig,
    store,
    authStore,
    agentActivity,
    thumbnailService,
    guestSweeper,
    assetGcSweeper,
    close: async () => {
      if (closed) {
        return;
      }
      closed = true;
      thumbnailService.dispose();
      assetGcSweeper?.stop();
      guestSweeper?.stop();
      agentActivity.dispose();
      await wsHandle.close();
      await screenshotRenderer.close().catch(() => {});
      await new Promise<void>((resolveClose, rejectClose) => {
        httpServer.close((err) => {
          if (err) rejectClose(err);
          else resolveClose();
        });
        // Close lingering HTTP keep-alive sockets (e.g. from test clients) so shutdown never stalls.
        httpServer.closeAllConnections?.();
      });
      if (ownsAuthStore) {
        authStore.close();
      }
      if (ownsStore) {
        store.close();
      }
      await releaseTailwindPool();
    },
  };
}
