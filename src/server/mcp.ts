import { homedir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import type { Hono } from 'hono';
import { z } from 'zod';
import { auditArtboardStatic } from '../shared/artboard-audit.js';
import { DESIGN_PRESETS } from '../shared/design-presets.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../shared/mcp-instructions.js';
import { TokenImportError } from '../shared/token-importer.js';
import {
  type Artboard,
  type BoardReference,
  DEFAULT_HOST,
  DEFAULT_PORT,
  StoreError,
} from '../shared/types.js';
import { type AssetStore, LocalDiskAssetStore } from './asset-store.js';
import { AssetError } from './assets.js';
import { CodebaseScanError, scanCodebaseDesignSystem } from './codebase-scanner.js';
import { DesignMdFileError } from './design-md-file.js';
import { buildHandoffPayload } from './handoff.js';
import { PdfError } from './pdf.js';
import {
  applyPresetToBoard,
  buildArtboardCritique,
  captureArtboardScreenshot,
  importTokensIntoBoard,
  scanCodebaseIntoBoard,
  setDecidedArtboard,
} from './quality-service.js';
import { LocalChromiumRenderer, type ScreenshotRenderer } from './screenshot-renderer.js';
import type { CanvasStore } from './store/canvas-store.js';

export interface CanvasMcpDeps {
  store: CanvasStore;
  assetStore?: AssetStore;
  screenshotRenderer?: ScreenshotRenderer;
  getBaseUrl?: () => string;
}

const AUTO_SCREENSHOT_TIMEOUT_MS = 10_000;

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
  if (
    err instanceof StoreError ||
    err instanceof AssetError ||
    err instanceof TokenImportError ||
    err instanceof DesignMdFileError ||
    err instanceof CodebaseScanError ||
    err instanceof PdfError
  ) {
    return {
      isError: true,
      content: [
        { type: 'text' as const, text: JSON.stringify({ error: err.message, code: err.code }) },
      ],
    };
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      { type: 'text' as const, text: JSON.stringify({ error: message, code: 'INTERNAL_ERROR' }) },
    ],
  };
}

function isCanvasMcpDeps(input: CanvasStore | CanvasMcpDeps): input is CanvasMcpDeps {
  return 'store' in input;
}

/**
 * Creates a stateless McpServer wired to the given CanvasStore + v2.0 Output Quality Engine deps.
 */
