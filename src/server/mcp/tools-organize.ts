import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { SECTION_COLOR_IDS } from '../../shared/section-colors.js';
import { StoreError } from '../../shared/types.js';
import { deleteOrphanThumbnailAssets, reconcileWorkspaceAssets } from '../asset-gc.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import { collectPageThumbnailAssetKeys } from '../thumbnail-enrichment.js';
import {
  assertMcpWriteRole,
  errorResult,
  okResult,
  projectArtboardSummary,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
} from './helpers.js';

const organizeSectionInputSchema = z.object({
  title: z.string(),
  color: z.enum(SECTION_COLOR_IDS).optional(),
  artboardIds: z.array(z.string()),
});

export function registerOrganizeTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId } = deps;

  server.registerTool(
    'organize_board',
    {
      description: 'Manage pages and auto-layout sections.',
      inputSchema: {
        action: z.enum(['create_page', 'update_page', 'delete_page', 'reorder_pages', 'organize']),
        boardId: z.string(),
        pageId: z.string().optional(),
        name: z.string().optional(),
        pageIds: z.array(z.string()).optional(),
        sections: z.array(organizeSectionInputSchema).optional(),
      },
    },
    async (args) => {
      try {
        assertMcpWriteRole(deps);
        const boardId = requireNonEmptyParam(args.boardId, 'boardId');
        await store.assertEntityInWorkspace('board', boardId, workspaceId);

        if (args.action === 'create_page') {
          const name = requireNonEmptyParam(args.name, 'name');
          const page = await store.createBoardPage({ boardId, name });
          return okResult({ page });
        }

        if (args.action === 'update_page') {
          const pageId = requireNonEmptyParam(args.pageId, 'pageId');
          const name = requireNonEmptyParam(args.name, 'name');
          await store.assertEntityInWorkspace('page', pageId, workspaceId);
          const existing = await store.getBoardPage(pageId);
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Page not found: ${pageId}`);
          }
          if (existing.boardId !== boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Page ${pageId} does not belong to board ${boardId}`,
            );
          }
          const page = await store.updateBoardPage(pageId, { name });
          return okResult({ page });
        }

        if (args.action === 'delete_page') {
          const pageId = requireNonEmptyParam(args.pageId, 'pageId');
          await store.assertEntityInWorkspace('page', pageId, workspaceId);
          const existing = await store.getBoardPage(pageId);
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Page not found: ${pageId}`);
          }
          if (existing.boardId !== boardId) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Page ${pageId} does not belong to board ${boardId}`,
            );
          }

          const shouldReconcile =
            deps.runtimeConfig.mode === 'cloud' && deps.authStore !== undefined;
          const cutoffIso = shouldReconcile ? deps.authStore?.nowIso() : undefined;
          const candidateKeys = shouldReconcile ? await store.collectPageAssetKeys(pageId) : [];
          const thumbKeys = collectPageThumbnailAssetKeys(store, pageId);

          await store.deleteBoardPage(pageId);

          if (thumbKeys.length > 0 && store instanceof SqliteCanvasStore) {
            await deleteOrphanThumbnailAssets({
              db: store.getDatabase(),
              authStore: deps.authStore,
              assetStore: deps.assetStore,
              assetKeys: thumbKeys,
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
          return okResult({ deleted: true, pageId });
        }

        if (args.action === 'reorder_pages') {
          if (!Array.isArray(args.pageIds) || args.pageIds.length === 0) {
            throw new StoreError(
              'VALIDATION_ERROR',
              'pageIds must be a non-empty array of page IDs',
            );
          }
          for (const rawId of args.pageIds) {
            const trimmed = requireNonEmptyParam(rawId, 'pageIds[]');
            await store.assertEntityInWorkspace('page', trimmed, workspaceId);
          }
          const pages = await store.reorderBoardPages(boardId, args.pageIds);
          return okResult({ pages });
        }

        // action === 'organize'
        if (!Array.isArray(args.sections)) {
          throw new StoreError('VALIDATION_ERROR', 'sections is required for organize');
        }
        const pageId =
          args.pageId !== undefined ? requireNonEmptyParam(args.pageId, 'pageId') : undefined;
        const result = await store.organizeBoard({
          boardId,
          ...(pageId !== undefined ? { pageId } : {}),
          sections: args.sections,
        });
        return okResult({
          page: result.page,
          sections: result.sections,
          artboards: result.artboards.map(projectArtboardSummary),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
