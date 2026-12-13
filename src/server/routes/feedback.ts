import type { Hono } from 'hono';
import {
  type BriefFidelity,
  type BriefIntent,
  type BriefStatus,
  type CommentStatus,
  type CreateBoardNoteInput,
  type CreateBoardSectionInput,
  type CreateCommentInput,
  StoreError,
  type UpdateBoardNoteInput,
  type UpdateBoardSectionInput,
} from '../../shared/types.js';
import { assertWorkspaceRole, getRequestPrincipal } from '../auth-middleware.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

export function mountFeedbackRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store } = deps;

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
      const principal = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, principal.workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const authorName =
        typeof principal.userName === 'string' && principal.userName.trim().length > 0
          ? principal.userName.trim().slice(0, 60)
          : null;
      const comment = await store.createComment({
        artboardId,
        selector: body.selector as string,
        elementSnippet: body.elementSnippet as string,
        xPct: body.xPct as number,
        yPct: body.yPct as number,
        tag: body.tag as CreateCommentInput['tag'],
        wPct: body.wPct as number | null | undefined,
        hPct: body.hPct as number | null | undefined,
        body: body.body as string,
        authorUserId: principal.mode === 'cloud' ? principal.userId : null,
        authorName,
        authorType: principal.workspaceKind === 'team' ? 'member' : 'owner',
      });
      return c.json({ comment }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/comments/:commentId/resolve', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const commentId = c.req.param('commentId');
      await store.assertEntityInWorkspace('comment', commentId, principal.workspaceId);
      const existing = await store.getComment(commentId);
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
      }
      if (principal.workspaceRole === 'viewer' && existing.authorUserId !== principal.userId) {
        throw new StoreError('FORBIDDEN', 'You can only change your own comments.');
      }
      const comment = await store.resolveComment(commentId);
      return c.json({ comment });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/comments/:commentId/reopen', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const commentId = c.req.param('commentId');
      await store.assertEntityInWorkspace('comment', commentId, principal.workspaceId);
      const existing = await store.getComment(commentId);
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
      }
      if (principal.workspaceRole === 'viewer' && existing.authorUserId !== principal.userId) {
        throw new StoreError('FORBIDDEN', 'You can only change your own comments.');
      }
      const comment = await store.reopenComment(commentId);
      return c.json({ comment });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/comments/:commentId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const commentId = c.req.param('commentId');
      await store.assertEntityInWorkspace('comment', commentId, principal.workspaceId);
      const existing = await store.getComment(commentId);
      if (!existing) {
        throw new StoreError('NOT_FOUND', `Comment not found: ${commentId}`);
      }
      if (principal.workspaceRole === 'viewer' && existing.authorUserId !== principal.userId) {
        throw new StoreError('FORBIDDEN', 'You can only change your own comments.');
      }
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const briefId = c.req.param('briefId');
      await store.assertEntityInWorkspace('brief', briefId, workspaceId);
      const body = await readJsonBody<{ status?: unknown; prompt?: unknown }>(c);
      const brief = await store.updateBoardBrief(briefId, {
        ...(body.status !== undefined ? { status: body.status as BriefStatus } : {}),
        ...(body.prompt !== undefined ? { prompt: body.prompt as string } : {}),
      });
      return c.json({ brief });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/briefs/:briefId', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const briefId = c.req.param('briefId');
      await store.assertEntityInWorkspace('brief', briefId, workspaceId);
      await store.deleteBoardBrief(briefId);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const sectionId = c.req.param('sectionId');
      await store.assertEntityInWorkspace('section', sectionId, workspaceId);
      await store.deleteBoardSection(sectionId);
      return c.json({ deleted: true });
    } catch (err) {
      return handleError(c, err);
    }
  });
}
