import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import {
  type ArtboardHtmlEdit,
  applyArtboardHtmlEdits,
  sliceArtboardHtml,
} from '../../shared/artboard-html-patch.js';
import { isArtboardInSection } from '../../shared/section-geometry.js';
import { StoreError, type TweakControl } from '../../shared/types.js';
import { deleteOrphanThumbnailAssets, reconcileWorkspaceAssets } from '../asset-gc.js';
import { captureArtboardScreenshot } from '../quality-service.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import { validateArtboardStatus } from '../store/store-validators.js';
import { resolveWorkspaceLimits } from '../workspace-quota.js';
import {
  buildArtboardWriteResponse,
  buildMcpVisionContext,
  errorResult,
  INSPECT_SCREENSHOT_TIMEOUT_MS,
  okResult,
  projectArtboardSummary,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
  sourceSchema,
  viewportPresetSchema,
} from './helpers.js';

const cloneEditsInputSchema = z.array(z.unknown()).optional();

export function registerArtboardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId, screenshotRenderer, getBaseUrl } = deps;

  server.registerTool(
    'list_artboards',
    {
      description: 'List artboards and sections.',
      inputSchema: {
        boardId: z.string(),
        sectionId: z.string().optional(),
        status: z.string().optional(),
      },
    },
    async ({ boardId, sectionId, status }) => {
      try {
        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        const board = await store.getBoard(boardId);
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }
        const statusFilter = status !== undefined ? validateArtboardStatus(status) : undefined;
        const [sections, artboards] = await Promise.all([
          store.listBoardSections(boardId),
          store.listArtboards(boardId),
        ]);
        let targetSection = null;
        if (sectionId !== undefined) {
          const trimmedSecId = requireNonEmptyParam(sectionId, 'sectionId');
          if (deps.runtimeConfig.mode === 'cloud') {
            await store.assertEntityInWorkspace('section', trimmedSecId, workspaceId);
          }
          targetSection = await store.getBoardSection(trimmedSecId);
          if (!targetSection) {
            throw new StoreError('NOT_FOUND', `Section not found: ${trimmedSecId}`);
          }
          if (targetSection.boardId !== boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Section ${trimmedSecId} does not belong to board ${boardId}`,
            );
          }
        }
        const filtered = artboards.filter((a) => {
          if (targetSection && !isArtboardInSection(a, targetSection)) {
            return false;
          }
          if (statusFilter !== undefined && a.status !== statusFilter) {
            return false;
          }
          return true;
        });
        return okResult({ sections, artboards: filtered.map(projectArtboardSummary) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_artboard',
    {
      description: 'Get artboard or HTML slice.',
      inputSchema: {
        artboardId: z.string(),
        includeHtml: z.boolean().optional(),
        includeBoardTokens: z.boolean().optional(),
        search: z.string().optional(),
        startLine: z.number().optional(),
        endLine: z.number().optional(),
      },
    },
    async ({ artboardId, includeHtml, includeBoardTokens, search, startLine, endLine }) => {
      try {
        await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
        const artboard = await store.getArtboard(artboardId);
        if (!artboard) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
        }

        const hasSlice = search !== undefined || startLine !== undefined || endLine !== undefined;
        const slice = hasSlice
          ? sliceArtboardHtml(artboard.html, { search, startLine, endLine })
          : undefined;
        const shouldIncludeHtml = includeHtml ?? !hasSlice;

        const board = includeBoardTokens ? await store.getBoard(artboard.boardId) : null;
        const versions = (await store.listArtboardVersions(artboardId)).map(
          ({ html: _html, ...meta }) => meta,
        );

        const artboardPayload = shouldIncludeHtml
          ? artboard
          : (({ html: _html, ...meta }) => meta)(artboard);

        return okResult({
          artboard: artboardPayload,
          ...(includeBoardTokens ? { boardTokensCss: board?.tokensCss ?? '' } : {}),
          ...(slice ?? {}),
          versions,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'create_artboard',
    {
      description: 'Create or clone artboard.',
      inputSchema: {
        boardId: z.string(),
        title: z.string(),
        html: z.string().optional(),
        cloneFromArtboardId: z.string().optional(),
        edits: cloneEditsInputSchema,
        idempotencyKey: z.string().nullable().optional(),
        tokensCss: z.string().nullable().optional(),
        tweakControls: z.array(z.unknown()).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        sectionId: z.string().optional(),
        status: z.string().optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
        includeScreenshot: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({
      includeScreenshot,
      fullRes,
      tweakControls,
      html,
      cloneFromArtboardId,
      edits,
      tokensCss,
      width,
      height,
      viewportPreset,
      status,
      ...args
    }) => {
      try {
        await store.assertEntityInWorkspace('board', args.boardId, workspaceId);
        if (
          deps.runtimeConfig.mode === 'cloud' &&
          typeof args.sectionId === 'string' &&
          args.sectionId.trim().length > 0
        ) {
          await store.assertEntityInWorkspace('section', args.sectionId.trim(), workspaceId);
        }
        const validatedStatus = status !== undefined ? validateArtboardStatus(status) : undefined;
        const hasHtml = html !== undefined;
        const hasClone = cloneFromArtboardId !== undefined;
        if (hasHtml && hasClone) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'Provide either html or cloneFromArtboardId, not both.',
          );
        }
        if (!hasHtml && !hasClone) {
          throw new StoreError('VALIDATION_ERROR', 'Provide html or cloneFromArtboardId.');
        }
        if (edits !== undefined && !hasClone) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'edits on create_artboard requires cloneFromArtboardId.',
          );
        }

        let resolvedHtml: string;
        let resolvedTokensCss = tokensCss;
        let resolvedTweakControls =
          tweakControls !== undefined ? (tweakControls as unknown as TweakControl[]) : undefined;
        let resolvedWidth = width;
        let resolvedHeight = height;
        let resolvedViewportPreset = viewportPreset;

        if (hasClone) {
          const sourceId = requireNonEmptyParam(cloneFromArtboardId, 'cloneFromArtboardId');
          await store.assertEntityInWorkspace('artboard', sourceId, workspaceId);
          const sourceArtboard = await store.getArtboard(sourceId);
          if (!sourceArtboard) {
            throw new StoreError('NOT_FOUND', `Source artboard not found: ${sourceId}`);
          }
          resolvedHtml =
            edits !== undefined
              ? applyArtboardHtmlEdits(sourceArtboard.html, edits as unknown as ArtboardHtmlEdit[])
                  .html
              : sourceArtboard.html;
          if (resolvedTokensCss === undefined) {
            resolvedTokensCss = sourceArtboard.tokensCss;
          }
          if (resolvedTweakControls === undefined && sourceArtboard.tweakControls.length > 0) {
            resolvedTweakControls = sourceArtboard.tweakControls;
          }
          if (resolvedWidth === undefined) {
            resolvedWidth = sourceArtboard.width;
          }
          if (resolvedHeight === undefined) {
            resolvedHeight = sourceArtboard.height;
          }
          if (resolvedViewportPreset === undefined) {
            resolvedViewportPreset = sourceArtboard.viewportPreset;
          }
        } else {
          resolvedHtml = html!;
        }

        const artboard = await store.createArtboard({
          ...args,
          html: resolvedHtml,
          ...(deps.runtimeConfig.mode === 'cloud'
            ? {
                maxArtboards: resolveWorkspaceLimits(
                  deps.runtimeConfig,
                  deps.workspaceKind,
                  deps.workspacePlan,
                ).maxArtboards,
              }
            : {}),
          ...(resolvedTokensCss !== undefined ? { tokensCss: resolvedTokensCss } : {}),
          ...(resolvedTweakControls !== undefined ? { tweakControls: resolvedTweakControls } : {}),
          ...(resolvedWidth !== undefined ? { width: resolvedWidth } : {}),
          ...(resolvedHeight !== undefined ? { height: resolvedHeight } : {}),
          ...(resolvedViewportPreset !== undefined
            ? { viewportPreset: resolvedViewportPreset }
            : {}),
          ...(validatedStatus !== undefined ? { status: validatedStatus } : {}),
        });
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture = includeScreenshot === true;
        return await buildArtboardWriteResponse(deps, {
          artboard,
          shouldCapture,
          fullRes,
          isScreenshotFrame,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'update_artboard',
    {
      description: 'Update or patch artboard.',
      inputSchema: {
        artboardId: z.string(),
        title: z.string().optional(),
        html: z.string().optional(),
        edits: z
          .array(
            z.object({
              oldText: z.string(),
              newText: z.string(),
              replaceAll: z.boolean().optional(),
            }),
          )
          .optional(),
        tokensCss: z.string().nullable().optional(),
        tweakControls: z.array(z.unknown()).nullable().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        status: z.string().optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
        includeScreenshot: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({
      artboardId,
      includeScreenshot,
      fullRes,
      edits,
      html,
      tweakControls,
      status,
      ...rest
    }) => {
      try {
        await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
        if (html !== undefined && edits !== undefined) {
          throw new StoreError('VALIDATION_ERROR', 'Provide either html or edits, not both.');
        }
        const validatedStatus = status !== undefined ? validateArtboardStatus(status) : undefined;

        const visualInputChanged =
          html !== undefined ||
          edits !== undefined ||
          rest.tokensCss !== undefined ||
          tweakControls !== undefined;

        const artboard = await store.updateArtboard(artboardId, {
          ...rest,
          ...(validatedStatus !== undefined ? { status: validatedStatus } : {}),
          ...(html !== undefined ? { html } : {}),
          ...(edits !== undefined ? { edits } : {}),
          ...(tweakControls !== undefined
            ? { tweakControls: tweakControls as unknown as TweakControl[] | null }
            : {}),
        });
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture = visualInputChanged && includeScreenshot === true;
        return await buildArtboardWriteResponse(deps, {
          artboard,
          shouldCapture,
          fullRes,
          isScreenshotFrame,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'delete_artboard',
    {
      description: 'Delete artboard.',
      inputSchema: {
        artboardId: z.string(),
      },
    },
    async ({ artboardId }) => {
      try {
        await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
        const shouldReconcile = deps.runtimeConfig.mode === 'cloud' && deps.authStore !== undefined;
        const cutoffIso = shouldReconcile ? deps.authStore?.nowIso() : undefined;
        const candidateKeys = shouldReconcile
          ? await store.collectArtboardAssetKeys(artboardId)
          : [];
        const thumbRow =
          store instanceof SqliteCanvasStore
            ? (store
                .getDatabase()
                .prepare('SELECT asset_key FROM artboard_thumbnails WHERE artboard_id = ?')
                .get(artboardId) as { asset_key: string } | undefined)
            : undefined;
        await store.deleteArtboard(artboardId);
        if (thumbRow?.asset_key && store instanceof SqliteCanvasStore) {
          await deleteOrphanThumbnailAssets({
            db: store.getDatabase(),
            authStore: deps.authStore,
            assetStore: deps.assetStore,
            assetKeys: [thumbRow.asset_key],
          });
        }
        if (shouldReconcile && deps.authStore && candidateKeys.length > 0) {
          await reconcileWorkspaceAssets(
            {
              authStore: deps.authStore,
              assetStore: deps.assetStore,
              orphanGraceMs: deps.runtimeConfig.assetGc.orphanGraceMs,
            },
            workspaceId,
            candidateKeys,
            cutoffIso,
          );
        }
        return okResult({ deleted: true, artboardId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'inspect_artboard',
    {
      description: 'Audit and/or capture artboard.',
      inputSchema: {
        artboardId: z.string(),
        includeScreenshot: z.boolean().optional(),
        domAudit: z.boolean().optional(),
        fullPage: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({ artboardId, includeScreenshot, domAudit, fullPage, fullRes }) => {
      try {
        await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
        const wantScreenshot = includeScreenshot ?? true;
        const wantDomAudit = domAudit ?? true;

        if (!wantScreenshot && !wantDomAudit) {
          const artboard = await store.getArtboard(artboardId);
          if (!artboard) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
          const board = await store.getBoard(artboard.boardId);
          const audit = auditArtboardStatic(artboard, board?.tokensCss ?? '');
          return okResult({ artboardId, audit });
        }

        const captured = await captureArtboardScreenshot(
          store,
          screenshotRenderer,
          getBaseUrl,
          artboardId,
          {
            includeScreenshot: wantScreenshot,
            domAudit: wantDomAudit,
            fullPage: fullPage ?? false,
            fullRes: fullRes ?? false,
            timeoutMs: INSPECT_SCREENSHOT_TIMEOUT_MS,
            assetStore: deps.assetStore,
            visionContext: buildMcpVisionContext(deps),
            visionRateLimiter: deps.rateLimiter,
          },
          undefined,
          deps.runtimeConfig,
        );
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [
          {
            type: 'text',
            text: JSON.stringify({ artboardId, audit: captured.report }),
          },
        ];
        if (captured.imageBytes && captured.mimeType) {
          content.push({
            type: 'image',
            data: Buffer.from(captured.imageBytes).toString('base64'),
            mimeType: captured.mimeType,
          });
        }
        return { content };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
