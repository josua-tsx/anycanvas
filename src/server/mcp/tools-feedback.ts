import { basename } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { resolveEffectiveTokens, resolveEffectiveTweakValue } from '../../shared/css-tokens.js';
import { StoreError } from '../../shared/types.js';
import type { StoredAsset } from '../asset-store.js';
import { AssetError } from '../assets.js';
import { buildHandoffBundle } from '../handoff.js';
import {
  ingestBoardReference,
  ingestRawBoardReference,
  readValidatedBinaryFile,
  splitAssetIntoGrid,
  uploadBinaryAsset,
} from '../quality-service.js';
import { assertCapability, CapabilityDisabledError } from '../runtime-config.js';
import { mintAssetUploadLink, mintReferenceUploadLink } from '../upload-link.js';
import { createWorkspaceAssetQuotaContext } from '../workspace-quota.js';
import {
  assertMcpWriteRole,
  buildMcpVisionContext,
  errorResult,
  loadReferencePalette,
  okResult,
  projectBoardSummary,
  projectReferenceSummary,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
} from './helpers.js';

const DEFAULT_MAX_TEXT_CHARS = 4000;
const DEFAULT_MAX_PDF_PAGES = 2;

function summarizeHtmlFeatures(html: string) {
  return {
    hasCanvas: /<canvas[\s>]/i.test(html),
    hasScript: /<script[\s>]/i.test(html),
    svgCount: (html.match(/<svg[\s>]/gi) ?? []).length,
    keyframeCount: (html.match(/@keyframes\b/gi) ?? []).length,
  };
}

