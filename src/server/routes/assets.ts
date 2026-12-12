import type { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { validateLoopbackUrl } from '../../shared/live-url.js';
import { MAX_SCREENSHOT_HEIGHT_PX } from '../../shared/types.js';
import { reconcileWorkspaceAssets } from '../asset-gc.js';
import { validateBinaryMagicBytes } from '../asset-store.js';
import { AssetError, decodeBase64DataUrl } from '../assets.js';
import { assertWorkspaceRole, getRequestPrincipal } from '../auth-middleware.js';
import { ingestBoardFont, ingestBoardReference } from '../quality-service.js';
import { assertCapability } from '../runtime-config.js';
import { createWorkspaceAssetQuotaContext, putWorkspaceAsset } from '../workspace-quota.js';
import {
  type ApiRouteDeps,
  handleError,
  IMAGE_ASSET_MIME_MAP,
  MAX_UPLOAD_JSON_BYTES,
  readJsonBody,
} from './context.js';

export function mountAssetRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store, assetStore, screenshotRenderer, runtimeConfig, authStore, rateLimiter } = deps;

  app.post('/api/assets', async (c) => {
    try {
      const body = await readJsonBody<{ dataUrl?: unknown }>(c, {
        maxBytes: MAX_UPLOAD_JSON_BYTES,
      });
      const decoded = decodeBase64DataUrl(body.dataUrl);
      const imageSpec = IMAGE_ASSET_MIME_MAP[decoded.mime];
      if (!imageSpec) {
        throw new AssetError(
          'INVALID_ASSET',
          'Image must be a base64 data URL (png, jpeg, webp, or gif)',
        );
      }
      validateBinaryMagicBytes(decoded.bytes, imageSpec.ext);
      const { workspaceId, workspaceKind, workspacePlan } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const quota = createWorkspaceAssetQuotaContext(
        runtimeConfig,
        authStore,
        workspaceId,
        workspaceKind,
        workspacePlan,
      );
      const stored = await putWorkspaceAsset(
        assetStore,
        decoded.bytes,
        imageSpec.mimeType,
        imageSpec.ext,
        quota,
      );
      return c.json(
        {
          asset: {
            filename: stored.assetKey,
            url: stored.url,
            filePath: assetStore.getFilePath?.(stored.assetKey) ?? stored.url,
            mimeType: imageSpec.mimeType,
            bytes: stored.bytes,
          },
        },
        201,
      );
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/references', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const references = await store.listBoardReferences(boardId);
      return c.json({ references });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/references', async (c) => {
    try {
      const { workspaceId, workspaceKind, workspacePlan, workspaceRole } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        dataUrl?: unknown;
        text?: unknown;
        filename?: unknown;
        role?: unknown;
      }>(c, { maxBytes: MAX_UPLOAD_JSON_BYTES });
      const quota = createWorkspaceAssetQuotaContext(
        runtimeConfig,
        authStore,
        workspaceId,
        workspaceKind,
        workspacePlan,
      );
      const reference = await ingestBoardReference(
        store,
        assetStore,
        screenshotRenderer,
        boardId,
        body,
        runtimeConfig,
        quota,
        {
          visionContext: {
            workspaceId,
            workspaceKind,
            workspacePlan,
            workspaceRole,
          },
          visionRateLimiter: rateLimiter,
        },
      );
      return c.json({ reference }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/references/:referenceId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const referenceId = c.req.param('referenceId');
      await store.assertEntityInWorkspace('reference', referenceId, workspaceId);
      const shouldReconcile = runtimeConfig.mode === 'cloud' && authStore !== undefined;
      const cutoffIso = shouldReconcile ? authStore.nowIso() : undefined;
      const ref = shouldReconcile ? await store.getBoardReference(referenceId) : null;
      const candidateKeys = ref
        ? [ref.assetKey, ...ref.previewAssetKeys].filter((k): k is string => Boolean(k))
        : [];
      await store.deleteBoardReference(referenceId);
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

  app.get('/api/boards/:boardId/fonts', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const fonts = await store.listBoardFonts(boardId);
      return c.json({ fonts });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/fonts', async (c) => {
    try {
      const { workspaceId, workspaceKind, workspacePlan } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        dataUrl?: unknown;
        filename?: unknown;
        family?: unknown;
        weight?: unknown;
        style?: unknown;
      }>(c, { maxBytes: MAX_UPLOAD_JSON_BYTES });
      const quota = createWorkspaceAssetQuotaContext(
        runtimeConfig,
        authStore,
        workspaceId,
        workspaceKind,
        workspacePlan,
      );
      const font = await ingestBoardFont(store, assetStore, boardId, body, quota);
      return c.json({ font }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/fonts/:fontId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const fontId = c.req.param('fontId');
      await store.assertEntityInWorkspace('font', fontId, workspaceId);
      const shouldReconcile = runtimeConfig.mode === 'cloud' && authStore !== undefined;
      const cutoffIso = shouldReconcile ? authStore.nowIso() : undefined;
      const font = shouldReconcile ? await store.getBoardFont(fontId) : null;
      const candidateKeys = font?.assetKey ? [font.assetKey] : [];
      await store.deleteBoardFont(fontId);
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

  app.post('/api/live-snapshot', async (c) => {
    try {
      assertCapability(runtimeConfig, 'liveLocalhostSnapshot', 'Live localhost snapshot');
      getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const body = await readJsonBody<{
        url?: unknown;
        width?: unknown;
        height?: unknown;
      }>(c);

      if (typeof body.url !== 'string') {
        return c.json({ error: 'url must be a non-empty string.', code: 'VALIDATION_ERROR' }, 400);
      }

      const urlCheck = validateLoopbackUrl(body.url);
      if (!urlCheck.ok) {
        return c.json(
          {
            error: urlCheck.message,
            code: urlCheck.code === 'FORBIDDEN_TARGET' ? 'FORBIDDEN_TARGET' : 'VALIDATION_ERROR',
          },
          urlCheck.code === 'FORBIDDEN_TARGET' ? 403 : 400,
        );
      }

      if (
        typeof body.width !== 'number' ||
        !Number.isFinite(body.width) ||
        body.width < 240 ||
        body.width > 2560
      ) {
        return c.json(
          { error: 'width must be a number between 240 and 2560.', code: 'VALIDATION_ERROR' },
          400,
        );
      }

      if (
        typeof body.height !== 'number' ||
        !Number.isFinite(body.height) ||
        body.height < 240 ||
        body.height > MAX_SCREENSHOT_HEIGHT_PX
      ) {
        return c.json(
          {
            error: `height must be a number between 240 and ${MAX_SCREENSHOT_HEIGHT_PX}.`,
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }

      if (!screenshotRenderer.captureUrl) {
        return c.json(
          {
            error: 'Headless Chromium live snapshot capture is unavailable.',
            code: 'CHROMIUM_UNAVAILABLE',
          },
          503,
        );
      }

      const result = await screenshotRenderer.captureUrl({
        url: urlCheck.url,
        width: Math.round(body.width),
        height: Math.round(body.height),
        signal: c.req.raw.signal,
      });

      if (result.ok) {
        return new Response(new Uint8Array(result.pngBytes), {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Content-Length': String(result.pngBytes.byteLength),
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      const statusMap: Record<typeof result.code, ContentfulStatusCode> = {
        FORBIDDEN_TARGET: 403,
        CAPTURE_ABORTED: 408,
        LIVE_TARGET_UNREACHABLE: 502,
        CHROMIUM_UNAVAILABLE: 503,
        CAPTURE_TIMEOUT: 504,
      };
      return c.json({ error: result.message, code: result.code }, statusMap[result.code]);
    } catch (err) {
      return handleError(c, err);
    }
  });
}
