import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { auditArtboardStatic } from '../shared/artboard-audit.js';
import { DESIGN_PRESETS } from '../shared/design-presets.js';
import { renderArtboardDocument } from '../shared/html-runtime.js';
import { validateLoopbackUrl } from '../shared/live-url.js';
import { TokenImportError } from '../shared/token-importer.js';
import {
  type BriefFidelity,
  type BriefIntent,
  type BriefStatus,
  type CommentStatus,
  type CreateArtboardInput,
  type CreateBoardInput,
  type CreateBoardNoteInput,
  type CreateBoardSectionInput,
  type CreateCommentInput,
  type CreateFlowInput,
  type DesignSystemApplyMode,
  MAX_SCREENSHOT_HEIGHT_PX,
  StoreError,
  type UpdateArtboardInput,
  type UpdateArtboardLayoutInput,
  type UpdateBoardInput,
  type UpdateBoardNoteInput,
  type UpdateBoardSectionInput,
  type UpdateFlowInput,
} from '../shared/types.js';
import type { AgentActivityTracker } from './agent-activity.js';
import {
  type AssetStore,
  LocalDiskAssetStore,
  type SupportedBinaryExt,
  validateBinaryMagicBytes,
} from './asset-store.js';
import { AssetError, decodeBase64DataUrl } from './assets.js';
import { getRequestPrincipal } from './auth-middleware.js';
import type { SqliteAuthStore } from './auth-store.js';
import { CodebaseScanError } from './codebase-scanner.js';
import { DesignMdFileError, readValidatedDesignMdFile } from './design-md-file.js';
import { buildHandoffBundle } from './handoff.js';
import { buildHandoffZip, slugifyTitle } from './handoff-zip.js';
import { applyInlineTextPatch, InlineTextPatchError } from './inline-text-patch.js';
import { PdfError } from './pdf.js';
import {
  applyPresetToBoard,
  importTokensIntoBoard,
  ingestBoardFont,
  ingestBoardReference,
  scanCodebaseIntoBoard,
  setDecidedArtboard,
} from './quality-service.js';
import {
  assertCapability,
  CapabilityDisabledError,
  createDefaultLocalRuntimeConfig,
  type ServerRuntimeConfig,
  toPublicRuntimeConfig,
} from './runtime-config.js';
import { createDefaultScreenshotRenderer, type ScreenshotRenderer } from './screenshot-renderer.js';
import type { CanvasStore } from './store/canvas-store.js';
import { createWorkspaceAssetQuotaContext, putWorkspaceAsset } from './workspace-quota.js';

const MAX_JSON_BODY_BYTES = 1024 * 1024;
const MAX_UPLOAD_JSON_BYTES = 16 * 1024 * 1024;

const IMAGE_ASSET_MIME_MAP: Record<string, { ext: SupportedBinaryExt; mimeType: string }> = {
  'image/png': { ext: 'png', mimeType: 'image/png' },
  'image/jpeg': { ext: 'jpg', mimeType: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mimeType: 'image/jpeg' },
  'image/webp': { ext: 'webp', mimeType: 'image/webp' },
  'image/gif': { ext: 'gif', mimeType: 'image/gif' },
};

class InvalidJsonError extends Error {
  readonly code = 'INVALID_JSON';
  constructor() {
    super('Request body must be valid JSON');
    this.name = 'InvalidJsonError';
  }
}

class PayloadTooLargeError extends Error {
  readonly code = 'PAYLOAD_TOO_LARGE';
  constructor(maxBytes: number) {
    super(`Request body exceeds ${maxBytes} bytes`);
    this.name = 'PayloadTooLargeError';
  }
}

