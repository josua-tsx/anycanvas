import type { Hono } from 'hono';
import { StoreError } from '../../shared/types.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import type { VisionWorkspaceContext } from '../vision-access.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

const MAX_ENSURE_IDS = 24;

function parseStringIdArray(value: unknown, fieldName: string): string[] {
  if (!Array.isArray(value)) {
    throw new StoreError('VALIDATION_ERROR', `${fieldName} must be an array of strings`);
  }
  if (value.length > MAX_ENSURE_IDS) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `${fieldName} cannot exceed ${MAX_ENSURE_IDS} items per request`,
    );
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new StoreError('VALIDATION_ERROR', `${fieldName} must contain non-empty strings`);
    }
    out.push(item.trim());
  }
  return out;
}

export function mountThumbnailRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store, thumbnailService } = deps;

  app.post('/api/boards/thumbnails/ensure', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const body = await readJsonBody<{ boardIds?: unknown }>(c);
      const boardIds = parseStringIdArray(body.boardIds, 'boardIds');

      for (const boardId of boardIds) {
        await store.assertEntityInWorkspace('board', boardId, principal.workspaceId);
      }

      if (boardIds.length === 0) {
        return c.json({ available: true, queuedBoardIds: [], ready: {} });
      }
      if (!thumbnailService) {
        return c.json({
          available: false,
          queuedBoardIds: [],
          ready: {},
          reason: 'Thumbnail service is unavailable.',
        });
      }

      const visionContext: VisionWorkspaceContext = {
        workspaceId: principal.workspaceId,
        workspaceKind: principal.workspaceKind,
        workspacePlan: principal.workspacePlan,
        workspaceRole: principal.workspaceRole,
      };
      const result = await thumbnailService.ensureBoardCovers(boardIds, visionContext);
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/thumbnails/ensure', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      const body = await readJsonBody<{ artboardIds?: unknown; priority?: unknown }>(c, {
        allowEmpty: true,
      });

      let artboardIds: string[] | undefined;
      if (body.artboardIds !== undefined) {
        artboardIds = parseStringIdArray(body.artboardIds, 'artboardIds');
      }
      let priority: 'high' | 'normal' = 'normal';
      if (body.priority !== undefined) {
        if (body.priority !== 'high' && body.priority !== 'normal') {
          throw new StoreError('VALIDATION_ERROR', 'priority must be "high" or "normal"');
        }
        priority = body.priority;
      }

      await store.assertEntityInWorkspace('board', boardId, principal.workspaceId);

      if (artboardIds !== undefined) {
        for (const artboardId of artboardIds) {
          await store.assertEntityInWorkspace('artboard', artboardId, principal.workspaceId);
          const artboard = await store.getArtboard(artboardId);
          if (!artboard || artboard.boardId !== boardId) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
        }
        if (artboardIds.length === 0) {
          return c.json({ available: true, queued: [], ready: {} });
        }
      } else {
        const boardArtboards = await store.listArtboards(boardId);
        if (boardArtboards.length === 0) {
          return c.json({ available: true, queued: [], ready: {} });
        }
      }

      if (!thumbnailService) {
        return c.json({
          available: false,
          queued: [],
          ready: {},
          reason: 'Thumbnail service is unavailable.',
        });
      }

      const visionContext: VisionWorkspaceContext = {
        workspaceId: principal.workspaceId,
        workspaceKind: principal.workspaceKind,
        workspacePlan: principal.workspacePlan,
        workspaceRole: principal.workspaceRole,
      };
      const result = await thumbnailService.ensureArtboards(boardId, visionContext, {
        ...(artboardIds !== undefined ? { artboardIds } : {}),
        priority,
      });
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });
}
