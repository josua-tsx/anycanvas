import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../shared/mcp-instructions.js';
import { DEFAULT_PORT } from '../shared/types.js';

const BRIDGE_TIMEOUT_MS = 30_000;

/**
 * Resolves the target Open Canvas `/mcp` endpoint URL from CLI `--url`,
 * `OPEN_CANVAS_URL`, `PORT`, or the default `http://127.0.0.1:4321/mcp`.
 */
export function resolveBridgeUrl(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url' && i + 1 < argv.length) {
      const next = argv[i + 1]?.trim();
      if (next) {
        return next;
      }
    }
    if (arg?.startsWith('--url=')) {
      const value = arg.slice('--url='.length).trim();
      if (value) {
        return value;
      }
    }
  }

  const envUrl = env.OPEN_CANVAS_URL?.trim();
  if (envUrl) {
    return envUrl;
  }

  const port = env.PORT?.trim() || String(DEFAULT_PORT);
  return `http://127.0.0.1:${port}/mcp`;
}

async function withUpstreamClient<T>(
  targetUrl: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    name: 'open-canvas-stdio-bridge',
    version: '0.1.0',
  });
  const transport = new StreamableHTTPClientTransport(new URL(targetUrl), {
    fetch: (input, init) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS);
      const upstreamSignal = init?.signal;
      if (upstreamSignal) {
        if (upstreamSignal.aborted) {
          controller.abort();
        } else {
          upstreamSignal.addEventListener('abort', () => controller.abort(), { once: true });
        }
      }
      return fetch(input, { ...init, signal: controller.signal }).finally(() => {
        clearTimeout(timer);
      });
    },
  });

  try {
    await client.connect(transport);
    return await fn(client);
  } catch (err) {
    if (err instanceof McpError) {
      throw err;
    }
    const cause = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to connect to Open Canvas MCP server at ${targetUrl}. Ensure the local Open Canvas server is running (or pass --url / OPEN_CANVAS_URL). Cause: ${cause}`,
    );
  } finally {
    await client.close().catch(() => {});
  }
}

/**
 * Starts the stdio-to-Streamable-HTTP MCP bridge targeting the configured `/mcp` URL.
 */
export async function runStdioBridge(targetUrl = resolveBridgeUrl(process.argv.slice(2))): Promise<void> {
  const server = new Server(
    {
      name: 'open-canvas-stdio-bridge',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
        prompts: {},
      },
      instructions: OPEN_CANVAS_MCP_INSTRUCTIONS,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return await withUpstreamClient(targetUrl, (client) => client.listTools());
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    return await withUpstreamClient(targetUrl, (client) =>
      client.callTool({
        name: request.params.name,
        arguments: request.params.arguments,
      }),
    );
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => {
    return await withUpstreamClient(targetUrl, (client) => client.listPrompts());
  });

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    return await withUpstreamClient(targetUrl, (client) =>
      client.getPrompt({
        name: request.params.name,
        arguments: request.params.arguments,
      }),
    );
  });

  const stdioTransport = new StdioServerTransport();
  await server.connect(stdioTransport);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isEntrypoint) {
  runStdioBridge().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
