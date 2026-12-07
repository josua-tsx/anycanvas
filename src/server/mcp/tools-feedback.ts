import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { resolveEffectiveTokens, resolveEffectiveTweakValue } from '../../shared/css-tokens.js';
import { StoreError } from '../../shared/types.js';
import { buildHandoffPayload } from '../handoff.js';
import { errorResult, okResult, type ResolvedCanvasMcpDeps } from './helpers.js';

export function registerFeedbackTools(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, assetStore } = deps;

  server.registerTool(
    'get_board_feedback',
    {
      description:
        'Return all open pinned comments, pending briefs, open audit issues, artboardTweakStates, Board.tokensCss, and per-artboard Artboard.tokensCss overrides.',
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
        const [artboards, openComments, pendingBriefs, flows] = await Promise.all([
          store.listArtboards(boardId),
          store.listComments(boardId, { status: 'open' }),
          store.listBoardBriefs(boardId, 'pending'),
          store.listFlows(boardId),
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
        const artboardTweakStates = artboards
          .filter((a) => a.tweakControls.length > 0)
          .map((a) => {
            const effectiveByName = new Map(
              resolveEffectiveTokens(a.html, board.tokensCss, a.tokensCss, a.tweakControls).map(
                (t) => [t.name, t],
              ),
            );
            return {
              artboardId: a.id,
              title: a.title,
              controls: a.tweakControls.map((control) => ({
                id: control.id,
                label: control.label,
                target: control.target,
                value: resolveEffectiveTweakValue(control, effectiveByName),
                defaultValue: control.defaultValue,
              })),
            };
          });
        return okResult({
          boardId: board.id,
          prototypeStartArtboardId: board.prototypeStartArtboardId,
          tokensCss: board.tokensCss,
          artboardTokenOverrides,
          artboardTweakStates,
          openComments,
          pendingBriefs,
          openAuditIssues,
          flows,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'list_board_briefs',
    {
      description: 'List queued design briefs for a board, optionally filtered by status.',
      inputSchema: {
        boardId: z.string().min(1),
        status: z.enum(['pending', 'done']).optional(),
      },
    },
    async ({ boardId, status }) => {
      try {
        const briefs = await store.listBoardBriefs(boardId, status);
        return okResult({ briefs });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'complete_board_brief',
    {
      description: 'Mark a queued board brief as done (idempotent).',
      inputSchema: {
        briefId: z.string().min(1),
      },
    },
    async ({ briefId }) => {
      try {
        const brief = await store.updateBoardBrief(briefId, { status: 'done' });
        return okResult({ brief });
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
}