export function createCanvasMcpServer(storeOrDeps: CanvasStore | CanvasMcpDeps): McpServer {
  const deps = isCanvasMcpDeps(storeOrDeps) ? storeOrDeps : { store: storeOrDeps };
  const store = deps.store;
  const assetStore =
    deps.assetStore ?? new LocalDiskAssetStore(join(homedir(), '.open-canvas', 'assets'));
  const screenshotRenderer = deps.screenshotRenderer ?? new LocalChromiumRenderer();
  const getBaseUrl = deps.getBaseUrl ?? (() => `http://${DEFAULT_HOST}:${DEFAULT_PORT}`);

  const server = new McpServer(
    {
      name: 'open-canvas',
      version: '0.2.0',
    },
    {
      instructions: OPEN_CANVAS_MCP_INSTRUCTIONS,
    },
  );

  async function buildArtboardWriteResponse(params: {
    artboard: Artboard;
    shouldCapture: boolean;
    isScreenshotFrame: boolean;
  }) {
    const { artboard, shouldCapture, isScreenshotFrame } = params;
    const [board, references] = await Promise.all([
      store.getBoard(artboard.boardId),
      store.listBoardReferences(artboard.boardId),
    ]);

    let audit = auditArtboardStatic(artboard, board?.tokensCss ?? '');
    let pngBytes: Uint8Array | undefined;

    if (shouldCapture) {
      const captured = await captureArtboardScreenshot(
        store,
        screenshotRenderer,
        getBaseUrl,
        artboard.id,
        false,
        AUTO_SCREENSHOT_TIMEOUT_MS,
      );
      audit = captured.report;
      pngBytes = captured.pngBytes;
    }

    const critique = buildArtboardCritique({
      board,
      references,
      audit,
      isScreenshotFrame,
    });

    const content: Array<
      { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
    > = [
      {
        type: 'text',
        text: JSON.stringify({ artboard, audit, critique }),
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
  }

  async function loadReferenceVisualBinary(
    ref: BoardReference,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    if (ref.kind === 'image') {
      if (!ref.assetKey) {
        return null;
      }
      return assetStore.get(ref.assetKey);
    }
    if (ref.kind === 'pdf') {
      for (const key of ref.previewAssetKeys) {
        const pageBin = await assetStore.get(key);
        if (pageBin) {
          return pageBin;
        }
      }
      return null;
    }
    return null;
  }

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
      description:
        'Create a new board with optional DESIGN.md text, shared CSS tokens, and linked path.',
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
        const decidedArtboard = board.decidedArtboardId
          ? await store.getArtboard(board.decidedArtboardId)
          : null;
        return okResult({
          boardId: board.id,
          designMd: board.designMd,
          tokensCss: board.tokensCss,
          linkedDesignMdPath: board.linkedDesignMdPath,
          decidedArtboardId: board.decidedArtboardId,
          decidedArtboardTitle: decidedArtboard?.title ?? null,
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
      description:
        'Create a new artboard on a board and return its audit, critique, and viewport screenshot PNG by default (set includeScreenshot: false to skip render).',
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
        includeScreenshot: z.boolean().optional(),
      },
    },
    async ({ includeScreenshot, ...args }) => {
      try {
        const artboard = await store.createArtboard(args);
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture =
          includeScreenshot !== false && (includeScreenshot === true || !isScreenshotFrame);
        return await buildArtboardWriteResponse({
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
        'Update an artboard (creating a new immutable ArtboardVersion when HTML changes) and return audit, critique, and viewport screenshot PNG when HTML or tokensCss changes.',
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
        includeScreenshot: z.boolean().optional(),
      },
    },
    async ({ artboardId, includeScreenshot, ...input }) => {
      try {
        const visualInputChanged = input.html !== undefined || input.tokensCss !== undefined;
        const artboard = await store.updateArtboard(artboardId, input);
        const isScreenshotFrame = artboard.source?.agent === 'screenshot';
        const shouldCapture =
          visualInputChanged &&
          includeScreenshot !== false &&
          (includeScreenshot === true || !isScreenshotFrame);
        return await buildArtboardWriteResponse({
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
        const openAuditIssues = artboards
          .map((a) => {
            const report = auditArtboardStatic(a, board.tokensCss);
            return {
              artboardId: a.id,
              title: a.title,
              score: report.score,
              issues: report.issues,
            };
          })
          .filter((entry) => entry.issues.length > 0);
        return okResult({
          boardId: board.id,
          tokensCss: board.tokensCss,
          artboardTokenOverrides,
          openComments,
          openAuditIssues,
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

  server.registerTool(
    'list_design_presets',
    {
      description:
        'List all 4 palette-free Output-Type structural blueprints (web-app, mobile-app, landing-page, slide-deck).',
      inputSchema: {},
    },
    async () => {
      return okResult({ presets: DESIGN_PRESETS });
    },
  );

  server.registerTool(
    'apply_design_preset',
    {
      description:
        'Apply a palette-free Output-Type blueprint DESIGN.md and structural :root tokens to a board (supporting merge vs replace).',
      inputSchema: {
        boardId: z.string().min(1),
        presetId: z.string().min(1),
        mode: z.enum(['merge', 'replace']).optional(),
      },
    },
    async ({ boardId, presetId, mode }) => {
      try {
        const board = await applyPresetToBoard(store, boardId, presetId, mode ?? 'replace');
        return okResult({ board });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'scan_codebase_design_system',
    {
      description:
        'Read-only static scan of a local codebase folder for DESIGN.md, CSS :root/@theme tokens, *tokens.json, and UI stack deps.',
      inputSchema: {
        boardId: z.string().min(1),
        rootPath: z.string().min(1),
        dryRun: z.boolean().optional(),
        mode: z.enum(['merge', 'replace']).optional(),
      },
    },
    async ({ boardId, rootPath, dryRun, mode }) => {
      try {
        const result = await scanCodebaseIntoBoard(store, boardId, {
          rootPath,
          dryRun: dryRun ?? false,
          mode,
        });
        return okResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'set_decided_artboard',
    {
      description:
        'Promote a same-board artboard as the canonical decided direction (or pass null to clear), optionally promoting its :root tokens.',
      inputSchema: {
        boardId: z.string().min(1),
        artboardId: z.string().min(1).nullable(),
        promoteSystem: z.boolean().optional(),
        mode: z.enum(['merge', 'replace']).optional(),
        dryRun: z.boolean().optional(),
      },
    },
    async ({ boardId, artboardId, promoteSystem, mode, dryRun }) => {
      try {
        const result = await setDecidedArtboard(store, boardId, {
          artboardId,
          promoteSystem: promoteSystem ?? false,
          mode,
          dryRun: dryRun ?? false,
        });
        return okResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'import_design_tokens',
    {
      description:
        'Import CSS :root, Tailwind v4 @theme CSS, or W3C/Figma JSON tokens into Board.tokensCss.',
      inputSchema: {
        boardId: z.string().min(1),
        content: z.string().optional(),
        format: z.enum(['auto', 'css', 'tailwind', 'json']).optional(),
        localPath: z.string().optional(),
      },
    },
    async ({ boardId, content, format, localPath }) => {
      try {
        const result = await importTokensIntoBoard(store, boardId, {
          content,
          format,
          localPath,
        });
        return okResult(result);
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'list_board_references',
    {
      description: 'List multimodal reference metadata attached to a board.',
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
        const references = await store.listBoardReferences(boardId);
        return okResult({ references });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_board_reference',
    {
      description:
        'Fetch a board reference with native MCP image and/or text blocks (including rendered PDF page previews).',
      inputSchema: {
        referenceId: z.string().min(1),
      },
    },
    async ({ referenceId }) => {
      try {
        const ref = await store.getBoardReference(referenceId);
        if (!ref) {
          throw new StoreError('NOT_FOUND', `Reference not found: ${referenceId}`);
        }
        const content: Array<
          { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
        > = [
          {
            type: 'text',
            text: JSON.stringify({
              id: ref.id,
              boardId: ref.boardId,
              filename: ref.filename,
              role: ref.role,
              kind: ref.kind,
              status: ref.status,
              statusNote: ref.statusNote,
              extractedText: ref.extractedText,
            }),
          },
        ];

        if (ref.kind === 'image' && ref.assetKey) {
          const binary = await assetStore.get(ref.assetKey);
          if (binary) {
            content.push({
              type: 'image',
              data: Buffer.from(binary.bytes).toString('base64'),
              mimeType: binary.mimeType,
            });
          }
        } else if (ref.kind === 'pdf') {
          for (const key of ref.previewAssetKeys) {
            const pageBin = await assetStore.get(key);
            if (pageBin) {
              content.push({
                type: 'image',
                data: Buffer.from(pageBin.bytes).toString('base64'),
                mimeType: pageBin.mimeType,
              });
            }
          }
        }

        return { content };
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

  server.registerPrompt(
    'design_brief',
    {
      description:
        'Hydrate a 4-step anti-slop Open Canvas design brief with the board DESIGN.md, CSS tokens, references, and variant guidance.',
      argsSchema: {
        boardId: z.string().min(1),
        goal: z.string().optional(),
        variantCount: z.string().optional(),
      },
    },
    async ({ boardId, goal, variantCount }) => {
      const board = await store.getBoard(boardId);
      if (!board) {
        throw new McpError(ErrorCode.InvalidParams, `Board not found: ${boardId}`);
      }
      let parsedVariants = 2;
      if (variantCount !== undefined && variantCount.trim().length > 0) {
        if (!/^[1-6]$/.test(variantCount.trim())) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `variantCount must be an integer string between "1" and "6" (got "${variantCount}")`,
          );
        }
        parsedVariants = Number(variantCount.trim());
      }
      const refs = await store.listBoardReferences(boardId);
      const fonts = await store.listBoardFonts(boardId);
      const decidedArtboard = board.decidedArtboardId
        ? await store.getArtboard(board.decidedArtboardId)
        : null;

      const refLines =
        refs.length > 0
          ? refs
              .map(
                (r) =>
                  `- ${r.filename} [id: ${r.id}, role: ${r.role}, kind: ${r.kind}, status: ${r.status}]`,
              )
              .join('\n')
          : '- (none attached)';
      const fontLines =
        fonts.length > 0
          ? fonts.map((f) => `- ${f.family} (${f.weight} ${f.style})`).join('\n')
          : '- Bundled offline fonts: Plus Jakarta Sans, Instrument Serif, JetBrains Mono';

      const promptText = [
        `# Open Canvas Design Brief — ${board.name} (${board.id})`,
        goal
          ? `Goal: ${goal}`
          : 'Goal: Design a high-craft UI mockup aligned to the board design system.',
        `Variant count: ${parsedVariants} contrasting direction(s) via create_artboard.`,
        `Decided artboard ID: ${board.decidedArtboardId ?? 'none'}`,
        `Decided artboard title: ${decidedArtboard?.title ?? 'none'}`,
        '',
        '## Workflow Contract',
        '1. Source-first grounding: scan any target repo via `scan_codebase_design_system`, inspect attached references via `list_board_references` + `get_board_reference` (or chat mockups), and synthesize with `extract_design_system` before considering palette-free Output-Type blueprints (`web-app`, `mobile-app`, `landing-page`, `slide-deck`).',
        '2. Follow the board DESIGN.md and :root CSS tokens below (no hardcoded hex bypassing tokens, no purple gradients, no Inter/Roboto overrides, no lorem ipsum, include alt text).',
        '3. Push artboards via `create_artboard`, inspect the auto-returned viewport PNG + `audit` + `critique` (and run `compare_with_reference` when visual references are attached or `screenshot_artboard` for full-page captures).',
        '4. Self-fix every `error` and craft warning via `update_artboard` before finishing.',
        ...(decidedArtboard
          ? [
              '',
              '## Decided Artboard Anchor',
              `- Match canonical screen \`${decidedArtboard.title}\` (\`${decidedArtboard.id}\`, ${decidedArtboard.viewportPreset} ${decidedArtboard.width}x${decidedArtboard.height}).`,
            ]
          : []),
        '',
        '## DESIGN.md',
        board.designMd ||
          '(empty — run `scan_codebase_design_system`, `extract_design_system`, or `apply_design_preset` first)',
        '',
        '## Active :root Tokens',
        board.tokensCss || '(empty)',
        '',
        '## Attached References',
        refLines,
        '',
        '## Available Fonts',
        fontLines,
      ].join('\n');

      return {
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: promptText,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    'critique_artboard',
    {
      description:
        'Generate a structured critique and self-fix instruction hydrated with an artboard’s open audit issues and comments.',
      argsSchema: {
        artboardId: z.string().min(1),
      },
    },
    async ({ artboardId }) => {
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new McpError(ErrorCode.InvalidParams, `Artboard not found: ${artboardId}`);
      }
      const board = await store.getBoard(artboard.boardId);
      const staticAudit = auditArtboardStatic(artboard, board?.tokensCss ?? '');
      const openComments = await store.listComments(artboard.boardId, {
        artboardId: artboard.id,
        status: 'open',
      });

      const promptText = [
        `# Critique & Refine Artboard — ${artboard.title} (${artboard.id})`,
        `Board: ${board?.name ?? artboard.boardId} (${artboard.boardId})`,
        `Static audit score: ${staticAudit.score}/100 (${staticAudit.issues.length} issue(s))`,
        '',
        '## Static Issues',
        staticAudit.issues.length > 0
          ? staticAudit.issues
              .map(
                (i) =>
                  `- [${i.severity.toUpperCase()} ${i.ruleId}] ${i.message} Hint: ${i.fixHint}`,
              )
              .join('\n')
          : '- None',
        '',
        '## Open Comments',
        openComments.length > 0
          ? openComments.map((c) => `- (${c.selector}): ${c.body} [commentId: ${c.id}]`).join('\n')
          : '- None',
        '',
        'Call `screenshot_artboard` on this artboardId to inspect rendered layout and WCAG contrast, fix issues with `update_artboard`, and mark completed pins via `resolve_comment`.',
      ].join('\n');

      return {
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: promptText,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    'compare_with_reference',
    {
      description:
        'Return a board visual reference image and the rendered artboard PNG side by side with a strict visual-diff critique checklist.',
      argsSchema: {
        artboardId: z.string().min(1),
        referenceId: z.string().optional(),
      },
    },
    async ({ artboardId, referenceId }) => {
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new McpError(ErrorCode.InvalidParams, `Artboard not found: ${artboardId}`);
      }

      const refs = await store.listBoardReferences(artboard.boardId);
      let selectedRef: BoardReference | null = null;
      let selectedBinary: { bytes: Uint8Array; mimeType: string } | null = null;

      if (referenceId !== undefined && referenceId.trim().length > 0) {
        const targetId = referenceId.trim();
        const found = refs.find((r) => r.id === targetId);
        if (!found) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Reference not found on board ${artboard.boardId}: ${targetId}`,
          );
        }
        if (found.kind === 'doc') {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Reference ${found.id} (${found.filename}) is a text document with no visual preview image`,
          );
        }
        const bin = await loadReferenceVisualBinary(found);
        if (!bin) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Visual asset for reference ${found.id} (${found.filename}) is missing on disk`,
          );
        }
        selectedRef = found;
        selectedBinary = bin;
      } else {
        const orderedCandidates = [
          ...refs.filter((r) => r.kind === 'image' && r.status === 'ready'),
          ...refs.filter((r) => r.kind === 'image' && r.status !== 'ready'),
          ...refs.filter((r) => r.kind === 'pdf' && r.previewAssetKeys.length > 0),
        ];
        for (const candidate of orderedCandidates) {
          const bin = await loadReferenceVisualBinary(candidate);
          if (bin) {
            selectedRef = candidate;
            selectedBinary = bin;
            break;
          }
        }
        if (!selectedRef || !selectedBinary) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Board ${artboard.boardId} has no readable visual reference (image or PDF preview)`,
          );
        }
      }

      const capture = await captureArtboardScreenshot(
        store,
        screenshotRenderer,
        getBaseUrl,
        artboard.id,
        false,
        AUTO_SCREENSHOT_TIMEOUT_MS,
      );

      const messages: Array<{
        role: 'user';
        content: { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
      }> = [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `# Compare Artboard With Reference — ${artboard.title} (${artboard.id})`,
              `Target Reference: ${selectedRef.filename} [id: ${selectedRef.id}, role: ${selectedRef.role}, kind: ${selectedRef.kind}]`,
              'Reference image:',
            ].join('\n'),
          },
        },
        {
          role: 'user',
          content: {
            type: 'image',
            data: Buffer.from(selectedBinary.bytes).toString('base64'),
            mimeType: selectedBinary.mimeType,
          },
        },
      ];

      if (capture.pngBytes) {
        messages.push(
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Rendered Artboard (${artboard.width}x${artboard.height}, mode: ${capture.report.mode}, audit score: ${capture.report.score}/100):`,
            },
          },
          {
            role: 'user',
            content: {
              type: 'image',
              data: Buffer.from(capture.pngBytes).toString('base64'),
              mimeType: 'image/png',
            },
          },
        );
      }

      const issueLines =
        capture.report.issues.length > 0
          ? capture.report.issues
              .map(
                (i) =>
                  `- [${i.severity.toUpperCase()} ${i.ruleId}] ${i.message} (Hint: ${i.fixHint})`,
              )
              .join('\n')
          : '- None';

      messages.push({
        role: 'user',
        content: {
          type: 'text',
          text: [
            '## Visual-Diff Critique Checklist',
            '- **Palette & Surface Match:** Compare background, card surfaces, borders, and accent polarity against the reference image.',
            '- **Typography & Scale:** Compare heading-to-body ratio, font weight contrast, and tracking against the reference.',
            '- **Layout Density & Proportions:** Check alignment, grid rhythm, card padding, and whether any viewport void looks underfilled compared to the reference.',
            '- **Contrast & Accessibility:** Confirm text contrast on every solid and gradient band.',
            ...(capture.report.fallbackReason
              ? [`- **Capture Fallback Note:** ${capture.report.fallbackReason}`]
              : []),
            '',
            `## Current Audit Issues (${capture.report.score}/100, mode: ${capture.report.mode})`,
            issueLines,
            '',
            'Apply targeted visual and token improvements via `update_artboard` until the rendered output matches the reference craft.',
          ].join('\n'),
        },
      });

      return { messages };
    },
  );

  server.registerPrompt(
    'extract_design_system',
    {
      description:
        'Hydrate attached visual/doc references and optional codebase scan output so the agent can synthesize and lock DESIGN.md + :root tokens via update_design_system.',
      argsSchema: {
        boardId: z.string().min(1),
        codebasePath: z.string().optional(),
      },
    },
    async ({ boardId, codebasePath }) => {
      const board = await store.getBoard(boardId);
      if (!board) {
        throw new McpError(ErrorCode.InvalidParams, `Board not found: ${boardId}`);
      }

      let codebaseScan = null;
      if (codebasePath !== undefined && codebasePath.trim().length > 0) {
        try {
          codebaseScan = await scanCodebaseDesignSystem(codebasePath.trim());
        } catch (err) {
          if (err instanceof CodebaseScanError) {
            throw new McpError(ErrorCode.InvalidParams, err.message);
          }
          throw new McpError(
            ErrorCode.InvalidParams,
            err instanceof Error ? err.message : String(err),
          );
        }
      }

      const refs = await store.listBoardReferences(boardId);
      const messages: Array<{
        role: 'user';
        content: { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
      }> = [];
      const refWarnings: string[] = [];
      const docSummaries: string[] = [];

      for (const ref of refs) {
        if (ref.kind === 'image') {
          const bin = ref.assetKey ? await assetStore.get(ref.assetKey) : null;
          if (!bin) {
            refWarnings.push(
              `- Image reference ${ref.filename} [id: ${ref.id}] blob is unavailable on disk and was skipped.`,
            );
            continue;
          }
          messages.push(
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Attached Reference Image — ${ref.filename} [id: ${ref.id}, role: ${ref.role}]:`,
              },
            },
            {
              role: 'user',
              content: {
                type: 'image',
                data: Buffer.from(bin.bytes).toString('base64'),
                mimeType: bin.mimeType,
              },
            },
          );
        } else if (ref.kind === 'pdf') {
          let loadedPreview = false;
          for (let i = 0; i < ref.previewAssetKeys.length; i += 1) {
            const bin = await assetStore.get(ref.previewAssetKeys[i]!);
            if (!bin) {
              continue;
            }
            loadedPreview = true;
            messages.push(
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Attached Reference PDF Page ${i + 1} — ${ref.filename} [id: ${ref.id}, role: ${ref.role}]:`,
                },
              },
              {
                role: 'user',
                content: {
                  type: 'image',
                  data: Buffer.from(bin.bytes).toString('base64'),
                  mimeType: bin.mimeType,
                },
              },
            );
          }
          if (!loadedPreview && ref.previewAssetKeys.length > 0) {
            refWarnings.push(
              `- PDF reference ${ref.filename} [id: ${ref.id}] preview image(s) are unavailable on disk.`,
            );
          }
          if (ref.extractedText) {
            docSummaries.push(
              `### PDF Text: ${ref.filename} (${ref.role})\n${ref.extractedText.slice(0, 4000)}`,
            );
          }
        } else if (ref.kind === 'doc' && ref.extractedText) {
          docSummaries.push(
            `### Document: ${ref.filename} (${ref.role})\n${ref.extractedText.slice(0, 4000)}`,
          );
        }
      }

      const synthesisPrompt = [
        `# Extract & Lock Design System — ${board.name} (${board.id})`,
        `Current decidedArtboardId: ${board.decidedArtboardId ?? 'none'}`,
        '',
        '## Current Board State',
        '### DESIGN.md',
        board.designMd || '(empty)',
        '',
        '### :root Tokens',
        board.tokensCss || '(empty)',
        ...(codebaseScan
          ? [
              '',
              `## Scanned Codebase (${codebaseScan.rootPath})`,
              `Detected stack: ${codebaseScan.detectedStack.join(', ') || 'none'}`,
              `Scanned files: ${codebaseScan.scannedFiles.join(', ') || 'none'}`,
              `### Extracted Codebase DESIGN.md\n${codebaseScan.designMd}`,
              `### Extracted Codebase :root Tokens (${codebaseScan.tokenCount})\n${codebaseScan.tokensCss || '(none)'}`,
            ]
          : []),
        ...(docSummaries.length > 0
          ? ['', '## Attached Text & PDF Extracts', ...docSummaries]
          : []),
        ...(refWarnings.length > 0 ? ['', '## Reference Warnings', ...refWarnings] : []),
        '',
        '## Synthesis Instructions',
        '1. Extract exact colors, surface polarity, typography families/scale, spacing rhythm, border radii, and shadow/hairline treatments from the codebase and visual references above.',
        '2. Call `update_design_system` with a concise, actionable `DESIGN.md` and semantic `:root { ... }` CSS variables before generating artboards.',
        '3. Preserve existing user tokens unless intentionally replacing them.',
      ].join('\n');

      messages.push({
        role: 'user',
        content: {
          type: 'text',
          text: synthesisPrompt,
        },
      });

      return { messages };
    },
  );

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
