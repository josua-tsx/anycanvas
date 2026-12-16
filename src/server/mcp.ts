import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Hono } from 'hono';
import { normalizeAgentClientName } from '../shared/agent-name.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../shared/mcp-instructions.js';
import { authenticateMcpRequest } from './auth-middleware.js';
import { type CanvasMcpDeps, resolveMcpDeps } from './mcp/helpers.js';
import { registerMcpPrompts } from './mcp/prompts.js';
import { registerArtboardTools } from './mcp/tools-artboards.js';
import { registerBoardTools } from './mcp/tools-boards.js';
import { registerFeedbackTools } from './mcp/tools-feedback.js';
import { registerFlowTools } from './mcp/tools-flows.js';
import { rateLimitExceededResponse } from './rate-limit.js';
import type { CanvasStore } from './store/canvas-store.js';
import { mountUploadLinkRoute } from './upload-link.js';
import { resolveWorkspaceLimits } from './workspace-quota.js';

export type { CanvasMcpDeps } from './mcp/helpers.js';

function instrumentMcpToolRegistration(
  server: McpServer,
  deps: ReturnType<typeof resolveMcpDeps>,
): void {
  const tracker = deps.agentActivity;
  if (!tracker) {
    return;
  }
  const origRegisterTool = server.registerTool.bind(server);
  server.registerTool = ((
    name: string,
    config: Parameters<McpServer['registerTool']>[1],
    cb: (...args: unknown[]) => Promise<unknown>,
  ) => {
    return origRegisterTool(name, config, (async (...cbArgs: unknown[]) => {
      const toolInput = (cbArgs[0] && typeof cbArgs[0] === 'object' ? cbArgs[0] : {}) as {
        boardId?: unknown;
        artboardId?: unknown;
        source?: { agent?: unknown };
        screens?: Array<{ source?: { agent?: unknown } }>;
      };
      const screenAgent = toolInput.screens?.[0]?.source?.agent;
      const sourceAgent =
        typeof toolInput.source?.agent === 'string'
          ? normalizeAgentClientName(toolInput.source.agent)
          : typeof screenAgent === 'string'
            ? normalizeAgentClientName(screenAgent)
            : null;
      const boardId = typeof toolInput.boardId === 'string' ? toolInput.boardId : null;
      const artboardId = typeof toolInput.artboardId === 'string' ? toolInput.artboardId : null;
      return tracker.track(
        {
          toolName: name,
          sessionId: deps.requestSessionId,
          agentName: sourceAgent ?? deps.requestClientName,
          boardId,
          artboardId,
          workspaceId: deps.workspaceId,
        },
        () => cb(...cbArgs) as Promise<never>,
      );
    }) as Parameters<McpServer['registerTool']>[2]);
  }) as McpServer['registerTool'];
}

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

  instrumentMcpToolRegistration(server, deps);
  registerBoardTools(server, deps);
  registerArtboardTools(server, deps);
  registerFeedbackTools(server, deps);
  registerFlowTools(server, deps);
  registerMcpPrompts(server, deps);

  return server;
}

function resolveRequestClientName(req: Request): string | null {
  const explicit = req.headers.get('x-mcp-client')?.trim();
  if (explicit) {
    return normalizeAgentClientName(explicit);
  }
  return normalizeAgentClientName(req.headers.get('user-agent')?.trim());
}

/**
 * Mounts the stateless Streamable HTTP MCP gateway at `/mcp`.
 */
export function mountMcpRoutes(app: Hono, storeOrDeps: CanvasStore | CanvasMcpDeps): void {
  app.post('/mcp', async (c) => {
    const resolved = resolveMcpDeps(storeOrDeps);
    const auth = authenticateMcpRequest(c.req.raw, resolved.runtimeConfig, resolved.authStore);
    if (!auth.ok) {
      return c.json({ error: auth.message, code: 'UNAUTHORIZED' }, auth.status);
    }

    if (resolved.runtimeConfig.mode === 'cloud' && resolved.rateLimiter) {
      const { writesPerMin } = resolveWorkspaceLimits(
        resolved.runtimeConfig,
        auth.principal.workspaceKind,
        auth.principal.workspacePlan,
      );
      const rl = resolved.rateLimiter.consume(`mcp:${auth.principal.workspaceId}`, writesPerMin);
      if (!rl.allowed) {
        return rateLimitExceededResponse(c, rl.retryAfterSec);
      }
    }

    const clientName = resolved.requestClientName ?? resolveRequestClientName(c.req.raw);
    const sessionKey = `http:${auth.principal.workspaceId}:${clientName ?? 'mcp-client'}`;
    resolved.agentActivity?.touchSessionLease(
      sessionKey,
      clientName,
      undefined,
      auth.principal.workspaceId,
    );
    const server = createCanvasMcpServer({
      ...resolved,
      workspaceId: auth.principal.workspaceId,
      workspaceKind: auth.principal.workspaceKind,
      workspacePlan: auth.principal.workspacePlan,
      workspaceRole: auth.principal.workspaceRole,
      requestSessionId: sessionKey,
      requestClientName: clientName,
    });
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
  mountUploadLinkRoute(app, resolveMcpDeps(storeOrDeps));
}
