import type { Hono } from 'hono';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import {
  type CreateArtboardInput,
  StoreError,
  type UpdateArtboardInput,
  type UpdateArtboardLayoutInput,
} from '../../shared/types.js';
import { deleteOrphanThumbnailAssets, reconcileWorkspaceAssets } from '../asset-gc.js';
import { assertWorkspaceRole, getRequestPrincipal } from '../auth-middleware.js';
import { slugifyTitle } from '../handoff-zip.js';
import { applyInlineTextPatch } from '../inline-text-patch.js';
import { captureArtboardScreenshot } from '../quality-service.js';
import { rateLimitExceededResponse } from '../rate-limit.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import { compileArtboardTailwindCss } from '../tailwind-compiler.js';
import {
  collectArtboardThumbnailAssetKeys,
  enrichArtboardsWithThumbnails,
  enrichSingleArtboardWithThumbnail,
} from '../thumbnail-enrichment.js';
import { resolveVisionAccess } from '../vision-access.js';
import { resolveWorkspaceLimits } from '../workspace-quota.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

export function mountArtboardRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store, getPort, assetStore, screenshotRenderer, runtimeConfig, authStore, rateLimiter } =
    deps;

  app.get('/api/boards/:boardId/artboards', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const idsParam = c.req.query('ids');
      const requestedIdSet =
        idsParam !== undefined
          ? new Set(
              idsParam
                .split(',')
                .map((id) => id.trim())
                .filter((id) => id.length > 0)
                .slice(0, 100),
            )
          : null;
      const [board, boardFonts, rawArtboards] = await Promise.all([
        store.getBoard(boardId),
        store.listBoardFonts(boardId),
        store.listArtboards(boardId),
      ]);
      const filteredArtboards =
        requestedIdSet !== null
          ? rawArtboards.filter((artboard) => requestedIdSet.has(artboard.id))
          : rawArtboards;
      const artboards = enrichArtboardsWithThumbnails(
        store,
        assetStore,
        board ?? { tokensCss: '' },
        boardFonts,
        filteredArtboards,
      );
      return c.json({ artboards });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/artboards', async (c) => {
    try {
      const { workspaceId, workspaceKind, workspacePlan } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      if (typeof body.sectionId === 'string' && body.sectionId.trim().length > 0) {
        await store.assertEntityInWorkspace('section', body.sectionId.trim(), workspaceId);
      }
      const artboard = await store.createArtboard({
        ...(body as unknown as Omit<CreateArtboardInput, 'boardId'>),
        boardId,
        ...(runtimeConfig.mode === 'cloud'
          ? {
              maxArtboards: resolveWorkspaceLimits(runtimeConfig, workspaceKind, workspacePlan)
                .maxArtboards,
            }
          : {}),
      });
      return c.json({ artboard }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/artboards/:artboardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      return c.json({
        artboard: await enrichSingleArtboardWithThumbnail(store, assetStore, artboard),
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/artboards/:artboardId/compiled-css', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const versionParam = c.req.query('v');
      if (!versionParam || versionParam !== artboard.currentVersionId) {
        c.header('Cache-Control', 'no-store');
        return c.json({ eligible: false, reason: 'version_mismatch' });
      }
      const result = await compileArtboardTailwindCss(artboard.html);
      c.header(
        'Cache-Control',
        result.eligible ? 'private, max-age=31536000, immutable' : 'no-store',
      );
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/artboards/:artboardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const artboard = await store.updateArtboard(
        artboardId,
        body as unknown as UpdateArtboardInput,
      );
      return c.json({
        artboard: await enrichSingleArtboardWithThumbnail(store, assetStore, artboard),
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/artboards/:artboardId/layout', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const artboard = await store.updateArtboardLayout(
        artboardId,
        body as unknown as UpdateArtboardLayoutInput,
      );
      return c.json({
        artboard: await enrichSingleArtboardWithThumbnail(store, assetStore, artboard),
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/artboards/:artboardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const shouldReconcile = runtimeConfig.mode === 'cloud' && authStore !== undefined;
      const cutoffIso = shouldReconcile ? authStore.nowIso() : undefined;
      const candidateKeys = shouldReconcile ? await store.collectArtboardAssetKeys(artboardId) : [];
      const thumbKeys = collectArtboardThumbnailAssetKeys(store, artboardId);
      await store.deleteArtboard(artboardId);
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

  app.get('/api/artboards/:artboardId/versions', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const versions = await store.listArtboardVersions(artboardId);
      return c.json({ versions });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/artboards/:artboardId/revert', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const body = await readJsonBody<{ versionId?: unknown }>(c);
      if (typeof body.versionId !== 'string' || body.versionId.trim().length === 0) {
        throw new StoreError('VALIDATION_ERROR', 'versionId must be a non-empty string');
      }
      const artboard = await store.revertArtboardVersion(artboardId, body.versionId);
      return c.json({
        artboard: await enrichSingleArtboardWithThumbnail(store, assetStore, artboard),
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/artboards/:artboardId/inline-text-patch', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const existing = await store.getArtboard(artboardId);
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const body = await readJsonBody<{
        selector?: unknown;
        nodePath?: unknown;
        oldText?: unknown;
        newText?: unknown;
      }>(c);
      const patchedHtml = applyInlineTextPatch(existing.html, {
        selector: typeof body.selector === 'string' ? body.selector : undefined,
        nodePath: Array.isArray(body.nodePath) ? (body.nodePath as number[]) : undefined,
        oldText: body.oldText as string,
        newText: body.newText as string,
      });
      const artboard = await store.updateArtboard(artboardId, {
        html: patchedHtml,
        note: 'Inline text edit',
      });
      return c.json({
        artboard: await enrichSingleArtboardWithThumbnail(store, assetStore, artboard),
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/artboards/:artboardId/export.html', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const board = await store.getBoard(artboard.boardId);
      const boardFonts = await store.listBoardFonts(artboard.boardId);
      const vendorBaseUrl = runtimeConfig.publicOrigin ?? new URL(c.req.url).origin;
      const html = renderArtboardDocument({
        artboard,
        boardTokensCss: board?.tokensCss ?? '',
        boardFonts,
        vendorBaseUrl,
        assetBaseUrl: runtimeConfig.assetBaseUrl,
        cloudCsp: runtimeConfig.capabilities.cloudCsp,
      });
      const filename = `${slugifyTitle(artboard.title)}.html`;
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/artboards/:artboardId/export.png', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, principal.workspaceId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const visionContext = {
        workspaceId: principal.workspaceId,
        workspaceKind: principal.workspaceKind,
        workspacePlan: principal.workspacePlan,
        workspaceRole: principal.workspaceRole,
      };
      const access = resolveVisionAccess(runtimeConfig, visionContext, rateLimiter);
      if (!access.allowed) {
        if (access.code === 'RATE_LIMITED') {
          return rateLimitExceededResponse(c, access.retryAfterSec);
        }
        const status = access.code === 'VISION_DISABLED' ? 503 : 403;
        return c.json({ error: access.reason, code: access.code }, status);
      }

      const captured = await captureArtboardScreenshot(
        store,
        screenshotRenderer,
        () => runtimeConfig.publicOrigin ?? `http://127.0.0.1:${getPort()}`,
        artboardId,
        {
          includeScreenshot: true,
          domAudit: false,
          fullPage: false,
          fullRes: true,
          assetStore,
          visionContext,
        },
        undefined,
        runtimeConfig,
      );
      const pngBytes = captured.pngBytes ?? captured.imageBytes;
      if (captured.report.mode === 'static_fallback' || !pngBytes) {
        return c.json(
          {
            error: captured.report.fallbackReason ?? 'Headless Chromium is unavailable.',
            code: 'VISION_UNAVAILABLE',
          },
          503,
        );
      }
      const filename = `${slugifyTitle(artboard.title)}.png`;
      return new Response(new Uint8Array(pngBytes), {
        status: 200,
        headers: {
          'Content-Type': 'image/png',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(pngBytes.byteLength),
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/artboards/:artboardId/audit', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const board = await store.getBoard(artboard.boardId);
      const audit = auditArtboardStatic(artboard, board?.tokensCss ?? '', {
        neutralSkill: board?.designSkillId === 'neutral',
      });
      return c.json({ audit });
    } catch (err) {
      return handleError(c, err);
    }
  });
}
