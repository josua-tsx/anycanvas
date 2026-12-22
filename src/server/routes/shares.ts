import type { Hono } from 'hono';
import {
  type CommentTag,
  type SharedBoardPayload,
  StoreError,
  type UpdateBoardShareInput,
} from '../../shared/types.js';
import { assertWorkspaceRole, getRequestPrincipal } from '../auth-middleware.js';
import { parseCookieHeader, SESSION_COOKIE_NAME } from '../oauth.js';
import {
  extractClientIp,
  getRequestRemoteAddress,
  rateLimitExceededResponse,
  SlidingWindowRateLimiter,
} from '../rate-limit.js';
import { compileArtboardTailwindCss } from '../tailwind-compiler.js';
import { enrichArtboardsWithThumbnails } from '../thumbnail-enrichment.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

const SHARE_COMMENT_BODY_MAX_BYTES = 16_384;

export function mountShareRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store, assetStore, runtimeConfig, authStore } = deps;
  const shareCommentLimiter = new SlidingWindowRateLimiter();

  const assertCloudOwner = (workspaceKind: string) => {
    if (runtimeConfig.mode !== 'cloud') {
      throw new StoreError('NOT_FOUND', 'Share links are only available in cloud mode');
    }
    if (workspaceKind === 'guest') {
      throw new StoreError(
        'QUOTA_EXCEEDED',
        'Sign in with GitHub or Google to share boards publicly.',
      );
    }
  };

  app.get('/api/boards/:boardId/share', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      assertCloudOwner(principal.workspaceKind);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, principal.workspaceId);
      const share = await store.getBoardShare(boardId);
      return c.json({ share });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.put('/api/boards/:boardId/share', async (c) => {
    try {
      const { workspaceId, workspaceKind } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      assertCloudOwner(workspaceKind);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const body = await readJsonBody<{
        enabled?: unknown;
        defaultMode?: unknown;
        allowComments?: unknown;
        allowCanvas?: unknown;
        startPageId?: unknown;
        startFlowStartId?: unknown;
      }>(c);
      const share = await store.upsertBoardShare(boardId, {
        ...(body.enabled !== undefined ? { enabled: body.enabled as boolean } : {}),
        ...(body.defaultMode !== undefined
          ? { defaultMode: body.defaultMode as UpdateBoardShareInput['defaultMode'] }
          : {}),
        ...(body.allowComments !== undefined
          ? { allowComments: body.allowComments as boolean }
          : {}),
        ...(body.allowCanvas !== undefined ? { allowCanvas: body.allowCanvas as boolean } : {}),
        ...(body.startPageId !== undefined
          ? { startPageId: body.startPageId as string | null }
          : {}),
        ...(body.startFlowStartId !== undefined
          ? { startFlowStartId: body.startFlowStartId as string | null }
          : {}),
      });
      return c.json({ share });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/share/rotate', async (c) => {
    try {
      const { workspaceId, workspaceKind } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      assertCloudOwner(workspaceKind);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const share = await store.rotateBoardShareToken(boardId);
      return c.json({ share });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/boards/:boardId/share', async (c) => {
    try {
      const { workspaceId, workspaceKind } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      assertCloudOwner(workspaceKind);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      await store.deleteBoardShare(boardId);
      return c.json({ deleted: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/shares/:token', async (c) => {
    try {
      if (runtimeConfig.mode !== 'cloud') {
        throw new StoreError('NOT_FOUND', 'Share not found');
      }
      const token = c.req.param('token');
      const share = await store.getBoardShareByToken(token);
      if (!share?.enabled) {
        throw new StoreError('NOT_FOUND', 'Share not found');
      }
      const board = await store.getBoard(share.boardId);
      if (!board) {
        throw new StoreError('NOT_FOUND', 'Share not found');
      }

      const [pages, flowStarts, artboards, flows, sections, fonts, comments] = await Promise.all([
        store.listBoardPages(board.id),
        store.listBoardFlowStarts(board.id),
        store.listArtboards(board.id),
        store.listFlows(board.id),
        store.listBoardSections(board.id),
        store.listBoardFonts(board.id),
        share.allowComments ? store.listComments(board.id) : Promise.resolve([]),
      ]);

      const validStartPageId =
        share.startPageId && pages.some((page) => page.id === share.startPageId)
          ? share.startPageId
          : null;
      const validStartFlowStartId =
        share.startFlowStartId &&
        flowStarts.some((flowStart) => flowStart.id === share.startFlowStartId)
          ? share.startFlowStartId
          : null;

      let viewerName: string | null = null;
      if (authStore) {
        const cookies = parseCookieHeader(c.req.header('cookie'));
        const sessionToken = cookies[SESSION_COOKIE_NAME] ?? '';
        const verified = authStore.verifySession(sessionToken, {
          readOnly: true,
          proEmails: deps.runtimeConfig.plans.proEmails,
        });
        if (verified && verified.workspace.kind !== 'guest') {
          viewerName = verified.user.name;
        }
      }

      const payload: SharedBoardPayload = {
        share: {
          defaultMode: share.defaultMode,
          allowComments: share.allowComments,
          allowCanvas: share.allowCanvas,
          startPageId: validStartPageId,
          startFlowStartId: validStartFlowStartId,
        },
        board: {
          id: board.id,
          name: board.name,
          tokensCss: board.tokensCss,
          prototypeStartArtboardId: board.prototypeStartArtboardId,
        },
        pages,
        flowStarts,
        artboards: enrichArtboardsWithThumbnails(store, assetStore, board, fonts, artboards),
        flows,
        sections,
        fonts,
        comments: comments.map((comment) => ({ ...comment, authorUserId: null })),
        viewerName,
      };
      return c.json(payload);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/shares/:token/artboards/:artboardId/compiled-css', async (c) => {
    try {
      if (runtimeConfig.mode !== 'cloud') {
        throw new StoreError('NOT_FOUND', 'Share not found');
      }
      const token = c.req.param('token');
      const artboardId = c.req.param('artboardId');
      const share = await store.getBoardShareByToken(token);
      if (!share?.enabled) {
        throw new StoreError('NOT_FOUND', 'Share not found');
      }
      const artboard = await store.getArtboard(artboardId);
      if (!artboard || artboard.boardId !== share.boardId) {
        throw new StoreError('NOT_FOUND', 'Artboard not found');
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

  app.post('/api/shares/:token/comments', async (c) => {
    try {
      if (runtimeConfig.mode !== 'cloud') {
        throw new StoreError('NOT_FOUND', 'Share not found');
      }
      const token = c.req.param('token');
      const share = await store.getBoardShareByToken(token);
      if (!share?.enabled) {
        throw new StoreError('NOT_FOUND', 'Share not found');
      }
      if (!share.allowComments) {
        return c.json(
          { error: 'Stakeholder commenting is disabled for this share link', code: 'FORBIDDEN' },
          403,
        );
      }

      const clientIp = extractClientIp(getRequestRemoteAddress(c), c.req.header('x-forwarded-for'));
      const ipLimit = shareCommentLimiter.consume(
        `share-comment-ip:${clientIp}`,
        runtimeConfig.shares.commentRatePerIpPerMin,
      );
      if (!ipLimit.allowed) {
        return rateLimitExceededResponse(c, ipLimit.retryAfterSec);
      }
      const shareLimit = shareCommentLimiter.consume(
        `share-comment-token:${share.id}`,
        runtimeConfig.shares.commentRatePerSharePerMin,
      );
      if (!shareLimit.allowed) {
        return rateLimitExceededResponse(c, shareLimit.retryAfterSec);
      }

      const body = await readJsonBody<{
        artboardId?: unknown;
        authorName?: unknown;
        selector?: unknown;
        elementSnippet?: unknown;
        xPct?: unknown;
        yPct?: unknown;
        tag?: unknown;
        wPct?: unknown;
        hPct?: unknown;
        body?: unknown;
      }>(c, { maxBytes: SHARE_COMMENT_BODY_MAX_BYTES });

      if (typeof body.artboardId !== 'string' || body.artboardId.trim().length === 0) {
        throw new StoreError('VALIDATION_ERROR', 'artboardId is required');
      }
      const artboard = await store.getArtboard(body.artboardId.trim());
      if (!artboard || artboard.boardId !== share.boardId) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${body.artboardId}`);
      }

      const comment = await store.createComment({
        artboardId: artboard.id,
        selector: typeof body.selector === 'string' ? body.selector : '',
        elementSnippet: typeof body.elementSnippet === 'string' ? body.elementSnippet : '',
        xPct: body.xPct as number,
        yPct: body.yPct as number,
        tag: (body.tag ?? null) as CommentTag | null,
        wPct: (body.wPct ?? null) as number | null,
        hPct: (body.hPct ?? null) as number | null,
        body: body.body as string,
        authorName: body.authorName as string,
        authorType: 'stakeholder',
        maxOpenComments: runtimeConfig.shares.maxOpenCommentsPerBoard,
      });

      return c.json({ comment }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });
}