async function readUtf8BodyWithLimit(c: Context, maxBytes: number): Promise<string> {
  const contentLengthHeader = c.req.header('content-length');
  if (contentLengthHeader !== undefined) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  const stream = c.req.raw.body;
  if (!stream) {
    return '';
  }

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

async function readJsonBody<T extends Record<string, unknown>>(
  c: Context,
  options: { allowEmpty?: boolean; maxBytes?: number } = {},
): Promise<T> {
  const allowEmpty = options.allowEmpty ?? false;
  const maxBytes = options.maxBytes ?? MAX_JSON_BODY_BYTES;
  const raw = await readUtf8BodyWithLimit(c, maxBytes);
  if (raw.trim().length === 0) {
    if (allowEmpty) {
      return {} as T;
    }
    throw new InvalidJsonError();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InvalidJsonError();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InvalidJsonError();
  }
  return parsed as T;
}

function storeErrorStatus(code: StoreError['code']): ContentfulStatusCode {
  switch (code) {
    case 'VALIDATION_ERROR':
      return 400;
    case 'NOT_FOUND':
      return 404;
    case 'PAYLOAD_TOO_LARGE':
      return 413;
    case 'QUOTA_EXCEEDED':
      return 403;
    case 'RATE_LIMITED':
      return 429;
  }
}

function handleError(c: Context, err: unknown): Response {
  if (err instanceof InvalidJsonError) {
    return c.json({ error: err.message, code: err.code }, 400);
  }
  if (err instanceof PayloadTooLargeError) {
    return c.json({ error: err.message, code: err.code }, 413);
  }
  if (err instanceof CapabilityDisabledError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof StoreError) {
    return c.json({ error: err.message, code: err.code }, storeErrorStatus(err.code));
  }
  if (err instanceof DesignMdFileError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof CodebaseScanError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof InlineTextPatchError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof AssetError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof TokenImportError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof PdfError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  const message = err instanceof Error ? err.message : 'Internal Server Error';
  return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
}

/**
 * Mounts local browser REST API routes under `/api/*`.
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
): void {
  const resolvedScreenshotRenderer =
    screenshotRenderer ?? createDefaultScreenshotRenderer(runtimeConfig);
  const startedAt = new Date().toISOString();

  app.get('/api/runtime', (c) => {
    return c.json(toPublicRuntimeConfig(runtimeConfig));
  });

  app.get('/api/health', async (c) => {
    try {
      await store.ping();
      return c.json({ status: 'ok', mode: runtimeConfig.mode, port: getPort(), startedAt });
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
      const { workspaceId } = getRequestPrincipal(c);
      const quota = createWorkspaceAssetQuotaContext(runtimeConfig, authStore, workspaceId);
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

  app.get('/api/boards', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boards = await store.listBoards(workspaceId);
      return c.json({ boards });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const body = await readJsonBody<Record<string, unknown>>(c);
      if (body.linkedDesignMdPath !== undefined && body.linkedDesignMdPath !== null) {
        assertCapability(runtimeConfig, 'localFs', 'Linking a local DESIGN.md path');
      }
      const board = await store.createBoard({
        ...(body as unknown as CreateBoardInput),
        workspaceId,
        ...(runtimeConfig.mode === 'cloud'
          ? { maxBoards: runtimeConfig.quotas.maxBoardsPerWorkspace }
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

  app.patch('/api/boards/:boardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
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
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      await store.deleteBoard(boardId);
      return c.json({ deleted: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/design-md/refresh', async (c) => {
    try {
      assertCapability(runtimeConfig, 'localFs', 'Refreshing DESIGN.md from disk');
      const { workspaceId } = getRequestPrincipal(c);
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

  app.get('/api/boards/:boardId/artboards', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const artboards = await store.listArtboards(boardId);
      return c.json({ artboards });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/artboards', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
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
          ? { maxArtboards: runtimeConfig.quotas.maxArtboardsPerBoard }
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
      return c.json({ artboard });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/artboards/:artboardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const artboard = await store.updateArtboard(
        artboardId,
        body as unknown as UpdateArtboardInput,
      );
      return c.json({ artboard });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/artboards/:artboardId/layout', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const artboard = await store.updateArtboardLayout(
        artboardId,
        body as unknown as UpdateArtboardLayoutInput,
      );
      return c.json({ artboard });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/artboards/:artboardId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      await store.deleteArtboard(artboardId);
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
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const body = await readJsonBody<{ versionId?: unknown }>(c);
      if (typeof body.versionId !== 'string' || body.versionId.trim().length === 0) {
        throw new StoreError('VALIDATION_ERROR', 'versionId must be a non-empty string');
      }
      const artboard = await store.revertArtboardVersion(artboardId, body.versionId);
      return c.json({ artboard });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/artboards/:artboardId/inline-text-patch', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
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
      return c.json({ artboard });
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

  app.get('/api/boards/:boardId/handoff.zip', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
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
      const quota = createWorkspaceAssetQuotaContext(runtimeConfig, authStore, workspaceId);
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
          screenshotRenderer: resolvedScreenshotRenderer,
          getBaseUrl: () => `http://127.0.0.1:${getPort()}`,
          previewFormat: 'png',
          quota,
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

  app.get('/api/boards/:boardId/comments', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const artboardId = c.req.query('artboardId');
      if (artboardId !== undefined && artboardId.trim().length > 0) {
        await store.assertEntityInWorkspace('artboard', artboardId.trim(), workspaceId);
      }
      const statusParam = c.req.query('status');
      let status: CommentStatus | undefined;
      if (statusParam !== undefined) {
        if (statusParam !== 'open' && statusParam !== 'resolved') {
          throw new StoreError('VALIDATION_ERROR', `Invalid comment status: ${statusParam}`);
        }
        status = statusParam;
      }
      const comments = await store.listComments(boardId, { artboardId, status });
      return c.json({ comments });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/artboards/:artboardId/comments', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const comment = await store.createComment({
        ...(body as unknown as Omit<CreateCommentInput, 'artboardId'>),
        artboardId,
      });
      return c.json({ comment }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/comments/:commentId/resolve', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const commentId = c.req.param('commentId');
      await store.assertEntityInWorkspace('comment', commentId, workspaceId);
      const comment = await store.resolveComment(commentId);
      return c.json({ comment });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/comments/:commentId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const commentId = c.req.param('commentId');
      await store.assertEntityInWorkspace('comment', commentId, workspaceId);
      await store.deleteComment(commentId);
      return c.json({ deleted: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/briefs', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const statusParam = c.req.query('status');
      let status: BriefStatus | undefined;
      if (statusParam !== undefined) {
        if (statusParam !== 'pending' && statusParam !== 'done') {
          throw new StoreError('VALIDATION_ERROR', `Invalid brief status: ${statusParam}`);
        }
        status = statusParam;
      }
      const briefs = await store.listBoardBriefs(boardId, status);
      return c.json({ briefs });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/briefs', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        intent?: unknown;
        fidelity?: unknown;
        prompt?: unknown;
        targetArtboardIds?: unknown;
      }>(c);
      if (Array.isArray(body.targetArtboardIds)) {
        for (const id of body.targetArtboardIds) {
          if (typeof id === 'string' && id.trim().length > 0) {
            await store.assertEntityInWorkspace('artboard', id.trim(), workspaceId);
          }
        }
      }
      const brief = await store.createBoardBrief({
        boardId,
        intent: body.intent as BriefIntent,
        fidelity: body.fidelity as BriefFidelity | undefined,
        prompt: body.prompt as string,
        targetArtboardIds: body.targetArtboardIds as string[] | undefined,
      });
      return c.json({ brief }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/briefs/:briefId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const briefId = c.req.param('briefId');
      await store.assertEntityInWorkspace('brief', briefId, workspaceId);
      const body = await readJsonBody<{ status?: unknown }>(c);
      const brief = await store.updateBoardBrief(briefId, {
        status: body.status as BriefStatus,
      });
      return c.json({ brief });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/briefs/:briefId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const briefId = c.req.param('briefId');
      await store.assertEntityInWorkspace('brief', briefId, workspaceId);
      await store.deleteBoardBrief(briefId);
      return c.body(null, 204);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/flows', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const flows = await store.listFlows(boardId);
      return c.json({ flows });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/flows', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<Omit<CreateFlowInput, 'boardId'>>(c);
      if (typeof body.fromArtboardId === 'string' && body.fromArtboardId.trim().length > 0) {
        await store.assertEntityInWorkspace('artboard', body.fromArtboardId.trim(), workspaceId);
      }
      if (typeof body.toArtboardId === 'string' && body.toArtboardId.trim().length > 0) {
        await store.assertEntityInWorkspace('artboard', body.toArtboardId.trim(), workspaceId);
      }
      const flow = await store.createFlow({
        ...(body as Omit<CreateFlowInput, 'boardId'>),
        boardId,
      });
      return c.json({ flow }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/flows/:flowId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const flowId = c.req.param('flowId');
      await store.assertEntityInWorkspace('flow', flowId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      if (typeof body.toArtboardId === 'string' && body.toArtboardId.trim().length > 0) {
        await store.assertEntityInWorkspace('artboard', body.toArtboardId.trim(), workspaceId);
      }
      const flow = await store.updateFlow(flowId, body as unknown as UpdateFlowInput);
      return c.json({ flow });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/flows/:flowId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const flowId = c.req.param('flowId');
      await store.assertEntityInWorkspace('flow', flowId, workspaceId);
      await store.deleteFlow(flowId);
      return c.body(null, 204);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/notes', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const notes = await store.listBoardNotes(boardId);
      return c.json({ notes });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/notes', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<Omit<CreateBoardNoteInput, 'boardId'>>(c);
      const note = await store.createBoardNote({
        ...(body as Omit<CreateBoardNoteInput, 'boardId'>),
        boardId,
      });
      return c.json({ note }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/notes/:noteId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const noteId = c.req.param('noteId');
      await store.assertEntityInWorkspace('note', noteId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const note = await store.updateBoardNote(noteId, body as unknown as UpdateBoardNoteInput);
      return c.json({ note });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/notes/:noteId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const noteId = c.req.param('noteId');
      await store.assertEntityInWorkspace('note', noteId, workspaceId);
      await store.deleteBoardNote(noteId);
      return c.json({ deleted: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/sections', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const sections = await store.listBoardSections(boardId);
      return c.json({ sections });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/sections', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<Omit<CreateBoardSectionInput, 'boardId'>>(c);
      if (typeof body.id === 'string' && body.id.trim().length > 0) {
        const existingSection = await store.getBoardSection(body.id.trim());
        if (existingSection) {
          await store.assertEntityInWorkspace('section', existingSection.id, workspaceId);
        }
      }
      const section = await store.createBoardSection({
        ...(body as Omit<CreateBoardSectionInput, 'boardId'>),
        boardId,
      });
      return c.json({ section }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/sections/:sectionId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const sectionId = c.req.param('sectionId');
      await store.assertEntityInWorkspace('section', sectionId, workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const section = await store.updateBoardSection(
        sectionId,
        body as unknown as UpdateBoardSectionInput,
      );
      return c.json({ section });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/sections/:sectionId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const sectionId = c.req.param('sectionId');
      await store.assertEntityInWorkspace('section', sectionId, workspaceId);
      await store.deleteBoardSection(sectionId);
      return c.json({ deleted: true });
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
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        dataUrl?: unknown;
        text?: unknown;
        filename?: unknown;
        role?: unknown;
      }>(c, { maxBytes: MAX_UPLOAD_JSON_BYTES });
      const quota = createWorkspaceAssetQuotaContext(runtimeConfig, authStore, workspaceId);
      const reference = await ingestBoardReference(
        store,
        assetStore,
        resolvedScreenshotRenderer,
        boardId,
        body,
        runtimeConfig,
        quota,
      );
      return c.json({ reference }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/references/:referenceId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const referenceId = c.req.param('referenceId');
      await store.assertEntityInWorkspace('reference', referenceId, workspaceId);
      await store.deleteBoardReference(referenceId);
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
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        dataUrl?: unknown;
        filename?: unknown;
        family?: unknown;
        weight?: unknown;
        style?: unknown;
      }>(c, { maxBytes: MAX_UPLOAD_JSON_BYTES });
      const quota = createWorkspaceAssetQuotaContext(runtimeConfig, authStore, workspaceId);
      const font = await ingestBoardFont(store, assetStore, boardId, body, quota);
      return c.json({ font }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/fonts/:fontId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const fontId = c.req.param('fontId');
      await store.assertEntityInWorkspace('font', fontId, workspaceId);
      await store.deleteBoardFont(fontId);
      return c.json({ deleted: true });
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
      const audit = auditArtboardStatic(artboard, board?.tokensCss ?? '');
      return c.json({ audit });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/live-snapshot', async (c) => {
    try {
      assertCapability(runtimeConfig, 'liveLocalhostSnapshot', 'Live localhost snapshot');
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

      if (!resolvedScreenshotRenderer.captureUrl) {
        return c.json(
          {
            error: 'Headless Chromium live snapshot capture is unavailable.',
            code: 'CHROMIUM_UNAVAILABLE',
          },
          503,
        );
      }

      const result = await resolvedScreenshotRenderer.captureUrl({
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
