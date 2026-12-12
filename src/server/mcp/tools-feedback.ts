import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { resolveEffectiveTokens, resolveEffectiveTweakValue } from '../../shared/css-tokens.js';
import { StoreError } from '../../shared/types.js';
import { buildHandoffBundle } from '../handoff.js';
import { uploadBinaryAsset } from '../quality-service.js';
import { createWorkspaceAssetQuotaContext } from '../workspace-quota.js';
import {
  buildMcpVisionContext,
  errorResult,
  okResult,
  projectBoardSummary,
  projectReferenceSummary,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
} from './helpers.js';

const DEFAULT_MAX_TEXT_CHARS = 4000;
const DEFAULT_MAX_PDF_PAGES = 2;

export function registerFeedbackTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId, assetStore, screenshotRenderer, getBaseUrl } = deps;

  server.registerTool(
    'get_board_feedback',
    {
      description: 'Get feedback, briefs, and tweaks.',
      inputSchema: {
        boardId: z.string(),
        artboardId: z.string().optional(),
        includeTokens: z.boolean().optional(),
        includeFlows: z.boolean().optional(),
        briefStatus: z.enum(['pending', 'done', 'all']).optional(),
      },
    },
    async ({ boardId, artboardId, includeTokens, includeFlows, briefStatus }) => {
      try {
        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        const board = await store.getBoard(boardId);
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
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

        const effectiveBriefStatus = briefStatus ?? 'pending';
        const wantTokens = includeTokens === true;
        const wantFlows = includeFlows === true;

        const [artboards, openComments, rawBriefs, flows] = await Promise.all([
          store.listArtboards(boardId),
          store.listComments(boardId, {
            status: 'open',
            ...(artboardId !== undefined ? { artboardId } : {}),
          }),
          effectiveBriefStatus === 'all'
            ? store.listBoardBriefs(boardId)
            : store.listBoardBriefs(boardId, effectiveBriefStatus),
          wantFlows ? store.listFlows(boardId) : Promise.resolve([]),
        ]);

        const scopedArtboards =
          artboardId !== undefined ? artboards.filter((a) => a.id === artboardId) : artboards;

        const briefs =
          artboardId !== undefined
            ? rawBriefs.filter(
                (b) => b.targetArtboardIds.length === 0 || b.targetArtboardIds.includes(artboardId),
              )
            : rawBriefs;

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
            const report = auditArtboardStatic(a, board.tokensCss);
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
          briefs,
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
    'resolve_feedback',
    {
      description: 'Resolve comments and briefs.',
      inputSchema: {
        commentIds: z.array(z.string()).optional(),
        briefIds: z.array(z.string()).optional(),
      },
    },
    async ({ commentIds, briefIds }) => {
      try {
        const hasComments = Array.isArray(commentIds) && commentIds.length > 0;
        const hasBriefs = Array.isArray(briefIds) && briefIds.length > 0;
        if (!hasComments && !hasBriefs) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'Provide at least one commentId or briefId to resolve.',
          );
        }
        if (commentIds) {
          for (const id of commentIds) {
            if (typeof id === 'string' && id.trim().length > 0) {
              await store.assertEntityInWorkspace('comment', id.trim(), workspaceId);
            }
          }
        }
        if (briefIds) {
          for (const id of briefIds) {
            if (typeof id === 'string' && id.trim().length > 0) {
              await store.assertEntityInWorkspace('brief', id.trim(), workspaceId);
            }
          }
        }
        const result = await store.resolveFeedbackBatch({ commentIds, briefIds });
        return okResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'board_references',
    {
      description: 'List/get refs or upload asset.',
      inputSchema: {
        action: z.enum(['list', 'get', 'upload_asset']),
        boardId: z.string().optional(),
        referenceId: z.string().optional(),
        localPath: z.string().optional(),
        dataUrl: z.string().optional(),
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
          const quota = createWorkspaceAssetQuotaContext(
            deps.runtimeConfig,
            deps.authStore,
            workspaceId,
            deps.workspaceKind,
            deps.workspacePlan,
          );
          const stored = await uploadBinaryAsset(
            assetStore,
            {
              localPath: args.localPath,
              dataUrl: args.dataUrl,
            },
            deps.runtimeConfig,
            quota,
          );
          return okResult(stored);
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

        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [
          {
            type: 'text',
            text: JSON.stringify({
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
        sectionId: z.string().optional(),
        artboardIds: z.array(z.string()).optional(),
        status: z.string().optional(),
        includeHtml: z.boolean().optional(),
        includePreviews: z.boolean().optional(),
      },
    },
    async ({ boardId, sectionId, artboardIds, status, includeHtml, includePreviews }) => {
      try {
        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        if (
          deps.runtimeConfig.mode === 'cloud' &&
          typeof sectionId === 'string' &&
          sectionId.trim().length > 0
        ) {
          await store.assertEntityInWorkspace('section', sectionId.trim(), workspaceId);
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
            sectionId,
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
