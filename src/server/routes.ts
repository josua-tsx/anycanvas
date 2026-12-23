import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from 'hono';
import type { AgentActivityTracker } from './agent-activity.js';
import { type AssetStore, LocalDiskAssetStore } from './asset-store.js';
import { getRequestPrincipal } from './auth-middleware.js';
import type { SqliteAuthStore } from './auth-store.js';
import type { SlidingWindowRateLimiter } from './rate-limit.js';
import { mountAdminTeamAccessRoutes } from './routes/admin-team-access.js';
import { mountArtboardRoutes } from './routes/artboards.js';
import { mountAssetRoutes } from './routes/assets.js';
import { mountBillingRoutes } from './routes/billing.js';
import { mountBoardRoutes } from './routes/boards.js';
import type { ApiRouteDeps } from './routes/context.js';
import { mountFeedbackRoutes } from './routes/feedback.js';
import { mountFlowRoutes } from './routes/flows.js';
import { mountPageRoutes } from './routes/pages.js';
import { mountShareRoutes } from './routes/shares.js';
import { mountSupportFeedbackRoutes } from './routes/support-feedback.js';
import { mountThumbnailRoutes } from './routes/thumbnails.js';
import { mountWorkspaceMemberRoutes } from './routes/workspace-members.js';
import { mountWorkspaceRoutes } from './routes/workspaces.js';
import {
  createDefaultLocalRuntimeConfig,
  type ServerRuntimeConfig,
  toPublicRuntimeConfig,
} from './runtime-config.js';
import { createDefaultScreenshotRenderer, type ScreenshotRenderer } from './screenshot-renderer.js';
import type { CanvasStore } from './store/canvas-store.js';
import type { ThumbnailService } from './thumbnail-service.js';

/**
 * Mounts REST API routes under `/api/*`.
 */
export function mountApiRoutes(
  app: Hono,
  store: CanvasStore,
  getPort: () => number,
  assetsDir: string = join(homedir(), '.open-canvas', 'assets'),
  assetStore: AssetStore = new LocalDiskAssetStore(assetsDir),
  screenshotRenderer?: ScreenshotRenderer,
  agentActivity?: AgentActivityTracker,
  runtimeConfig: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
  authStore?: SqliteAuthStore,
  onWorkspaceSessionsChanged?: (sessionIds: readonly string[]) => void,
  rateLimiter?: SlidingWindowRateLimiter,
  onWorkspaceMembersRevoked?: (sessionIds: readonly string[], workspaceName: string) => void,
  thumbnailService?: ThumbnailService,
  feedbackRateLimiter?: SlidingWindowRateLimiter,
  billingRateLimiter?: SlidingWindowRateLimiter,
): void {
  const deps: ApiRouteDeps = {
    store,
    getPort,
    assetsDir,
    assetStore,
    screenshotRenderer: screenshotRenderer ?? createDefaultScreenshotRenderer(runtimeConfig),
    thumbnailService,
    agentActivity,
    runtimeConfig,
    authStore,
    rateLimiter,
    feedbackRateLimiter,
    billingRateLimiter,
    startedAt: new Date().toISOString(),
    onWorkspaceSessionsChanged,
    onWorkspaceMembersRevoked,
  };

  app.get('/api/runtime', (c) => {
    return c.json(toPublicRuntimeConfig(runtimeConfig));
  });

  app.get('/api/health', async (c) => {
    try {
      await store.ping();
      return c.json({
        status: 'ok',
        mode: runtimeConfig.mode,
        port: getPort(),
        startedAt: deps.startedAt,
      });
    } catch {
      return c.json(
        { status: 'error', code: 'DATABASE_UNAVAILABLE', mode: runtimeConfig.mode },
        503,
      );
    }
  });

  app.get('/api/agent-activity', (c) => {
    const { workspaceId } = getRequestPrincipal(c);
    return c.json({
      activity: agentActivity?.getSnapshot(workspaceId) ?? {
        status: 'idle',
        activeCount: 0,
        sessionCount: 0,
        sessionStartedAt: null,
        agentName: null,
        toolName: null,
        boardId: null,
        artboardId: null,
        lastActiveAt: null,
        lastError: null,
        recentEvents: [],
      },
    });
  });

  mountBoardRoutes(app, deps);
  mountPageRoutes(app, deps);
  mountArtboardRoutes(app, deps);
  mountFeedbackRoutes(app, deps);
  mountFlowRoutes(app, deps);
  mountAssetRoutes(app, deps);
  mountShareRoutes(app, deps);
  mountThumbnailRoutes(app, deps);
  mountWorkspaceRoutes(app, deps);
  mountWorkspaceMemberRoutes(app, deps);
  mountSupportFeedbackRoutes(app, deps);
  mountBillingRoutes(app, deps);
  mountAdminTeamAccessRoutes(app, deps);
}
