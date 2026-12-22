import type { Hono } from 'hono';
import type {
  CreateBoardFlowStartInput,
  CreateFlowInput,
  UpdateBoardFlowStartInput,
  UpdateFlowInput,
} from '../../shared/types.js';
import { assertWorkspaceRole, getRequestPrincipal } from '../auth-middleware.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

export function mountFlowRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store } = deps;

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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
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
      assertWorkspaceRole(getRequestPrincipal(c), ['owner', 'editor']);
      const flowId = c.req.param('flowId');
      await store.assertEntityInWorkspace('flow', flowId, workspaceId);
      await store.deleteFlow(flowId);
      return c.body(null, 204);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/boards/:boardId/flow-starts', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const flowStarts = await store.listBoardFlowStarts(boardId);
      return c.json({ flowStarts });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/boards/:boardId/flow-starts', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, principal.workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      if (typeof body.artboardId === 'string' && body.artboardId.trim().length > 0) {
        await store.assertEntityInWorkspace(
          'artboard',
          body.artboardId.trim(),
          principal.workspaceId,
        );
      }
      const flowStart = await store.createBoardFlowStart({
        ...(body as unknown as Omit<CreateBoardFlowStartInput, 'boardId'>),
        boardId,
      });
      return c.json({ flowStart }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/flow-starts/:flowStartId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const flowStartId = c.req.param('flowStartId');
      await store.assertEntityInWorkspace('flow-start', flowStartId, principal.workspaceId);
      const body = await readJsonBody<Record<string, unknown>>(c);
      const flowStart = await store.updateBoardFlowStart(
        flowStartId,
        body as unknown as UpdateBoardFlowStartInput,
      );
      return c.json({ flowStart });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/flow-starts/:flowStartId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const flowStartId = c.req.param('flowStartId');
      await store.assertEntityInWorkspace('flow-start', flowStartId, principal.workspaceId);
      await store.deleteBoardFlowStart(flowStartId);
      return c.body(null, 204);
    } catch (err) {
      return handleError(c, err);
    }
  });
}
