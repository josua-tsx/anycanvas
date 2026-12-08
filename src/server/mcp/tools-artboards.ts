import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { applyArtboardHtmlEdits, sliceArtboardHtml } from '../../shared/artboard-html-patch.js';
import { StoreError, type TweakControl } from '../../shared/types.js';
import { captureArtboardScreenshot } from '../quality-service.js';
import {
  buildArtboardWriteResponse,
  errorResult,
  INSPECT_SCREENSHOT_TIMEOUT_MS,
  okResult,
  projectArtboardSummary,
  type ResolvedCanvasMcpDeps,
  sourceSchema,
  tweakControlInputSchema,
  viewportPresetSchema,
} from './helpers.js';

export function registerArtboardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, screenshotRenderer, getBaseUrl } = deps;

  server.registerTool(
    'list_artboards',
    {
      description: 'List artboards.',
      inputSchema: {
        boardId: z.string(),
      },
    },
    async ({ boardId }) => {
      try {
        const board = await store.getBoard(boardId);
        if (!board) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }
        const artboards = await store.listArtboards(boardId);
        return okResult({ artboards: artboards.map(projectArtboardSummary) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_artboard',
    {
      description: 'Get artboard or HTML slice.',
      inputSchema: {
        artboardId: z.string(),
        includeHtml: z.boolean().optional(),
        includeBoardTokens: z.boolean().optional(),
        search: z.string().optional(),
        startLine: z.number().optional(),
        endLine: z.number().optional(),
      },
    },
    async ({ artboardId, includeHtml, includeBoardTokens, search, startLine, endLine }) => {
      try {
        const artboard = await store.getArtboard(artboardId);
        if (!artboard) {
          throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
        }

        const hasSlice = search !== undefined || startLine !== undefined || endLine !== undefined;
        const slice = hasSlice
          ? sliceArtboardHtml(artboard.html, { search, startLine, endLine })
          : undefined;
        const shouldIncludeHtml = includeHtml ?? !hasSlice;

        const board = includeBoardTokens ? await store.getBoard(artboard.boardId) : null;
        const versions = (await store.listArtboardVersions(artboardId)).map(
          ({ html: _html, ...meta }) => meta,
        );

        const artboardPayload = shouldIncludeHtml
          ? artboard
          : (({ html: _html, ...meta }) => meta)(artboard);

        return okResult({
          artboard: artboardPayload,
          ...(includeBoardTokens ? { boardTokensCss: board?.tokensCss ?? '' } : {}),
          ...(slice ?? {}),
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
      description: 'Create artboard.',
      inputSchema: {
        boardId: z.string(),
        title: z.string(),
        html: z.string(),
        idempotencyKey: z.string().nullable().optional(),
        tokensCss: z.string().nullable().optional(),
        tweakControls: z.array(tweakControlInputSchema).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
        includeScreenshot: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({ includeScreenshot, fullRes, tweakControls, ...args }) => {
      try {
        const artboard = await store.createArtboard({
          ...args,
          ...(tweakControls !== undefined
            ? { tweakControls: tweakControls as unknown as TweakControl[] }
            : {}),
        });
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture = includeScreenshot === true;
        return await buildArtboardWriteResponse(deps, {
          artboard,
          shouldCapture,
          fullRes,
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
      description: 'Update or patch artboard.',
      inputSchema: {
        artboardId: z.string(),
        title: z.string().optional(),
        html: z.string().optional(),
        edits: z
          .array(
            z.object({
              oldText: z.string(),
              newText: z.string(),
              replaceAll: z.boolean().optional(),
            }),
          )
          .optional(),
        tokensCss: z.string().nullable().optional(),
        tweakControls: z.array(tweakControlInputSchema).nullable().optional(),
        viewportPreset: viewportPresetSchema.optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        source: sourceSchema,
        note: z.string().nullable().optional(),
        includeScreenshot: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({ artboardId, includeScreenshot, fullRes, edits, html, tweakControls, ...rest }) => {
      try {
        if (html !== undefined && edits !== undefined) {
          throw new StoreError('VALIDATION_ERROR', 'Provide either html or edits, not both.');
        }

        let nextHtml = html;
        if (edits !== undefined) {
          const existing = await store.getArtboard(artboardId);
          if (!existing) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
          nextHtml = applyArtboardHtmlEdits(existing.html, edits).html;
        }

        const visualInputChanged =
          nextHtml !== undefined || rest.tokensCss !== undefined || tweakControls !== undefined;

        const artboard = await store.updateArtboard(artboardId, {
          ...rest,
          ...(nextHtml !== undefined ? { html: nextHtml } : {}),
          ...(tweakControls !== undefined
            ? { tweakControls: tweakControls as unknown as TweakControl[] | null }
            : {}),
        });
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture = visualInputChanged && includeScreenshot === true;
        return await buildArtboardWriteResponse(deps, {
          artboard,
          shouldCapture,
          fullRes,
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
      description: 'Delete artboard.',
      inputSchema: {
        artboardId: z.string(),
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
    'inspect_artboard',
    {
      description: 'Audit and/or capture artboard.',
      inputSchema: {
        artboardId: z.string(),
        includeScreenshot: z.boolean().optional(),
        domAudit: z.boolean().optional(),
        fullPage: z.boolean().optional(),
        fullRes: z.boolean().optional(),
      },
    },
    async ({ artboardId, includeScreenshot, domAudit, fullPage, fullRes }) => {
      try {
        const wantScreenshot = includeScreenshot ?? true;
        const wantDomAudit = domAudit ?? true;

        if (!wantScreenshot && !wantDomAudit) {
          const artboard = await store.getArtboard(artboardId);
          if (!artboard) {
            throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
          }
          const board = await store.getBoard(artboard.boardId);
          const audit = auditArtboardStatic(artboard, board?.tokensCss ?? '');
          return okResult({ artboardId, audit });
        }

        const captured = await captureArtboardScreenshot(
          store,
          screenshotRenderer,
          getBaseUrl,
          artboardId,
          {
            includeScreenshot: wantScreenshot,
            domAudit: wantDomAudit,
            fullPage: fullPage ?? false,
            fullRes: fullRes ?? false,
            timeoutMs: INSPECT_SCREENSHOT_TIMEOUT_MS,
          },
        );
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [
          {
            type: 'text',
            text: JSON.stringify({ artboardId, audit: captured.report }),
          },
        ];
        if (captured.imageBytes && captured.mimeType) {
          content.push({
            type: 'image',
            data: Buffer.from(captured.imageBytes).toString('base64'),
            mimeType: captured.mimeType,
          });
        }
        return { content };
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
