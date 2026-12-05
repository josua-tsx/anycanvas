import type { Artboard, ArtboardAuditReport, Board, Comment } from '../../shared/types.js';

export interface BuildFeedbackPromptInput {
  board: Board;
  openComments: Comment[];
  artboards: Artboard[];
  scopedArtboardIds?: string[];
  auditByArtboardId?: Record<string, ArtboardAuditReport>;
}

/**
 * Formats a concise agent-ready feedback prompt summarizing the active board ID,
 * open comment count, Board.tokensCss, and any per-artboard token overrides (FR-11).
 */
export function buildFeedbackPrompt({
  board,
  openComments,
  artboards,
  scopedArtboardIds,
  auditByArtboardId,
}: BuildFeedbackPromptInput): string {
  const scopeSet =
    scopedArtboardIds && scopedArtboardIds.length > 0 ? new Set(scopedArtboardIds) : null;
  const targetedArtboards = scopeSet
    ? artboards.filter((a) => scopeSet.has(a.id))
    : artboards;
  const scopedComments = scopeSet
    ? openComments.filter((c) => scopeSet.has(c.artboardId))
    : openComments;

  const lines: string[] = [
    `Please apply the Open Canvas design feedback for board "${board.name}".`,
    `Board ID: ${board.id}`,
    `Open comments: ${scopedComments.length}`,
  ];

  if (scopeSet && targetedArtboards.length > 0) {
    lines.push(
      `Scoped artboards: ${targetedArtboards.map((a) => `${a.title} (${a.id})`).join(', ')}`,
    );
  }

  const boardTokens = board.tokensCss.trim();
  if (boardTokens.length > 0) {
    lines.push('', 'Active Board.tokensCss:', '```css', boardTokens, '```');
  }

  const overrides = targetedArtboards.filter(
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

  if (scopeSet && scopedComments.length > 0) {
    const titles = new Map(artboards.map((a) => [a.id, a.title]));
    lines.push('', 'Open comments for selected screen(s):');
    for (const c of scopedComments) {
      lines.push(
        `- [${titles.get(c.artboardId) ?? c.artboardId}] (${c.selector}): ${c.body} [commentId: ${c.id}]`,
      );
    }
  }

  if (auditByArtboardId) {
    const auditLines: string[] = [];
    for (const artboard of targetedArtboards) {
      const report = auditByArtboardId[artboard.id];
      if (!report || report.issues.length === 0) {
        continue;
      }
      for (const issue of report.issues) {
        auditLines.push(
          `- [${artboard.title} (${artboard.id})] [${issue.severity.toUpperCase()} ${issue.ruleId}]${issue.selector ? ` (${issue.selector})` : ''}: ${issue.message} Hint: ${issue.fixHint}`,
        );
      }
    }
    if (auditLines.length > 0) {
      lines.push('', `Open audit issues (${auditLines.length}):`, ...auditLines);
    }
  }

  lines.push(
    '',
    'Call `get_board_feedback` with this boardId to inspect all open pinned comments, update the affected artboards via `update_artboard`, and mark completed comments via `resolve_comment`.',
  );

  return lines.join('\n');
}

export function buildSingleCommentPrompt(
  board: Board,
  artboard: Artboard | undefined,
  comment: Comment,
): string {
  const lines: string[] = [
    `Please address this Open Canvas comment on board "${board.name}".`,
    `Board ID: ${board.id}`,
    `Artboard: ${artboard ? `${artboard.title} (${artboard.id})` : comment.artboardId}`,
    `Comment ID: ${comment.id}`,
    `Target selector: ${comment.selector}`,
  ];
  if (comment.elementSnippet) {
    lines.push(`Element snippet: "${comment.elementSnippet}"`);
  }
  lines.push(
    `Feedback: ${comment.body}`,
    '',
    'Update the artboard via `update_artboard` and resolve via `resolve_comment`.',
  );
  return lines.join('\n');
}
