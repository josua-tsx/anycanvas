import type { Hono } from 'hono';
import { StoreError } from '../../shared/types.js';
import { deleteOrphanThumbnailAssets, reconcileWorkspaceAssets } from '../asset-gc.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import type { SqliteAuthStore } from '../auth-store.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

function requireCloudAuth(deps: ApiRouteDeps): SqliteAuthStore | null {
  if (deps.runtimeConfig.mode !== 'cloud' || !deps.authStore) {
    return null;
  }
  return deps.authStore;
}

function notFound(): Response {
  return Response.json({ error: 'Not Found', code: 'NOT_FOUND' }, { status: 404 });
}

function readWorkspaceName(body: { name?: unknown }): string {
  if (typeof body.name !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'Workspace name must be between 1 and 80 characters.');
  }
  return body.name;
}

/**
 * Team workspace list, create, switch, rename, and delete.
 */
export function mountWorkspaceRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { runtimeConfig, assetStore } = deps;

  app.get('/api/workspaces', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      return c.json({
        workspaces: authStore.listUserWorkspaces(principal.userId),
        activeWorkspaceId: principal.workspaceId,
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/workspaces', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      if (!principal.sessionId) {
        return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
      }
      const body = await readJsonBody<{ name?: unknown }>(c);
      const created = authStore.createTeamWorkspace({
        userId: principal.userId,
        sessionId: principal.sessionId,
        name: readWorkspaceName(body),
        maxTeams: runtimeConfig.teams.maxTeamsPerOwner,
        proEmails: runtimeConfig.plans.proEmails,
      });
      deps.onWorkspaceSessionsChanged?.(created.closedSessionIds);
      return c.json({ workspace: created.workspace, role: created.role }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/workspaces/:workspaceId/switch', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      if (!principal.sessionId) {
        return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
      }
      const switched = authStore.switchSessionWorkspace({
        sessionId: principal.sessionId,
        userId: principal.userId,
        workspaceId: c.req.param('workspaceId'),
      });
      deps.onWorkspaceSessionsChanged?.(switched.closedSessionIds);
      return c.json({ workspace: switched.workspace, role: switched.role });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/workspaces/:workspaceId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const body = await readJsonBody<{ name?: unknown }>(c);
      const workspace = authStore.renameTeamWorkspace({
        workspaceId: c.req.param('workspaceId'),
        userId: principal.userId,
        name: readWorkspaceName(body),
      });
      return c.json({ workspace });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/workspaces/:workspaceId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const workspaceId = c.req.param('workspaceId');
      authStore.assertCanManageTeam(workspaceId, principal.userId);
      const cutoffIso = authStore.nowIso();
      const candidateKeys = authStore.listWorkspaceAssetKeys(workspaceId);
      const thumbKeys =
        deps.store instanceof SqliteCanvasStore
          ? (
              deps.store
                .getDatabase()
                .prepare(
                  `SELECT at.asset_key
                   FROM artboard_thumbnails at
                   INNER JOIN artboards a ON a.id = at.artboard_id
                   INNER JOIN boards b ON b.id = a.board_id
                   WHERE b.workspace_id = ?`,
                )
                .all(workspaceId) as Array<{ asset_key: string }>
            ).map((r) => r.asset_key)
          : [];
      const deleted = authStore.deleteTeamWorkspace({
        workspaceId,
        actorUserId: principal.userId,
      });
      if (thumbKeys.length > 0 && deps.store instanceof SqliteCanvasStore) {
        await deleteOrphanThumbnailAssets({
          db: deps.store.getDatabase(),
          authStore,
          assetStore,
          assetKeys: thumbKeys,
        });
      }
      await reconcileWorkspaceAssets(
        { authStore, assetStore, orphanGraceMs: runtimeConfig.assetGc.orphanGraceMs },
        workspaceId,
        candidateKeys,
        cutoffIso,
      );
      deps.onWorkspaceSessionsChanged?.(deleted.closedSessionIds);
      return c.json({ deleted: true, fallbackWorkspaceId: deleted.fallbackWorkspaceId });
    } catch (err) {
      return handleError(c, err);
    }
  });
}
