import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  assertMcpWriteRole,
  errorResult,
  okResult,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
} from './helpers.js';

export function registerFlowTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId } = deps;

  server.registerTool(
    'manage_flows',
    {
      description: 'Manage prototype flows.',
      inputSchema: {
        action: z.enum(['list', 'create', 'update', 'delete']),
        boardId: z.string().optional(),
        flowId: z.string().optional(),
        fromArtboardId: z.string().optional(),
        toArtboardId: z.string().optional(),
        triggerSelector: z.string().nullable().optional(),
        triggerSnippet: z.string().nullable().optional(),
        label: z.string().optional(),
        transition: z.enum(['instant', 'fade', 'slide-left']).optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'list') {
          const boardId = requireNonEmptyParam(args.boardId, 'boardId');
          await store.assertEntityInWorkspace('board', boardId, workspaceId);
          const flows = await store.listFlows(boardId);
          return okResult({ flows });
        }

        assertMcpWriteRole(deps);

        if (args.action === 'create') {
          const boardId = requireNonEmptyParam(args.boardId, 'boardId');
          const fromArtboardId = requireNonEmptyParam(args.fromArtboardId, 'fromArtboardId');
          const toArtboardId = requireNonEmptyParam(args.toArtboardId, 'toArtboardId');
          await store.assertEntityInWorkspace('board', boardId, workspaceId);
          if (deps.runtimeConfig.mode === 'cloud') {
            await store.assertEntityInWorkspace('artboard', fromArtboardId, workspaceId);
            await store.assertEntityInWorkspace('artboard', toArtboardId, workspaceId);
          }
          const flow = await store.createFlow({
            boardId,
            fromArtboardId,
            toArtboardId,
            triggerSelector: args.triggerSelector,
            triggerSnippet: args.triggerSnippet,
            label: args.label,
            transition: args.transition,
          });
          return okResult({ flow });
        }

        if (args.action === 'update') {
          const flowId = requireNonEmptyParam(args.flowId, 'flowId');
          await store.assertEntityInWorkspace('flow', flowId, workspaceId);
          if (
            deps.runtimeConfig.mode === 'cloud' &&
            typeof args.toArtboardId === 'string' &&
            args.toArtboardId.trim().length > 0
          ) {
            await store.assertEntityInWorkspace('artboard', args.toArtboardId.trim(), workspaceId);
          }
          const flow = await store.updateFlow(flowId, {
            toArtboardId: args.toArtboardId,
            triggerSelector: args.triggerSelector,
            triggerSnippet: args.triggerSnippet,
            label: args.label,
            transition: args.transition,
          });
          return okResult({ flow });
        }

        const flowId = requireNonEmptyParam(args.flowId, 'flowId');
        await store.assertEntityInWorkspace('flow', flowId, workspaceId);
        await store.deleteFlow(flowId);
        return okResult({ deleted: true, flowId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
