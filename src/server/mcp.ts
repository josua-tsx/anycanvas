import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Hono } from 'hono';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../shared/mcp-instructions.js';
import { type CanvasMcpDeps, resolveMcpDeps } from './mcp/helpers.js';
import { registerMcpPrompts } from './mcp/prompts.js';
import { registerArtboardTools } from './mcp/tools-artboards.js';
import { registerBoardTools } from './mcp/tools-boards.js';
import { registerFeedbackTools } from './mcp/tools-feedback.js';
import type { CanvasStore } from './store/canvas-store.js';

export type { CanvasMcpDeps } from './mcp/helpers.js';

/**
 * Creates a stateless McpServer wired to the given CanvasStore + v2.0 Output Quality Engine deps.
 */
export function createCanvasMcpServer(storeOrDeps: CanvasStore | CanvasMcpDeps): McpServer {
  const deps = resolveMcpDeps(storeOrDeps);

  const server = new McpServer(
    {
      name: 'open-canvas',
      version: '0.2.0',
    },
    {
      instructions: OPEN_CANVAS_MCP_INSTRUCTIONS,
    },
  );

  registerBoardTools(server, deps);
  registerArtboardTools(server, deps);
  registerFeedbackTools(server, deps);
  registerMcpPrompts(server, deps);

  return server;
}

/**
 * Mounts the stateless Streamable HTTP MCP gateway at `/mcp`.
 */
export function mountMcpRoutes(app: Hono, storeOrDeps: CanvasStore | CanvasMcpDeps): void {
  app.post('/mcp', async (c) => {
    const server = createCanvasMcpServer(storeOrDeps);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  });

  app.get('/mcp', (c) => c.text('Method Not Allowed', 405, { Allow: 'POST' }));
  app.delete('/mcp', (c) => c.text('Method Not Allowed', 405, { Allow: 'POST' }));
}
