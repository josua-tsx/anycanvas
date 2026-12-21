import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { DESIGN_SKILLS, getDesignSkill, isDesignSkillId } from '../../shared/design-skills.js';
import type { DesignSkillId } from '../../shared/types.js';
import { StoreError } from '../../shared/types.js';
import {
  applySkillToBoard,
  importTokensIntoBoard,
  scanCodebaseIntoBoard,
  setDecidedArtboard,
  updateBoardDesignSystem,
} from '../quality-service.js';
import { assertCapability } from '../runtime-config.js';
import { validateArtboardStatus } from '../store/store-validators.js';
import { resolveWorkspaceLimits } from '../workspace-quota.js';
import {
  assertMcpWriteRole,
  errorResult,
  okResult,
  projectArtboardSummary,
  projectBoardSummary,
  type ResolvedCanvasMcpDeps,
  requireNonEmptyParam,
} from './helpers.js';

function parseDesignSkillId(raw: string | undefined): DesignSkillId | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = requireNonEmptyParam(raw, 'designSkillId');
  if (!isDesignSkillId(trimmed)) {
    throw new StoreError('NOT_FOUND', `Design skill not found: ${trimmed}`);
  }
  return trimmed;
}

export function registerBoardTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, workspaceId } = deps;

  server.registerTool(
    'boards',
    {
      description: 'List, get, create, or update boards.',
      inputSchema: {
        action: z.enum(['list', 'get', 'create', 'update']),
        boardId: z.string().optional(),
        pageId: z.string().optional(),
        name: z.string().optional(),
        designMd: z.string().optional(),
        tokensCss: z.string().optional(),
        linkedDesignMdPath: z.string().nullable().optional(),
        designSkillId: z.string().optional(),
        decidedArtboardId: z.string().nullable().optional(),
        prototypeStartArtboardId: z.string().nullable().optional(),
        status: z.string().optional(),
        promoteSystem: z.boolean().optional(),
        mode: z.enum(['merge', 'replace']).optional(),
        dryRun: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'list') {
          const boards = await store.listBoards(workspaceId);
          return okResult({ boards: boards.map(projectBoardSummary) });
        }

        if (args.action === 'create') {
          assertMcpWriteRole(deps);
          const name = requireNonEmptyParam(args.name, 'name');
          if (args.linkedDesignMdPath !== undefined && args.linkedDesignMdPath !== null) {
            assertCapability(deps.runtimeConfig, 'localFs', 'Linking a local DESIGN.md path');
          }
          const designSkillId = parseDesignSkillId(args.designSkillId);
          const board = await store.createBoard({
            name,
            workspaceId,
            ...(args.designMd !== undefined ? { designMd: args.designMd } : {}),
            ...(args.tokensCss !== undefined ? { tokensCss: args.tokensCss } : {}),
            ...(args.linkedDesignMdPath !== undefined
              ? { linkedDesignMdPath: args.linkedDesignMdPath }
              : {}),
            ...(designSkillId !== undefined ? { designSkillId } : {}),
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
        }

        const boardId = requireNonEmptyParam(args.boardId, 'boardId');
        await store.assertEntityInWorkspace('board', boardId, workspaceId);
        const existingBoard = await store.getBoard(boardId);
        if (!existingBoard) {
          throw new StoreError('NOT_FOUND', `Board not found: ${boardId}`);
        }

        if (args.action === 'get') {
          const statusFilter =
            args.status !== undefined ? validateArtboardStatus(args.status) : undefined;
          const requestedPageId =
            args.pageId !== undefined ? requireNonEmptyParam(args.pageId, 'pageId') : undefined;
          if (requestedPageId !== undefined) {
            await store.assertEntityInWorkspace('page', requestedPageId, workspaceId);
          }
          const [pages, artboards, flows] = await Promise.all([
            store.listBoardPages(boardId),
            store.listArtboards(boardId),
            store.listFlows(boardId),
          ]);
          if (requestedPageId !== undefined && !pages.some((p) => p.id === requestedPageId)) {
            throw new StoreError(
              'VALIDATION_ERROR',
              `Page ${requestedPageId} does not belong to board ${boardId}`,
            );
          }
          const filtered = artboards.filter((a) => {
            if (requestedPageId !== undefined && a.pageId !== requestedPageId) {
              return false;
            }
            if (statusFilter !== undefined && a.status !== statusFilter) {
              return false;
            }
            return true;
          });
          return okResult({
            board: projectBoardSummary(existingBoard),
            designSkillId: existingBoard.designSkillId,
            pages: pages.map((p) => ({
              id: p.id,
              name: p.name,
              position: p.position,
              artboardCount: artboards.filter((a) => a.pageId === p.id).length,
            })),
            artboards: filtered.map(projectArtboardSummary),
            flowCount: flows.length,
          });
        }

        assertMcpWriteRole(deps);

        const {
          name,
          decidedArtboardId,
          prototypeStartArtboardId,
          promoteSystem,
          mode,
          dryRun,
          designMd,
          tokensCss,
          linkedDesignMdPath,
        } = args;
        const designSkillId = parseDesignSkillId(args.designSkillId);
        const hasDecidedUpdate = decidedArtboardId !== undefined;
        const hasPromotionFlags =
          promoteSystem !== undefined || mode !== undefined || dryRun !== undefined;
        const hasMetaUpdate =
          name !== undefined ||
          prototypeStartArtboardId !== undefined ||
          designMd !== undefined ||
          tokensCss !== undefined ||
          linkedDesignMdPath !== undefined ||
          designSkillId !== undefined;

        if (!hasDecidedUpdate && !hasMetaUpdate) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'Provide at least one field to update (name, decidedArtboardId, prototypeStartArtboardId, designSkillId, designMd, or tokensCss).',
          );
        }
        if (hasPromotionFlags && !hasDecidedUpdate) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'promoteSystem, mode, and dryRun require decidedArtboardId.',
          );
        }
        if (dryRun === true && hasMetaUpdate) {
          throw new StoreError(
            'VALIDATION_ERROR',
            'dryRun: true cannot be combined with name, prototypeStartArtboardId, designSkillId, designMd, or tokensCss.',
          );
        }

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

        const extraBoardUpdate = {
          ...(name !== undefined ? { name } : {}),
          ...(prototypeStartArtboardId !== undefined ? { prototypeStartArtboardId } : {}),
          ...(designMd !== undefined ? { designMd } : {}),
          ...(tokensCss !== undefined ? { tokensCss } : {}),
          ...(linkedDesignMdPath !== undefined ? { linkedDesignMdPath } : {}),
          ...(designSkillId !== undefined ? { designSkillId } : {}),
        };

        if (hasDecidedUpdate) {
          const result = await setDecidedArtboard(store, boardId, {
            artboardId: decidedArtboardId,
            promoteSystem: promoteSystem ?? false,
            mode,
            dryRun: dryRun ?? false,
            extraBoardUpdate:
              Object.keys(extraBoardUpdate).length > 0 ? extraBoardUpdate : undefined,
          });
          return okResult({
            board: projectBoardSummary(result.board),
            ...(result.promotedPreview ? { promotedPreview: result.promotedPreview } : {}),
          });
        }

        const board = await store.updateBoard(boardId, extraBoardUpdate);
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
          'list_skills',
          'apply_skill',
          'scan_codebase',
          'import_tokens',
        ]),
        boardId: z.string().optional(),
        designMd: z.string().optional(),
        tokensCss: z.string().optional(),
        skillId: z.string().optional(),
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
        if (args.action === 'list_skills') {
          return okResult({
            skills: DESIGN_SKILLS.map((item) => ({
              id: item.id,
              name: item.name,
              summary: item.summary,
              skillMode: item.skillMode,
              fontPairing: item.fontPairing,
              palettePreview: item.palettePreview,
              defaultViewport: item.defaultViewport,
              defaultHeight: item.defaultHeight,
              tokensCss: item.tokensCss,
              designMd: item.designMd,
            })),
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
          const skill = getDesignSkill(board.designSkillId);
          const skillMode = board.designSkillId === 'neutral' ? 'neutral' : 'curated';
          return okResult({
            boardId: board.id,
            designMd: board.designMd,
            tokensCss: board.tokensCss,
            linkedDesignMdPath: board.linkedDesignMdPath,
            designSkillId: board.designSkillId,
            skillMode,
            ...(skillMode === 'curated' && skill
              ? {
                  skill: {
                    id: skill.id,
                    name: skill.name,
                    summary: skill.summary,
                    fontPairing: skill.fontPairing,
                  },
                }
              : {}),
            decidedArtboardId: board.decidedArtboardId ?? primaryDecided?.id ?? null,
            decidedArtboardTitle: primaryDecided?.title ?? null,
            decidedArtboards: decidedArtboards.map((a) => ({ id: a.id, title: a.title })),
          });
        }

        assertMcpWriteRole(deps);

        if (args.action === 'update') {
          if (args.designMd === undefined && args.tokensCss === undefined) {
            throw new StoreError('VALIDATION_ERROR', 'update requires designMd and/or tokensCss.');
          }
          const board = await updateBoardDesignSystem(store, boardId, {
            designMd: args.designMd,
            tokensCss: args.tokensCss,
            mode: args.mode,
          });
          return okResult({
            boardId: board.id,
            updated: true,
            designMdBytes: Buffer.byteLength(board.designMd, 'utf8'),
            tokensCssBytes: Buffer.byteLength(board.tokensCss, 'utf8'),
          });
        }

        if (args.action === 'apply_skill') {
          const skillId = requireNonEmptyParam(args.skillId, 'skillId');
          const board = await applySkillToBoard(store, boardId, skillId, args.mode ?? 'replace');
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
