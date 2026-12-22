import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import {
  type ArtboardHtmlEdit,
  applyArtboardHtmlEdits,
  sliceArtboardHtml,
} from '../../shared/artboard-html-patch.js';
import { type BoardReference, StoreError, type TweakControl } from '../../shared/types.js';
import { deleteOrphanThumbnailAssets, reconcileWorkspaceAssets } from '../asset-gc.js';
import { captureArtboardScreenshot } from '../quality-service.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import { validateArtboardStatus } from '../store/store-validators.js';
import { scheduleArtboardTailwindPrewarm } from '../tailwind-compiler.js';
import { resolveWorkspaceLimits } from '../workspace-quota.js';
import {
  normalizeAgentScreen,
  normalizeAgentTweakControl,
  parseJsonStringItem,
} from './agent-input.js';
import {
  artboardEditSchema,
  assertMcpWriteRole,
  buildArtboardWriteResponse,
  buildMcpVisionContext,
  errorResult,
  flowInputSchema,
  INSPECT_SCREENSHOT_TIMEOUT_MS,
  okResult,
  projectArtboardSummary,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
  screenInputSchema,
  sourceSchema,
  tweakControlInputSchema,
  viewportPresetSchema,
} from './helpers.js';
import { compareWithReference } from './reference-compare.js';

