import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { StoreError } from '../../shared/types.js';
import { errorResult, okResult, type ResolvedCanvasMcpDeps } from './helpers.js';

function requireNonEmptyParam(value: string | undefined, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', `${name} is required`);
  }
  return value.trim();
}

export function registerFlowTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store } = deps;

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
          const flows = await store.listFlows(boardId);
          return okResult({ flows });
        }

        if (args.action === 'create') {
          const boardId = requireNonEmptyParam(args.boardId, 'boardId');
          const fromArtboardId = requireNonEmptyParam(args.fromArtboardId, 'fromArtboardId');
          const toArtboardId = requireNonEmptyParam(args.toArtboardId, 'toArtboardId');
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
        await store.deleteFlow(flowId);
        return okResult({ deleted: true, flowId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
