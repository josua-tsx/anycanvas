import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import { StoreError } from '../../shared/types.js';
import {
  applyPresetToBoard,
  importTokensIntoBoard,
  scanCodebaseIntoBoard,
  setDecidedArtboard,
} from '../quality-service.js';
import { errorResult, okResult, type ResolvedCanvasMcpDeps } from './helpers.js';

export function registerBoardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store } = deps;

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
    'set_prototype_start_artboard',
    {
      description:
        'Pin a same-board artboard as the Prototype Mode Start Screen (or pass null to clear).',
      inputSchema: {
        boardId: z.string().min(1),
        artboardId: z.string().min(1).nullable(),
      },
    },
    async ({ boardId, artboardId }) => {
      try {
        const board = await store.updateBoard(boardId, {
          prototypeStartArtboardId: artboardId,
        });
        return okResult({ board });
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
}
