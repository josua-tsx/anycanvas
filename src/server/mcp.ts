import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Hono } from 'hono';
import { z } from 'zod';
import { StoreError } from '../shared/types.js';
import { buildHandoffPayload } from './handoff.js';
import type { CanvasStore } from './store/canvas-store.js';

const viewportPresetSchema = z.enum(['desktop', 'tablet', 'mobile']);

const sourceSchema = z
  .object({
    agent: z.string().optional(),
    model: z.string().optional(),
  })
  .optional();

function okResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

function errorResult(err: unknown) {
  if (err instanceof StoreError) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: JSON.stringify({ error: err.message, code: err.code }) }],
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message, code: 'INTERNAL_ERROR' }) }],
  };
}

/**
 * Creates a stateless McpServer wired to the given CanvasStore with all v1 tools.
 */
export function createCanvasMcpServer(store: CanvasStore): McpServer {
  const server = new McpServer({
    name: 'open-canvas',
    version: '0.1.0',
  });

  server.registerTool(
    'list_boards',
    {
      description: 'List all boards in the local Open Canvas workspace.',
      inputSchema: {},
    },
    async () => {
      try {
        const boards = await store.listBoards();
        return okResult({ boards });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'create_board',
    {
      description: 'Create a new board with optional DESIGN.md text, shared CSS tokens, and linked path.',
      inputSchema: {
        name: z.string().min(1),
        designMd: z.string().optional(),
        tokensCss: z.string().optional(),
        linkedDesignMdPath: z.string().nullable().optional(),
      },
    },
    async (args) => {
      try {
        const board = await store.createBoard(args);
        return okResult({ board });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_design_system',
    {
      description: 'Read a board’s DESIGN.md text and shared :root CSS tokens.',
      inputSchema: {
        boardId: z.string().min(1),
      },
    },
    async ({ boardId }) => {
      try {
        const board = await store.getBoard(boardId);
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }
        return okResult({
          boardId: board.id,
          designMd: board.designMd,
          tokensCss: board.tokensCss,
          linkedDesignMdPath: board.linkedDesignMdPath,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'update_design_system',
    {
      description: 'Update a board’s DESIGN.md text and/or shared :root CSS tokens.',
      inputSchema: {
        boardId: z.string().min(1),
        designMd: z.string().optional(),
        tokensCss: z.string().optional(),
      },
    },
    async ({ boardId, designMd, tokensCss }) => {
      try {
        const board = await store.updateBoard(boardId, { designMd, tokensCss });
        return okResult({ board });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'list_artboards',
    {
      description: 'List artboard metadata (without full HTML) for a board.',
      inputSchema: {
        boardId: z.string().min(1),
      },
    },
    async ({ boardId }) => {
      try {
        const board = await store.getBoard(boardId);
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }
        const artboards = await store.listArtboards(boardId);
        const metadata = artboards.map(({ html: _html, ...rest }) => rest);
        return okResult({ artboards: metadata });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_artboard',
    {
      description:
        'Fetch full HTML, parent Board.tokensCss, per-artboard Artboard.tokensCss, and version metadata for one artboard.',
      inputSchema: {
        artboardId: z.string().min(1),
      },
    },
    async ({ artboardId }) => {
      try {
        const artboard = await store.getArtboard(artboardId);
        if (!artboard) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
        }
        const board = await store.getBoard(artboard.boardId);
        const versions = (await store.listArtboardVersions(artboardId)).map(
          ({ html: _html, ...meta }) => meta,
        );
        return okResult({
          artboard,
          boardTokensCss: board?.tokensCss ?? '',
          versions,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'create_artboard',
    {
      description: 'Create a new artboard on a board with optional coordinates, idempotencyKey, tokensCss, and source.',
      inputSchema: {
        boardId: z.string().min(1),
        title: z.string().min(1),
        html: z.string(),
        idempotencyKey: z.string().nullable().optional(),
        tokensCss: z.string().nullable().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
      },
    },
    async (args) => {
      try {
        const artboard = await store.createArtboard(args);
        return okResult({ artboard });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'update_artboard',
    {
      description: 'Update an artboard, creating a new immutable ArtboardVersion when HTML changes.',
      inputSchema: {
        artboardId: z.string().min(1),
        title: z.string().min(1).optional(),
        html: z.string().optional(),
        tokensCss: z.string().nullable().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
      },
    },
    async ({ artboardId, ...input }) => {
      try {
        const artboard = await store.updateArtboard(artboardId, input);
        return okResult({ artboard });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'delete_artboard',
    {
      description: 'Delete an artboard and its versions and comments.',
      inputSchema: {
        artboardId: z.string().min(1),
      },
    },
    async ({ artboardId }) => {
      try {
        await store.deleteArtboard(artboardId);
        return okResult({ deleted: true, artboardId });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_board_feedback',
    {
      description:
        'Return all open pinned comments for a board plus Board.tokensCss and per-artboard Artboard.tokensCss overrides.',
      inputSchema: {
        boardId: z.string().min(1),
      },
    },
    async ({ boardId }) => {
      try {
        const board = await store.getBoard(boardId);
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }
        const [artboards, openComments] = await Promise.all([
          store.listArtboards(boardId),
          store.listComments(boardId, { status: 'open' }),
        ]);
        const artboardTokenOverrides = artboards
          .filter((a): a is typeof a & { tokensCss: string } => a.tokensCss !== null)
          .map((a) => ({
            artboardId: a.id,
            title: a.title,
            tokensCss: a.tokensCss,
          }));
        return okResult({
          boardId: board.id,
          tokensCss: board.tokensCss,
          artboardTokenOverrides,
          openComments,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'resolve_comment',
    {
      description: 'Mark an open pinned comment as resolved.',
      inputSchema: {
        commentId: z.string().min(1),
      },
    },
    async ({ commentId }) => {
      try {
        const comment = await store.resolveComment(commentId);
        return okResult({ comment });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'export_handoff',
    {
      description: 'Assemble the structured FR-13 JSON handoff payload for a board.',
      inputSchema: {
        boardId: z.string().min(1),
        artboardIds: z.array(z.string().min(1)).optional(),
      },
    },
    async ({ boardId, artboardIds }) => {
      try {
        const payload = await buildHandoffPayload(store, { boardId, artboardIds });
        return okResult(payload);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  return server;
}

/**
 * Mounts the stateless Streamable HTTP MCP gateway at `/mcp`.
 */
export function mountMcpRoutes(app: Hono, store: CanvasStore): void {
  app.post('/mcp', async (c) => {
    const server = createCanvasMcpServer(store);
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