export function registerArtboardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId, screenshotRenderer, getBaseUrl } = deps;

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
          ...(hasSlice ? { versionCount: versions.length } : { versions }),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'create_artboards',
    {
      description: 'Create or clone artboards.',
      inputSchema: {
        boardId: z.string(),
        pageId: z.string().optional(),
        sectionId: z.string().optional(),
        screens: z.array(screenInputSchema),
        flows: z.array(flowInputSchema).optional(),
        prototypeStartRef: z.string().optional(),
        decidedRef: z.string().optional(),
        includeScreenshot: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({
      boardId,
      pageId,
      sectionId,
      screens,
      flows,
      prototypeStartRef,
      decidedRef,
      includeScreenshot,
      fullRes,
    }) => {
      try {
        assertMcpWriteRole(deps);
        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        const resolvedPageId =
          pageId !== undefined ? requireNonEmptyParam(pageId, 'pageId') : undefined;
        const resolvedSectionId =
          sectionId !== undefined ? requireNonEmptyParam(sectionId, 'sectionId') : undefined;
        if (!Array.isArray(screens) || screens.length === 0) {
          throw new StoreError('VALIDATION_ERROR', 'screens must contain at least 1 item.');
        }
        if (screens.length > 12) {
          throw new StoreError('VALIDATION_ERROR', 'screens must contain at most 12 items.');
        }
        if (includeScreenshot === true && screens.length > 1) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'includeScreenshot: true is only allowed when screens.length === 1; use inspect_artboard instead.',
          );
        }

        const resolvedScreens = [];
        for (const item of screens) {
          const rawScreen = normalizeAgentScreen(item);
          if (!rawScreen || typeof rawScreen !== 'object' || Array.isArray(rawScreen)) {
            const got = Array.isArray(rawScreen)
              ? 'array'
              : rawScreen === null
                ? 'null'
                : typeof rawScreen;
            throw new StoreError(
              'VALIDATION_ERROR',
              `Each screens[] item must be an object like { title, html } (got ${got}).`,
            );
          }
          const screen = rawScreen as {
            ref?: string;
            title?: string;
            html?: string;
            cloneFromArtboardId?: string;
            edits?: unknown[];
            idempotencyKey?: string | null;
            tokensCss?: string | null;
            tweakControls?: unknown[];
            x?: number;
            y?: number;
            width?: number;
            height?: number;
            viewportPreset?: 'desktop' | 'tablet' | 'mobile';
            status?: string;
            source?: Record<string, string>;
            note?: string | null;
          };
          const {
            tweakControls,
            html,
            cloneFromArtboardId,
            edits,
            tokensCss,
            width,
            height,
            viewportPreset,
            status,
            ...rest
          } = screen;
          const title = requireNonEmptyParam(rest.title, 'screens[].title');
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
              'edits on create_artboards requires cloneFromArtboardId.',
            );
          }

          let resolvedHtml: string;
          let resolvedTokensCss = tokensCss;
          let resolvedTweakControls = Array.isArray(tweakControls)
            ? (tweakControls.map(normalizeAgentTweakControl) as TweakControl[])
            : (tweakControls as TweakControl[] | undefined);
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
                ? applyArtboardHtmlEdits(
                    sourceArtboard.html,
                    edits as unknown as ArtboardHtmlEdit[],
                  ).html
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

          resolvedScreens.push({
            ...(rest.ref !== undefined ? { ref: rest.ref } : {}),
            title,
            html: resolvedHtml,
            ...(rest.idempotencyKey !== undefined ? { idempotencyKey: rest.idempotencyKey } : {}),
            ...(rest.x !== undefined ? { x: rest.x } : {}),
            ...(rest.y !== undefined ? { y: rest.y } : {}),
            ...(rest.source !== undefined ? { source: rest.source } : {}),
            ...(rest.note !== undefined ? { note: rest.note } : {}),
            ...(resolvedTokensCss !== undefined ? { tokensCss: resolvedTokensCss } : {}),
            ...(resolvedTweakControls !== undefined
              ? { tweakControls: resolvedTweakControls }
              : {}),
            ...(resolvedWidth !== undefined ? { width: resolvedWidth } : {}),
            ...(resolvedHeight !== undefined ? { height: resolvedHeight } : {}),
            ...(resolvedViewportPreset !== undefined
              ? { viewportPreset: resolvedViewportPreset }
              : {}),
            ...(validatedStatus !== undefined ? { status: validatedStatus } : {}),
          });
        }

        const parsedFlows = Array.isArray(flows)
          ? flows.map((item) => {
              const raw = parseJsonStringItem(item);
              if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
                throw new StoreError('VALIDATION_ERROR', 'Each flows[] item must be an object.');
              }
              return raw as {
                fromRef?: string;
                fromArtboardId?: string;
                toRef?: string;
                toArtboardId?: string;
                triggerSelector?: string;
                triggerSnippet?: string;
                label?: string;
                transition?: string;
              };
            })
          : undefined;

        const batch = await store.createArtboardsBatch({
          boardId,
          ...(resolvedPageId !== undefined ? { pageId: resolvedPageId } : {}),
          ...(resolvedSectionId !== undefined ? { sectionId: resolvedSectionId } : {}),
          screens: resolvedScreens,
          ...(parsedFlows !== undefined ? { flows: parsedFlows } : {}),
          ...(prototypeStartRef !== undefined ? { prototypeStartRef } : {}),
          ...(decidedRef !== undefined ? { decidedRef } : {}),
          ...(deps.runtimeConfig.mode === 'cloud'
            ? {
                maxArtboards: resolveWorkspaceLimits(
                  deps.runtimeConfig,
                  deps.workspaceKind,
                  deps.workspacePlan,
                ).maxArtboards,
              }
            : {}),
        });

        const last = batch.artboards[batch.artboards.length - 1]!;
        scheduleArtboardTailwindPrewarm(batch.artboards.map((a) => a.html));
        const shouldCapture = includeScreenshot === true && batch.artboards.length === 1;
        const writeResult = await buildArtboardWriteResponse(deps, {
          artboard: last,
          shouldCapture,
          fullRes,
          isScreenshotFrame: last.source?.agent === 'screenshot',
        });
        const firstText = writeResult.content.find((block) => block.type === 'text');
        if (firstText && firstText.type === 'text') {
          const parsed = JSON.parse(firstText.text) as Record<string, unknown>;
          firstText.text = JSON.stringify({
            ...parsed,
            artboards: batch.artboards.map(projectArtboardSummary),
            flows: batch.flows,
            board: {
              id: batch.board.id,
              decidedArtboardId: batch.board.decidedArtboardId,
              prototypeStartArtboardId: batch.board.prototypeStartArtboardId,
            },
          });
        }
        return writeResult;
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
        pageId: z.string().optional(),
        title: z.string().optional(),
        html: z.string().optional(),
        edits: z.array(artboardEditSchema).optional(),
        tokensCss: z.string().nullable().optional(),
        tweakControls: z.array(tweakControlInputSchema).optional(),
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
      pageId,
      includeScreenshot,
      fullRes,
      edits,
      html,
      tweakControls,
      status,
      ...rest
    }) => {
      try {
        assertMcpWriteRole(deps);
        await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
        const resolvedPageId =
          pageId !== undefined ? requireNonEmptyParam(pageId, 'pageId') : undefined;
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
          ...(resolvedPageId !== undefined ? { pageId: resolvedPageId } : {}),
          ...(validatedStatus !== undefined ? { status: validatedStatus } : {}),
          ...(html !== undefined ? { html } : {}),
          ...(edits !== undefined ? { edits } : {}),
          ...(tweakControls !== undefined
            ? {
                tweakControls: (tweakControls?.map(normalizeAgentTweakControl) ?? null) as
                  | TweakControl[]
                  | null,
              }
            : {}),
        });
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        if (html !== undefined || edits !== undefined) {
          scheduleArtboardTailwindPrewarm([artboard.html]);
        }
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
        assertMcpWriteRole(deps);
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
      description: 'Audit/capture artboard (vs referenceId).',
      inputSchema: {
        artboardId: z.string(),
        referenceId: z.string().optional(),
        includeScreenshot: z.boolean().optional(),
        domAudit: z.boolean().optional(),
        fullPage: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({ artboardId, referenceId, includeScreenshot, domAudit, fullPage, fullRes }) => {
      try {
        await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
        let reference: BoardReference | null = null;
        if (referenceId !== undefined) {
          await store.assertEntityInWorkspace('reference', referenceId, workspaceId);
          reference = await store.getBoardReference(referenceId);
          if (!reference) {
            throw new StoreError('NOT_FOUND', `Reference not found: ${referenceId}`);
          }
        }
        const wantScreenshot = reference ? true : (includeScreenshot ?? true);
        const wantDomAudit = domAudit ?? true;

        if (!wantScreenshot && !wantDomAudit) {
          const artboard = await store.getArtboard(artboardId);
          if (!artboard) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
          const board = await store.getBoard(artboard.boardId);
          const audit = auditArtboardStatic(artboard, board?.tokensCss ?? '', {
            neutralSkill: board?.designSkillId === 'neutral',
          });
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
        if (reference && captured.imageBytes && captured.mimeType) {
          return compareWithReference(
            deps.assetStore,
            reference,
            artboardId,
            captured.report,
            captured.imageBytes,
            captured.mimeType,
          );
        }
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
