import type { Hono } from 'hono';
import {
  type CreateBoardPageInput,
  StoreError,
  type UpdateBoardPageInput,
} from '../../shared/types.js';
import { deleteOrphanThumbnailAssets, reconcileWorkspaceAssets } from '../asset-gc.js';
import { assertWorkspaceRole, getRequestPrincipal } from '../auth-middleware.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import { collectPageThumbnailAssetKeys } from '../thumbnail-enrichment.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

export function mountPageRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store, assetStore, runtimeConfig, authStore } = deps;

  app.get('/api/boards/:boardId/pages', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const pages = await store.listBoardPages(boardId);
      return c.json({ pages });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/pages', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, principal.workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const page = await store.createBoardPage({
        ...(body as unknown as Omit<CreateBoardPageInput, 'boardId'>),
        boardId,
      });
      return c.json({ page }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.put('/api/boards/:boardId/pages/reorder', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, principal.workspaceId);
      const body = await readJsonBody<{ pageIds?: unknown }>(c);
      if (!Array.isArray(body.pageIds)) {
        throw new StoreError('VALIDATION_ERROR', 'pageIds must be an array of page IDs');
      }
      const pages = await store.reorderBoardPages(boardId, body.pageIds as string[]);
      return c.json({ pages });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/pages/:pageId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const pageId = c.req.param('pageId');
      await store.assertEntityInWorkspace('page', pageId, principal.workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const page = await store.updateBoardPage(pageId, body as unknown as UpdateBoardPageInput);
      return c.json({ page });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/pages/:pageId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const pageId = c.req.param('pageId');
      await store.assertEntityInWorkspace('page', pageId, principal.workspaceId);

      const shouldReconcile = runtimeConfig.mode === 'cloud' && authStore !== undefined;
      const cutoffIso = shouldReconcile ? authStore.nowIso() : undefined;
      const candidateKeys = shouldReconcile ? await store.collectPageAssetKeys(pageId) : [];
      const thumbKeys = collectPageThumbnailAssetKeys(store, pageId);

      await store.deleteBoardPage(pageId);

      if (thumbKeys.length > 0 && store instanceof SqliteCanvasStore) {
        await deleteOrphanThumbnailAssets({
          db: store.getDatabase(),
          authStore,
          assetStore,
          assetKeys: thumbKeys,
        });
      }
      if (shouldReconcile && authStore && candidateKeys.length > 0) {
        await reconcileWorkspaceAssets(
          { authStore, assetStore, orphanGraceMs: runtimeConfig.assetGc.orphanGraceMs },
          principal.workspaceId,
          candidateKeys,
          cutoffIso,
        );
      }

      return c.json({ deleted: true });
    } catch (err) {
      return handleError(c, err);
    }
  });
}
