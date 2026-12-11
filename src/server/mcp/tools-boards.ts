import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import { AUTO_STAGGER_GAP_PX, type BoardSection, StoreError } from '../../shared/types.js';
import {
  applyPresetToBoard,
  importTokensIntoBoard,
  scanCodebaseIntoBoard,
  setDecidedArtboard,
} from '../quality-service.js';
import { assertCapability } from '../runtime-config.js';
import { validateBoardSectionPatch } from '../store/store-validators.js';
import { resolveWorkspaceLimits } from '../workspace-quota.js';
import {
  errorResult,
  okResult,
  projectBoardSummary,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
} from './helpers.js';

export function registerBoardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId } = deps;

  server.registerTool(
    'list_boards',
    {
      description: 'List boards.',
      inputSchema: {},
    },
    async () => {
      try {
        const boards = await store.listBoards(workspaceId);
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
        if (args.linkedDesignMdPath !== undefined && args.linkedDesignMdPath !== null) {
          assertCapability(deps.runtimeConfig, 'localFs', 'Linking a local DESIGN.md path');
        }
        const board = await store.createBoard({
          ...args,
          workspaceId,
          ...(deps.runtimeConfig.mode === 'cloud'
            ? {
                maxBoards: resolveWorkspaceLimits(
                  deps.runtimeConfig,
                  deps.workspaceKind,
                  deps.workspacePlan,
                ).maxBoards,
              }
            : {}),
        });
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
        section: z.record(z.string(), z.unknown()).optional(),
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
      section,
      promoteSystem,
      mode,
      dryRun,
    }) => {
      try {
        const hasDecidedUpdate = decidedArtboardId !== undefined;
        const hasSectionUpdate = section !== undefined;
        const hasPromotionFlags =
          promoteSystem !== undefined || mode !== undefined || dryRun !== undefined;

        if (
          !hasDecidedUpdate &&
          !hasSectionUpdate &&
          name === undefined &&
          prototypeStartArtboardId === undefined
        ) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'Provide at least one field to update (name, decidedArtboardId, prototypeStartArtboardId, or section).',
          );
        }
        if (hasPromotionFlags && !hasDecidedUpdate) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'promoteSystem, mode, and dryRun require decidedArtboardId.',
          );
        }
        if (
          dryRun === true &&
          (name !== undefined || prototypeStartArtboardId !== undefined || hasSectionUpdate)
        ) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'dryRun: true cannot be combined with name, prototypeStartArtboardId, or section.',
          );
        }

        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        if (
          deps.runtimeConfig.mode === 'cloud' &&
          typeof decidedArtboardId === 'string' &&
          decidedArtboardId.trim().length > 0
        ) {
          await store.assertEntityInWorkspace('artboard', decidedArtboardId.trim(), workspaceId);
        }
        if (
          deps.runtimeConfig.mode === 'cloud' &&
          typeof prototypeStartArtboardId === 'string' &&
          prototypeStartArtboardId.trim().length > 0
        ) {
          await store.assertEntityInWorkspace(
            'artboard',
            prototypeStartArtboardId.trim(),
            workspaceId,
          );
        }

        let sectionResult: BoardSection | undefined;
        let deletedSectionId: string | undefined;
        if (hasSectionUpdate) {
          const parsedSection = validateBoardSectionPatch(section);
          const existingBoard = await store.getBoard(boardId);
          if (!existingBoard) {
            throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
          }
          if (parsedSection.action === 'create') {
            if (parsedSection.id !== undefined) {
              const existingSection = await store.getBoardSection(parsedSection.id);
              if (existingSection) {
                await store.assertEntityInWorkspace('section', existingSection.id, workspaceId);
              }
            }
            let x = parsedSection.x;
            if (x === undefined) {
              const [sections, artboards] = await Promise.all([
                store.listBoardSections(boardId),
                store.listArtboards(boardId),
              ]);
              const rights = [
                ...sections.map((s) => s.x + s.width),
                ...artboards.map((a) => a.x + a.width),
              ];
              x = rights.length > 0 ? Math.max(...rights) + AUTO_STAGGER_GAP_PX : 0;
            }
            const y = parsedSection.y ?? 0;
            sectionResult = await store.createBoardSection({
              boardId,
              ...(parsedSection.id !== undefined ? { id: parsedSection.id } : {}),
              title: parsedSection.title,
              x,
              y,
              ...(parsedSection.width !== undefined ? { width: parsedSection.width } : {}),
              ...(parsedSection.height !== undefined ? { height: parsedSection.height } : {}),
              ...(parsedSection.color !== undefined ? { color: parsedSection.color } : {}),
            });
          } else if (parsedSection.action === 'update') {
            const existingSection = await store.getBoardSection(parsedSection.id);
            if (!existingSection) {
              throw new StoreError('NOT_FOUND', `Section not found: ${parsedSection.id}`);
            }
            if (existingSection.boardId !== boardId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `Section ${parsedSection.id} does not belong to board ${boardId}`,
              );
            }
            sectionResult = await store.updateBoardSection(parsedSection.id, {
              ...(parsedSection.title !== undefined ? { title: parsedSection.title } : {}),
              ...(parsedSection.x !== undefined ? { x: parsedSection.x } : {}),
              ...(parsedSection.y !== undefined ? { y: parsedSection.y } : {}),
              ...(parsedSection.width !== undefined ? { width: parsedSection.width } : {}),
              ...(parsedSection.height !== undefined ? { height: parsedSection.height } : {}),
              ...(parsedSection.color !== undefined ? { color: parsedSection.color } : {}),
            });
          } else {
            const existingSection = await store.getBoardSection(parsedSection.id);
            if (!existingSection) {
              throw new StoreError('NOT_FOUND', `Section not found: ${parsedSection.id}`);
            }
            if (existingSection.boardId !== boardId) {
              throw new StoreError(
                'VALIDATION_ERROR',
                `Section ${parsedSection.id} does not belong to board ${boardId}`,
              );
            }
            await store.deleteBoardSection(parsedSection.id);
            deletedSectionId = parsedSection.id;
          }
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
            ...(sectionResult ? { section: sectionResult } : {}),
            ...(deletedSectionId ? { deletedSectionId } : {}),
          });
        }

        if (name !== undefined || prototypeStartArtboardId !== undefined) {
          const board = await store.updateBoard(boardId, {
            ...(name !== undefined ? { name } : {}),
            ...(prototypeStartArtboardId !== undefined ? { prototypeStartArtboardId } : {}),
          });
          return okResult({
            board: projectBoardSummary(board),
            ...(sectionResult ? { section: sectionResult } : {}),
            ...(deletedSectionId ? { deletedSectionId } : {}),
          });
        }

        const board = (await store.getBoard(boardId))!;
        return okResult({
          board: projectBoardSummary(board),
          ...(sectionResult ? { section: sectionResult } : {}),
          ...(deletedSectionId ? { deletedSectionId } : {}),
        });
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
        await store.assertEntityInWorkspace('board', boardId, workspaceId);

        if (args.action === 'get') {
          const board = await store.getBoard(boardId);
          if (!board) {
            throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
          }
          const boardArtboards = await store.listArtboards(boardId);
          const decidedArtboards = boardArtboards.filter((a) => a.status === 'decided');
          const primaryDecided =
            (board.decidedArtboardId
              ? boardArtboards.find((a) => a.id === board.decidedArtboardId)
              : null) ??
            decidedArtboards[0] ??
            null;
          return okResult({
            boardId: board.id,
            designMd: board.designMd,
            tokensCss: board.tokensCss,
            linkedDesignMdPath: board.linkedDesignMdPath,
            decidedArtboardId: board.decidedArtboardId ?? primaryDecided?.id ?? null,
            decidedArtboardTitle: primaryDecided?.title ?? null,
            decidedArtboards: decidedArtboards.map((a) => ({ id: a.id, title: a.title })),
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
          const result = await scanCodebaseIntoBoard(
            store,
            boardId,
            {
              rootPath,
              dryRun,
              mode: args.mode,
            },
            deps.runtimeConfig,
          );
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

        const result = await importTokensIntoBoard(
          store,
          boardId,
          {
            content: args.content,
            format: args.format,
            localPath: args.localPath,
          },
          deps.runtimeConfig,
        );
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
