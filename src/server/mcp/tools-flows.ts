import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { errorResult, okResult, type ResolvedCanvasMcpDeps } from './helpers.js';

export function registerFlowTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store } = deps;

  server.registerTool(
    'list_flows',
    {
      description: 'List all screen-to-screen prototype flow connectors on a board.',
      inputSchema: {
        boardId: z.string().min(1),
      },
    },
    async ({ boardId }) => {
      try {
        const flows = await store.listFlows(boardId);
        return okResult({ flows });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'create_flow',
    {
      description:
        'Create a screen-to-screen flow connector between two artboards on the same board. Omit triggerSelector for a screen-level next step, or pass a CSS selector (prefer [data-flow="..."] or #id).',
      inputSchema: {
        boardId: z.string().min(1),
        fromArtboardId: z.string().min(1),
        toArtboardId: z.string().min(1),
        triggerSelector: z.string().nullable().optional(),
        triggerSnippet: z.string().nullable().optional(),
        label: z.string().optional(),
        transition: z.enum(['instant', 'fade', 'slide-left']).optional(),
      },
    },
    async (args) => {
      try {
        const flow = await store.createFlow(args);
        return okResult({ flow });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'update_flow',
    {
      description:
        'Update an existing flow connector (destination, triggerSelector, label, or transition).',
      inputSchema: {
        flowId: z.string().min(1),
        toArtboardId: z.string().min(1).optional(),
        triggerSelector: z.string().nullable().optional(),
        triggerSnippet: z.string().nullable().optional(),
        label: z.string().optional(),
        transition: z.enum(['instant', 'fade', 'slide-left']).optional(),
      },
    },
    async ({ flowId, ...patch }) => {
      try {
        const flow = await store.updateFlow(flowId, patch);
        return okResult({ flow });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'delete_flow',
    {
      description: 'Delete a flow connector.',
      inputSchema: {
        flowId: z.string().min(1),
      },
    },
    async ({ flowId }) => {
      try {
        await store.deleteFlow(flowId);
        return okResult({ deleted: true, flowId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
