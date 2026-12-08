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
import {
  errorResult,
  okResult,
  projectBoardSummary,
  type ResolvedCanvasMcpDeps,
} from './helpers.js';

function requireNonEmptyParam(value: string | undefined, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError('VALIDATION_ERROR', `${name} is required`);
  }
  return value.trim();
}

export function registerBoardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store } = deps;

  server.registerTool(
    'list_boards',
    {
      description: 'List boards.',
      inputSchema: {},
    },
    async () => {
      try {
        const boards = await store.listBoards();
        return okResult({ boards: boards.map(projectBoardSummary) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'create_board',
    {
      description: 'Create board.',
      inputSchema: {
        name: z.string(),
        designMd: z.string().optional(),
        tokensCss: z.string().optional(),
        linkedDesignMdPath: z.string().nullable().optional(),
      },
    },
    async (args) => {
      try {
        const board = await store.createBoard(args);
        return okResult({ board: projectBoardSummary(board) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'update_board',
    {
      description: 'Update board metadata/anchors.',
      inputSchema: {
        boardId: z.string(),
        name: z.string().optional(),
        decidedArtboardId: z.string().nullable().optional(),
        prototypeStartArtboardId: z.string().nullable().optional(),
        promoteSystem: z.boolean().optional(),
        mode: z.enum(['merge', 'replace']).optional(),
        dryRun: z.boolean().optional(),
      },
    },
    async ({
      boardId,
      name,
      decidedArtboardId,
      prototypeStartArtboardId,
      promoteSystem,
      mode,
      dryRun,
    }) => {
      try {
        const hasDecidedUpdate = decidedArtboardId !== undefined;
        const hasPromotionFlags =
          promoteSystem !== undefined || mode !== undefined || dryRun !== undefined;

        if (!hasDecidedUpdate && name === undefined && prototypeStartArtboardId === undefined) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'Provide at least one field to update (name, decidedArtboardId, or prototypeStartArtboardId).',
          );
        }
        if (hasPromotionFlags && !hasDecidedUpdate) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'promoteSystem, mode, and dryRun require decidedArtboardId.',
          );
        }
        if (dryRun === true && (name !== undefined || prototypeStartArtboardId !== undefined)) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'dryRun: true cannot be combined with name or prototypeStartArtboardId.',
          );
        }

        if (hasDecidedUpdate) {
          const extraBoardUpdate =
            name !== undefined || prototypeStartArtboardId !== undefined
              ? {
                  ...(name !== undefined ? { name } : {}),
                  ...(prototypeStartArtboardId !== undefined ? { prototypeStartArtboardId } : {}),
                }
              : undefined;
          const result = await setDecidedArtboard(store, boardId, {
            artboardId: decidedArtboardId,
            promoteSystem: promoteSystem ?? false,
            mode,
            dryRun: dryRun ?? false,
            extraBoardUpdate,
          });
          return okResult({
            board: projectBoardSummary(result.board),
            ...(result.promotedPreview ? { promotedPreview: result.promotedPreview } : {}),
          });
        }

        const board = await store.updateBoard(boardId, {
          ...(name !== undefined ? { name } : {}),
          ...(prototypeStartArtboardId !== undefined ? { prototypeStartArtboardId } : {}),
        });
        return okResult({ board: projectBoardSummary(board) });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'design_system',
    {
      description: 'Manage board design system.',
      inputSchema: {
        action: z.enum([
          'get',
          'update',
          'list_presets',
          'apply_preset',
          'scan_codebase',
          'import_tokens',
        ]),
        boardId: z.string().optional(),
        designMd: z.string().optional(),
        tokensCss: z.string().optional(),
        presetId: z.string().optional(),
        mode: z.enum(['merge', 'replace']).optional(),
        rootPath: z.string().optional(),
        dryRun: z.boolean().optional(),
        content: z.string().optional(),
        format: z.enum(['auto', 'css', 'tailwind', 'json']).optional(),
        localPath: z.string().optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'list_presets') {
          return okResult({
            presets: DESIGN_PRESETS.map(
              ({ id, name, summary, defaultViewport, defaultHeight }) => ({
                id,
                name,
                summary,
                defaultViewport,
                defaultHeight,
              }),
            ),
          });
        }

        const boardId = requireNonEmptyParam(args.boardId, 'boardId');

        if (args.action === 'get') {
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
        }

        if (args.action === 'update') {
          if (args.designMd === undefined && args.tokensCss === undefined) {
            throw new StoreError('VALIDATION_ERROR', 'update requires designMd and/or tokensCss.');
          }
          const board = await store.updateBoard(boardId, {
            designMd: args.designMd,
            tokensCss: args.tokensCss,
          });
          return okResult({
            boardId: board.id,
            updated: true,
            designMdBytes: Buffer.byteLength(board.designMd, 'utf8'),
            tokensCssBytes: Buffer.byteLength(board.tokensCss, 'utf8'),
          });
        }

        if (args.action === 'apply_preset') {
          const presetId = requireNonEmptyParam(args.presetId, 'presetId');
          const board = await applyPresetToBoard(store, boardId, presetId, args.mode ?? 'replace');
          return okResult({
            boardId: board.id,
            updated: true,
            designMdBytes: Buffer.byteLength(board.designMd, 'utf8'),
            tokensCssBytes: Buffer.byteLength(board.tokensCss, 'utf8'),
          });
        }

        if (args.action === 'scan_codebase') {
          const rootPath = requireNonEmptyParam(args.rootPath, 'rootPath');
          const dryRun = args.dryRun ?? false;
          const result = await scanCodebaseIntoBoard(store, boardId, {
            rootPath,
            dryRun,
            mode: args.mode,
          });
          return okResult({
            boardId: result.board.id,
            updated: !dryRun,
            scanSummary: {
              rootPath: result.scan.rootPath,
              detectedStack: result.scan.detectedStack,
              scannedFiles: result.scan.scannedFiles,
              tokenCount: result.scan.tokenCount,
              hasDesignMd: result.scan.designMd.trim().length > 0,
              applied: !dryRun,
            },
            ...(dryRun
              ? { designMd: result.scan.designMd, tokensCss: result.scan.tokensCss }
              : {
                  designMdBytes: Buffer.byteLength(result.board.designMd, 'utf8'),
                  tokensCssBytes: Buffer.byteLength(result.board.tokensCss, 'utf8'),
                }),
          });
        }

        const result = await importTokensIntoBoard(store, boardId, {
          content: args.content,
          format: args.format,
          localPath: args.localPath,
        });
        return okResult({
          boardId: result.board.id,
          updated: true,
          tokenCount: result.importedCount,
          tokensCssBytes: Buffer.byteLength(result.board.tokensCss, 'utf8'),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
