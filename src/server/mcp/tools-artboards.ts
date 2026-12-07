import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { StoreError } from '../../shared/types.js';
import { captureArtboardScreenshot } from '../quality-service.js';
import {
  buildArtboardWriteResponse,
  errorResult,
  okResult,
  type ResolvedCanvasMcpDeps,
  sourceSchema,
  tweakControlSchema,
  viewportPresetSchema,
} from './helpers.js';

export function registerArtboardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, screenshotRenderer, getBaseUrl } = deps;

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
        'Fetch full HTML, parent Board.tokensCss, per-artboard Artboard.tokensCss, tweakControls, and version metadata for one artboard.',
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
      description:
        'Create a new artboard on a board and return its audit, critique, and viewport screenshot PNG by default (set includeScreenshot: false to skip render).',
      inputSchema: {
        boardId: z.string().min(1),
        title: z.string().min(1),
        html: z.string(),
        idempotencyKey: z.string().nullable().optional(),
        tokensCss: z.string().nullable().optional(),
        tweakControls: z.array(tweakControlSchema).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
        includeScreenshot: z.boolean().optional(),
      },
    },
    async ({ includeScreenshot, ...args }) => {
      try {
        const artboard = await store.createArtboard(args);
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture =
          includeScreenshot !== false && (includeScreenshot === true || !isScreenshotFrame);
        return await buildArtboardWriteResponse(deps, {
          artboard,
          shouldCapture,
          isScreenshotFrame,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'update_artboard',
    {
      description:
        'Update an artboard (creating a new immutable ArtboardVersion when HTML changes) and return audit, critique, and viewport screenshot PNG when HTML, tokensCss, or tweakControls changes.',
      inputSchema: {
        artboardId: z.string().min(1),
        title: z.string().min(1).optional(),
        html: z.string().optional(),
        tokensCss: z.string().nullable().optional(),
        tweakControls: z.array(tweakControlSchema).nullable().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
        includeScreenshot: z.boolean().optional(),
      },
    },
    async ({ artboardId, includeScreenshot, ...input }) => {
      try {
        const visualInputChanged =
          input.html !== undefined ||
          input.tokensCss !== undefined ||
          input.tweakControls !== undefined;
        const artboard = await store.updateArtboard(artboardId, input);
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture =
          visualInputChanged &&
          includeScreenshot !== false &&
          (includeScreenshot === true || !isScreenshotFrame);
        return await buildArtboardWriteResponse(deps, {
          artboard,
          shouldCapture,
          isScreenshotFrame,
        });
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
    'audit_artboard',
    {
      description: 'Run the deterministic static anti-slop HTML/CSS audit on an artboard.',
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
        const audit = auditArtboardStatic(artboard, board?.tokensCss ?? '');
        return okResult({ artboardId: artboard.id, audit });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'screenshot_artboard',
    {
      description:
        'Render an artboard in headless Chromium and return a PNG screenshot plus computed DOM/WCAG audit metrics (degrading to static_fallback if Chromium is unavailable).',
      inputSchema: {
        artboardId: z.string().min(1),
        fullPage: z.boolean().optional(),
      },
    },
    async ({ artboardId, fullPage }) => {
      try {
        const { report, pngBytes } = await captureArtboardScreenshot(
          store,
          screenshotRenderer,
          getBaseUrl,
          artboardId,
          fullPage ?? true,
        );
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [
          {
            type: 'text',
            text: JSON.stringify({ artboardId, audit: report }),
          },
        ];
        if (pngBytes) {
          content.push({
            type: 'image',
            data: Buffer.from(pngBytes).toString('base64'),
            mimeType: 'image/png',
          });
        }
        return { content };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