export function registerFeedbackTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId, assetStore, screenshotRenderer, getBaseUrl } = deps;

  server.registerTool(
    'board_feedback',
    {
      description: 'Get or resolve board feedback.',
      inputSchema: {
        action: z.enum(['get', 'resolve']),
        boardId: z.string(),
        artboardId: z.string().optional(),
        includeTokens: z.boolean().optional(),
        includeFlows: z.boolean().optional(),
        commentIds: z.array(z.string()).optional(),
      },
    },
    async ({ boardId, action, artboardId, includeTokens, includeFlows, commentIds }) => {
      try {
        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        const board = await store.getBoard(boardId);
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }

        if (action === 'resolve') {
          assertMcpWriteRole(deps);
          const hasComments = Array.isArray(commentIds) && commentIds.length > 0;
          if (!hasComments) {
            throw new StoreError('VALIDATION_ERROR', 'Provide at least one commentId to resolve.');
          }
          for (const id of commentIds) {
            if (typeof id !== 'string' || id.trim().length === 0) {
              continue;
            }
            const trimmed = id.trim();
            await store.assertEntityInWorkspace('comment', trimmed, workspaceId);
            const comment = await store.getComment(trimmed);
            if (!comment) {
              throw new StoreError('NOT_FOUND', `Comment not found: ${trimmed}`);
            }
            if (comment.boardId !== boardId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `Comment ${trimmed} does not belong to board ${boardId}`,
              );
            }
          }
          const result = await store.resolveFeedbackBatch({ commentIds });
          return okResult(result);
        }

        if (artboardId !== undefined) {
          if (deps.runtimeConfig.mode === 'cloud') {
            await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
          }
          const targetArtboard = await store.getArtboard(artboardId);
          if (!targetArtboard) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
          if (targetArtboard.boardId !== boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Artboard ${artboardId} does not belong to board ${boardId}`,
            );
          }
        }

        const wantTokens = includeTokens === true;
        const wantFlows = includeFlows === true;

        const [artboards, openComments, flows] = await Promise.all([
          store.listArtboards(boardId),
          store.listComments(boardId, {
            status: 'open',
            ...(artboardId !== undefined ? { artboardId } : {}),
          }),
          wantFlows ? store.listFlows(boardId) : Promise.resolve([]),
        ]);

        const scopedArtboards =
          artboardId !== undefined ? artboards.filter((a) => a.id === artboardId) : artboards;

        const artboardTokenOverrides = wantTokens
          ? scopedArtboards
              .filter((a): a is typeof a & { tokensCss: string } => a.tokensCss !== null)
              .map((a) => ({
                artboardId: a.id,
                title: a.title,
                tokensCss: a.tokensCss,
              }))
          : undefined;

        const openAuditIssues = scopedArtboards
          .map((a) => {
            const report = auditArtboardStatic(a, board.tokensCss, {
              neutralSkill: board.designSkillId === 'neutral',
            });
            return {
              artboardId: a.id,
              title: a.title,
              score: report.score,
              issues: report.issues,
            };
          })
          .filter((entry) => entry.issues.length > 0);

        const artboardTweakStates = scopedArtboards
          .filter((a) => a.tweakControls.length > 0)
          .map((a) => {
            const effectiveByName = new Map(
              resolveEffectiveTokens(a.html, board.tokensCss, a.tokensCss, a.tweakControls).map(
                (t) => [t.name, t],
              ),
            );
            const nonDefaultControls = a.tweakControls
              .map((control) => ({
                id: control.id,
                label: control.label,
                target: control.target,
                value: resolveEffectiveTweakValue(control, effectiveByName),
                defaultValue: control.defaultValue,
              }))
              .filter((c) => c.value !== c.defaultValue);
            return {
              artboardId: a.id,
              title: a.title,
              controls: nonDefaultControls,
            };
          })
          .filter((entry) => entry.controls.length > 0);

        const rawNotes = await store.listBoardNotes(board.id);
        const notes = rawNotes.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          color: n.color,
          updatedAt: n.updatedAt,
        }));

        return okResult({
          boardId: board.id,
          prototypeStartArtboardId: board.prototypeStartArtboardId,
          ...(wantTokens ? { tokensCss: board.tokensCss, artboardTokenOverrides } : {}),
          artboardTweakStates,
          openComments,
          notes,
          openAuditIssues,
          ...(wantFlows ? { flows } : {}),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'board_references',
    {
      description: 'List/get/add refs or upload asset.',
      inputSchema: {
        action: z.enum(['list', 'get', 'add', 'upload_asset']),
        boardId: z.string().optional(),
        referenceId: z.string().optional(),
        localPath: z.string().optional(),
        dataUrl: z.string().optional(),
        filename: z.string().optional(),
        role: z.string().optional(),
        grid: z.number().optional(),
        maxTextChars: z.number().optional(),
        textOffset: z.number().optional(),
        maxPages: z.number().optional(),
        pages: z.array(z.number()).optional(),
        includeImages: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'upload_asset') {
          assertMcpWriteRole(deps);
          const hasLocalPath =
            typeof args.localPath === 'string' && args.localPath.trim().length > 0;
          const hasDataUrl = typeof args.dataUrl === 'string' && args.dataUrl.trim().length > 0;
          if (
            (!hasLocalPath && !hasDataUrl) ||
            (hasLocalPath && !deps.runtimeConfig.capabilities.localFs)
          ) {
            return okResult(mintAssetUploadLink(deps, { grid: args.grid }));
          }
          const quota = createWorkspaceAssetQuotaContext(
            deps.runtimeConfig,
            deps.authStore,
            workspaceId,
            deps.workspaceKind,
            deps.workspacePlan,
          );
          let stored: StoredAsset;
          try {
            stored = await uploadBinaryAsset(
              assetStore,
              {
                localPath: args.localPath,
                dataUrl: args.dataUrl,
              },
              deps.runtimeConfig,
              quota,
            );
          } catch (err) {
            const needsLink =
              err instanceof CapabilityDisabledError ||
              (err instanceof AssetError && err.code === 'CORRUPT_IMAGE');
            return errorResult(
              err,
              needsLink ? mintAssetUploadLink(deps, { grid: args.grid }) : undefined,
            );
          }
          if (args.grid !== undefined) {
            const tiles = await splitAssetIntoGrid(assetStore, stored, args.grid, quota);
            return okResult({ ...stored, tiles: tiles.map((t) => t.url) });
          }
          return okResult(stored);
        }

        if (args.action === 'add') {
          assertMcpWriteRole(deps);
          const boardId = requireNonEmptyParam(args.boardId, 'boardId');
          await store.assertEntityInWorkspace('board', boardId, workspaceId);
          const hasLocalPath =
            typeof args.localPath === 'string' && args.localPath.trim().length > 0;
          const hasDataUrl = typeof args.dataUrl === 'string' && args.dataUrl.trim().length > 0;
          if (
            (!hasLocalPath && !hasDataUrl) ||
            (hasLocalPath && !deps.runtimeConfig.capabilities.localFs)
          ) {
            const filename = requireNonEmptyParam(
              args.filename?.trim() || (hasLocalPath ? basename(args.localPath!.trim()) : ''),
              'filename',
            );
            return okResult(mintReferenceUploadLink(deps, { boardId, filename, role: args.role }));
          }
          const quota = createWorkspaceAssetQuotaContext(
            deps.runtimeConfig,
            deps.authStore,
            workspaceId,
            deps.workspaceKind,
            deps.workspacePlan,
          );
          const visionOptions = {
            visionContext: buildMcpVisionContext(deps),
            visionRateLimiter: deps.rateLimiter,
          };
          if (hasLocalPath) {
            assertCapability(
              deps.runtimeConfig,
              'localFs',
              'Adding a board reference from localPath',
              'Pass the file as a base64 `dataUrl` instead.',
            );
            const bytes = await readValidatedBinaryFile(args.localPath!);
            const filename = args.filename?.trim() || basename(args.localPath!.trim());
            const reference = await ingestRawBoardReference(
              store,
              assetStore,
              screenshotRenderer,
              boardId,
              { bytes, filename, role: args.role },
              deps.runtimeConfig,
              quota,
              visionOptions,
            );
            return okResult({ reference: projectReferenceSummary(reference) });
          }
          try {
            const reference = await ingestBoardReference(
              store,
              assetStore,
              screenshotRenderer,
              boardId,
              { dataUrl: args.dataUrl, filename: args.filename, role: args.role },
              deps.runtimeConfig,
              quota,
              visionOptions,
            );
            return okResult({ reference: projectReferenceSummary(reference) });
          } catch (err) {
            const needsLink = err instanceof AssetError && err.code === 'CORRUPT_IMAGE';
            const linkExtra =
              needsLink && typeof args.filename === 'string' && args.filename.trim().length > 0
                ? mintReferenceUploadLink(deps, {
                    boardId,
                    filename: args.filename.trim(),
                    role: args.role,
                  })
                : undefined;
            return errorResult(err, linkExtra);
          }
        }

        if (args.action === 'list') {
          const boardId = requireNonEmptyParam(args.boardId, 'boardId');
          await store.assertEntityInWorkspace('board', boardId, workspaceId);
          const board = await store.getBoard(boardId);
          if (!board) {
            throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
          }
          const references = await store.listBoardReferences(boardId);
          return okResult({ references: references.map(projectReferenceSummary) });
        }

        const referenceId = requireNonEmptyParam(args.referenceId, 'referenceId');
        await store.assertEntityInWorkspace('reference', referenceId, workspaceId);
        const ref = await store.getBoardReference(referenceId);
        if (!ref) {
          throw new StoreError('NOT_FOUND', `Reference not found: ${referenceId}`);
        }

        const maxTextChars = args.maxTextChars ?? DEFAULT_MAX_TEXT_CHARS;
        if (!Number.isInteger(maxTextChars) || maxTextChars < 1) {
          throw new StoreError('VALIDATION_ERROR', 'maxTextChars must be a positive integer');
        }
        const textOffset = args.textOffset ?? 0;
        if (!Number.isInteger(textOffset) || textOffset < 0) {
          throw new StoreError('VALIDATION_ERROR', 'textOffset must be a non-negative integer');
        }

        const maxPages = args.maxPages ?? DEFAULT_MAX_PDF_PAGES;
        if (!Number.isInteger(maxPages) || maxPages < 1) {
          throw new StoreError('VALIDATION_ERROR', 'maxPages must be a positive integer');
        }

        const wantImages = args.includeImages ?? true;
        const totalChars = ref.extractedText?.length ?? 0;
        const slicedText =
          ref.extractedText !== null
            ? ref.extractedText.slice(textOffset, textOffset + maxTextChars)
            : null;
        const truncated = ref.extractedText !== null && textOffset + maxTextChars < totalChars;

        let selectedPages: number[] = [];
        const totalPages = ref.kind === 'pdf' ? ref.previewAssetKeys.length : 0;

        if (args.pages !== undefined) {
          if (ref.kind !== 'pdf') {
            throw new StoreError(
              'VALIDATION_ERROR',
              'pages parameter is only supported for PDF references',
            );
          }
          if (args.pages.length === 0) {
            throw new StoreError('VALIDATION_ERROR', 'pages must not be empty');
          }
          if (totalPages === 0) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `PDF reference ${ref.id} has no rendered preview pages`,
            );
          }
          const seen = new Set<number>();
          for (const pageNo of args.pages) {
            if (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > totalPages) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `pages entry ${String(pageNo)} is out of range (1..${totalPages})`,
              );
            }
            if (!seen.has(pageNo)) {
              seen.add(pageNo);
              selectedPages.push(pageNo);
            }
          }
        } else if (ref.kind === 'pdf' && totalPages > 0) {
          const count = Math.min(totalPages, maxPages);
          selectedPages = Array.from({ length: count }, (_, idx) => idx + 1);
        }

        const imageBlocks: Array<{ type: 'image'; data: string; mimeType: string }> = [];
        const returnedPages: number[] = [];

        if (wantImages) {
          if (ref.kind === 'image' && ref.assetKey) {
            const binary = await assetStore.get(ref.assetKey);
            if (!binary) {
              throw new StoreError(
                'NOT_FOUND',
                `Image asset missing on disk for reference ${ref.id}`,
              );
            }
            imageBlocks.push({
              type: 'image',
              data: Buffer.from(binary.bytes).toString('base64'),
              mimeType: binary.mimeType,
            });
          } else if (ref.kind === 'pdf') {
            for (const pageNo of selectedPages) {
              const key = ref.previewAssetKeys[pageNo - 1];
              const pageBin = key ? await assetStore.get(key) : null;
              if (!pageBin) {
                throw new StoreError(
                  'NOT_FOUND',
                  `PDF preview page ${pageNo} missing on disk for reference ${ref.id}`,
                );
              }
              imageBlocks.push({
                type: 'image',
                data: Buffer.from(pageBin.bytes).toString('base64'),
                mimeType: pageBin.mimeType,
              });
              returnedPages.push(pageNo);
            }
          }
        }

        const palette =
          ref.kind === 'image' || ref.kind === 'pdf'
            ? await loadReferencePalette(assetStore, ref)
            : null;
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [
          {
            type: 'text',
            text: JSON.stringify({
              ...(palette ? { palette } : {}),
              id: ref.id,
              boardId: ref.boardId,
              filename: ref.filename,
              role: ref.role,
              kind: ref.kind,
              status: ref.status,
              statusNote: ref.statusNote,
              extractedText: slicedText,
              totalChars,
              truncated,
              ...(ref.kind === 'pdf'
                ? {
                    totalPages,
                    returnedPages: wantImages ? returnedPages : [],
                  }
                : {}),
            }),
          },
          ...imageBlocks,
        ];

        return { content };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'export_handoff',
    {
      description: 'Export handoff JSON.',
      inputSchema: {
        boardId: z.string(),
        pageId: z.string().optional(),
        artboardIds: z.array(z.string()).optional(),
        status: z.string().optional(),
        includeHtml: z.boolean().optional(),
        includePreviews: z.boolean().optional(),
      },
    },
    async ({ boardId, pageId, artboardIds, status, includeHtml, includePreviews }) => {
      try {
        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        if (
          deps.runtimeConfig.mode === 'cloud' &&
          typeof pageId === 'string' &&
          pageId.trim().length > 0
        ) {
          await store.assertEntityInWorkspace('page', pageId.trim(), workspaceId);
        }
        if (deps.runtimeConfig.mode === 'cloud' && Array.isArray(artboardIds)) {
          for (const id of artboardIds) {
            if (typeof id === 'string' && id.trim().length > 0) {
              await store.assertEntityInWorkspace('artboard', id.trim(), workspaceId);
            }
          }
        }
        const quota = createWorkspaceAssetQuotaContext(
          deps.runtimeConfig,
          deps.authStore,
          workspaceId,
          deps.workspaceKind,
          deps.workspacePlan,
        );
        const bundle = await buildHandoffBundle(
          store,
          {
            boardId,
            ...(pageId !== undefined ? { pageId } : {}),
            artboardIds,
            status,
            includePreviews: includePreviews ?? false,
          },
          {
            assetStore,
            screenshotRenderer,
            getBaseUrl,
            previewFormat: 'jpeg',
            quota,
            runtimeConfig: deps.runtimeConfig,
            visionContext: buildMcpVisionContext(deps),
            visionRateLimiter: deps.rateLimiter,
          },
        );
        const { payload, previewImages } = bundle;
        const wantHtml = includeHtml ?? true;
        const jsonPayload = {
          board: projectBoardSummary(payload.board),
          designMd: payload.designMd,
          tokensCss: payload.tokensCss,
          notes: payload.notes,
          sections: payload.sections,
          assets: payload.assets,
          handoffChecklist: payload.handoffChecklist,
          scope: payload.scope,
          warnings: payload.warnings,
          ...(payload.previews !== undefined ? { previews: payload.previews } : {}),
          artboards: wantHtml
            ? payload.artboards
            : payload.artboards.map(({ html, ...rest }) => ({
                ...rest,
                htmlBytes: Buffer.byteLength(html, 'utf8'),
                htmlFeatures: summarizeHtmlFeatures(html),
              })),
          resolvedComments: payload.resolvedComments,
          flows: payload.flows,
        };
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [{ type: 'text', text: JSON.stringify(jsonPayload) }];
        if (payload.previews) {
          for (const meta of payload.previews) {
            const img = previewImages.get(meta.filename);
            if (img) {
              content.push({
                type: 'image',
                data: Buffer.from(img.bytes).toString('base64'),
                mimeType: img.mimeType,
              });
            }
          }
        }
        return { content };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
