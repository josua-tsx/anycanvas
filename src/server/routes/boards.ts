import type { Hono } from 'hono';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import {
  type CreateBoardInput,
  type DesignSystemApplyMode,
  StoreError,
  type UpdateBoardInput,
} from '../../shared/types.js';
import { deleteOrphanThumbnailAssets, reconcileWorkspaceAssets } from '../asset-gc.js';
import { assertWorkspaceRole, getRequestPrincipal } from '../auth-middleware.js';
import { DesignMdFileError, readValidatedDesignMdFile } from '../design-md-file.js';
import { buildHandoffBundle } from '../handoff.js';
import { buildHandoffZip, slugifyTitle } from '../handoff-zip.js';
import {
  applyPresetToBoard,
  importTokensIntoBoard,
  scanCodebaseIntoBoard,
  setDecidedArtboard,
} from '../quality-service.js';
import { assertCapability } from '../runtime-config.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import {
  collectBoardThumbnailAssetKeys,
  enrichBoardsWithThumbnails,
} from '../thumbnail-enrichment.js';
import { createWorkspaceAssetQuotaContext, resolveWorkspaceLimits } from '../workspace-quota.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

export function mountBoardRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store, getPort, assetStore, screenshotRenderer, runtimeConfig, authStore, rateLimiter } =
    deps;

  app.get('/api/boards', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boards = enrichBoardsWithThumbnails(
        store,
        assetStore,
        await store.listBoards(workspaceId),
      );
      return c.json({ boards });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards', async (c) => {
    try {
      const { workspaceId, workspaceKind, workspacePlan } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const body = await readJsonBody<Record<string, unknown>>(c);
      if (body.linkedDesignMdPath !== undefined && body.linkedDesignMdPath !== null) {
        assertCapability(runtimeConfig, 'localFs', 'Linking a local DESIGN.md path');
      }
      const board = await store.createBoard({
        ...(body as unknown as CreateBoardInput),
        workspaceId,
        ...(runtimeConfig.mode === 'cloud'
          ? {
              maxBoards: resolveWorkspaceLimits(runtimeConfig, workspaceKind, workspacePlan)
                .maxBoards,
            }
          : {}),
      });
      return c.json({ board }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const board = await store.getBoard(boardId);
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
      }
      return c.json({ board });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/preview', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const preview = await store.getBoardPreview(boardId);
      return c.json({ preview });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/versions', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const rawLimit = c.req.query('limit');
      let limit: number | undefined;
      if (rawLimit !== undefined) {
        if (!/^\d+$/.test(rawLimit)) {
          throw new StoreError('VALIDATION_ERROR', 'limit must be an integer between 1 and 250');
        }
        limit = Number(rawLimit);
      }
      const versions = await store.listBoardVersions(boardId, limit);
      return c.json({ versions });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/boards/:boardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      if (body.linkedDesignMdPath !== undefined && body.linkedDesignMdPath !== null) {
        assertCapability(runtimeConfig, 'localFs', 'Linking a local DESIGN.md path');
      }
      if (
        runtimeConfig.mode === 'cloud' &&
        typeof body.decidedArtboardId === 'string' &&
        body.decidedArtboardId.trim().length > 0
      ) {
        await store.assertEntityInWorkspace('artboard', body.decidedArtboardId.trim(), workspaceId);
      }
      if (
        runtimeConfig.mode === 'cloud' &&
        typeof body.prototypeStartArtboardId === 'string' &&
        body.prototypeStartArtboardId.trim().length > 0
      ) {
        await store.assertEntityInWorkspace(
          'artboard',
          body.prototypeStartArtboardId.trim(),
          workspaceId,
        );
      }
      const board = await store.updateBoard(boardId, body as unknown as UpdateBoardInput);
      return c.json({ board });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/boards/:boardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const shouldReconcile = runtimeConfig.mode === 'cloud' && authStore !== undefined;
      const cutoffIso = shouldReconcile ? authStore.nowIso() : undefined;
      const candidateKeys = shouldReconcile ? await store.collectBoardAssetKeys(boardId) : [];
      const thumbKeys = collectBoardThumbnailAssetKeys(store, boardId);
      await store.deleteBoard(boardId);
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
          workspaceId,
          candidateKeys,
          cutoffIso,
        );
      }
      return c.json({ deleted: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/design-md/refresh', async (c) => {
    try {
      assertCapability(runtimeConfig, 'localFs', 'Refreshing DESIGN.md from disk');
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const board = await store.getBoard(boardId);
      if (!board) {
        throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
      }

      const body = await readJsonBody<{ path?: unknown }>(c, { allowEmpty: true });
      let targetPath: string | null;
      if (body.path !== undefined) {
        if (typeof body.path !== 'string') {
          throw new DesignMdFileError('INVALID_PATH', 'DESIGN.md path must be a string');
        }
        targetPath = body.path;
      } else {
        targetPath = board.linkedDesignMdPath;
      }

      if (targetPath === null) {
        throw new DesignMdFileError(
          'INVALID_PATH',
          'Board has no linked DESIGN.md path and no path was provided',
        );
      }

      const designMd = await readValidatedDesignMdFile(targetPath);
      const updated = await store.updateBoard(boardId, {
        designMd,
        linkedDesignMdPath: targetPath.trim(),
      });
      return c.json({ board: updated });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/handoff.zip', async (c) => {
    try {
      const { workspaceId, workspaceKind } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const sectionId = c.req.query('sectionId');
      if (sectionId !== undefined && sectionId.trim().length > 0) {
        await store.assertEntityInWorkspace('section', sectionId.trim(), workspaceId);
      }
      const status = c.req.query('status');
      const rawIds = c.req.query('artboardIds');
      const artboardIds =
        rawIds !== undefined
          ? rawIds
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      if (artboardIds) {
        for (const id of artboardIds) {
          await store.assertEntityInWorkspace('artboard', id, workspaceId);
        }
      }
      const principal = getRequestPrincipal(c);
      const readOnlyAssets = principal.workspaceRole === 'viewer';
      const quota = readOnlyAssets
        ? undefined
        : createWorkspaceAssetQuotaContext(
            runtimeConfig,
            authStore,
            workspaceId,
            workspaceKind,
            principal.workspacePlan,
          );
      const bundle = await buildHandoffBundle(
        store,
        {
          boardId,
          ...(sectionId !== undefined ? { sectionId } : {}),
          ...(artboardIds !== undefined ? { artboardIds } : {}),
          ...(status !== undefined ? { status } : {}),
          includePreviews: true,
        },
        {
          assetStore,
          screenshotRenderer,
          getBaseUrl: () => runtimeConfig.publicOrigin ?? `http://127.0.0.1:${getPort()}`,
          previewFormat: 'png',
          quota,
          readOnlyAssets,
          runtimeConfig,
          visionContext: {
            workspaceId,
            workspaceKind,
            workspacePlan: principal.workspacePlan,
            workspaceRole: principal.workspaceRole,
          },
          visionRateLimiter: rateLimiter,
        },
      );
      const zipBytes = buildHandoffZip(bundle.payload, {
        assetBytes: bundle.assetBytes,
        previewImages: bundle.previewImages,
      });
      const filename = `${slugifyTitle(bundle.payload.board.name)}-handoff.zip`;
      return new Response(new Uint8Array(zipBytes), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(zipBytes.byteLength),
        },
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/design-presets', (c) => {
    return c.json({ presets: DESIGN_PRESETS });
  });

  app.post('/api/boards/:boardId/design-presets/:presetId/apply', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{ mode?: unknown }>(c, { allowEmpty: true });
      if (body.mode !== undefined && body.mode !== 'merge' && body.mode !== 'replace') {
        throw new StoreError('VALIDATION_ERROR', 'mode must be "merge" or "replace"');
      }
      const mode: DesignSystemApplyMode =
        body.mode === 'merge' || body.mode === 'replace' ? body.mode : 'replace';
      const board = await applyPresetToBoard(store, boardId, c.req.param('presetId'), mode);
      return c.json({ board });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/design-system/scan', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        rootPath?: unknown;
        dryRun?: unknown;
        mode?: unknown;
      }>(c);
      if (body.mode !== undefined && body.mode !== 'merge' && body.mode !== 'replace') {
        throw new StoreError('VALIDATION_ERROR', 'mode must be "merge" or "replace"');
      }
      if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') {
        throw new StoreError('VALIDATION_ERROR', 'dryRun must be a boolean');
      }
      const result = await scanCodebaseIntoBoard(
        store,
        boardId,
        {
          rootPath: body.rootPath,
          dryRun: typeof body.dryRun === 'boolean' ? body.dryRun : true,
          mode:
            body.mode === 'merge' || body.mode === 'replace'
              ? (body.mode as DesignSystemApplyMode)
              : undefined,
        },
        runtimeConfig,
      );
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/decided-artboard', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        artboardId?: unknown;
        promoteSystem?: unknown;
        mode?: unknown;
        dryRun?: unknown;
      }>(c);
      if (body.artboardId !== null && typeof body.artboardId !== 'string') {
        throw new StoreError('VALIDATION_ERROR', 'artboardId must be a string or null');
      }
      if (
        runtimeConfig.mode === 'cloud' &&
        typeof body.artboardId === 'string' &&
        body.artboardId.trim().length > 0
      ) {
        await store.assertEntityInWorkspace('artboard', body.artboardId.trim(), workspaceId);
      }
      if (body.promoteSystem !== undefined && typeof body.promoteSystem !== 'boolean') {
        throw new StoreError('VALIDATION_ERROR', 'promoteSystem must be a boolean');
      }
      if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') {
        throw new StoreError('VALIDATION_ERROR', 'dryRun must be a boolean');
      }
      if (body.mode !== undefined && body.mode !== 'merge' && body.mode !== 'replace') {
        throw new StoreError('VALIDATION_ERROR', 'mode must be "merge" or "replace"');
      }
      const result = await setDecidedArtboard(store, boardId, {
        artboardId: body.artboardId,
        promoteSystem: body.promoteSystem === true,
        dryRun: body.dryRun === true,
        mode:
          body.mode === 'merge' || body.mode === 'replace'
            ? (body.mode as DesignSystemApplyMode)
            : undefined,
      });
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/design-tokens/import', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        content?: unknown;
        format?: unknown;
        localPath?: unknown;
      }>(c);
      const result = await importTokensIntoBoard(store, boardId, body, runtimeConfig);
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });
}
