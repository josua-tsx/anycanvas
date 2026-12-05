import type { Artboard, Board, Comment } from '../../shared/types.js';

export interface BuildFeedbackPromptInput {
  board: Board;
  openComments: Comment[];
  artboards: Artboard[];
}

/**
 * Formats a concise agent-ready feedback prompt summarizing the active board ID,
 * open comment count, Board.tokensCss, and any per-artboard token overrides (FR-11).
 */
export function buildFeedbackPrompt({
  board,
  openComments,
  artboards,
}: BuildFeedbackPromptInput): string {
  const lines: string[] = [
    `Please apply the Open Canvas design feedback for board "${board.name}".`,
    `Board ID: ${board.id}`,
    `Open comments: ${openComments.length}`,
  ];

  const boardTokens = board.tokensCss.trim();
  if (boardTokens.length > 0) {
    lines.push('', 'Active Board.tokensCss:', '```css', boardTokens, '```');
  }

  const overrides = artboards.filter(
    (a) => typeof a.tokensCss === 'string' && a.tokensCss.trim().length > 0,
  );
  if (overrides.length > 0) {
    lines.push('', 'Per-artboard Artboard.tokensCss overrides:');
    for (const artboard of overrides) {
      lines.push(
        `- ${artboard.title} (${artboard.id}):`,
        '```css',
        artboard.tokensCss!.trim(),
        '```',
      );
    }
  }

  lines.push(
    '',
    'Call `get_board_feedback` with this boardId to inspect all open pinned comments, update the affected artboards via `update_artboard`, and mark completed comments via `resolve_comment`.',
  );

  return lines.join('\n');
}
