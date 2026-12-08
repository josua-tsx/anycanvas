import type {
  Artboard,
  ArtboardAuditReport,
  Board,
  BoardBrief,
  BriefFidelity,
  BriefIntent,
  Comment,
  Flow,
} from '../../shared/types.js';

export interface BuildFeedbackPromptInput {
  board: Board;
  openComments: Comment[];
  artboards: Artboard[];
  pendingBriefs?: BoardBrief[];
  flows?: Flow[];
  scopedArtboardIds?: string[];
  auditByArtboardId?: Record<string, ArtboardAuditReport>;
}

function formatCommentLocation(comment: Comment): string {
  const parts: string[] = [];
  if (comment.tag) {
    parts.push(`#${comment.tag}`);
  }
  if (comment.wPct !== null && comment.hPct !== null) {
    parts.push(
      `region ${comment.xPct.toFixed(1)}%,${comment.yPct.toFixed(1)}% ${comment.wPct.toFixed(1)}%x${comment.hPct.toFixed(1)}%`,
    );
  }
  if (comment.selector) {
    parts.push(comment.selector);
  }
  return parts.join(' · ') || 'canvas point';
}

/**
 * Formats a concise pointer feedback prompt with board ID, scope, counts,
 * and pending brief summaries without pasting full tokens, overrides, audits, or flows.
 */
export function buildFeedbackPrompt({
  board,
  openComments,
  artboards,
  pendingBriefs = [],
  flows = [],
  scopedArtboardIds,
  auditByArtboardId,
}: BuildFeedbackPromptInput): string {
  const scopeSet =
    scopedArtboardIds && scopedArtboardIds.length > 0 ? new Set(scopedArtboardIds) : null;
  const targetedArtboards = scopeSet ? artboards.filter((a) => scopeSet.has(a.id)) : artboards;
  const scopedComments = scopeSet
    ? openComments.filter((c) => scopeSet.has(c.artboardId))
    : openComments;

  const lines: string[] = [
    `Apply Open Canvas feedback on board "${board.name}".`,
    `Board ID: ${board.id}`,
    `Open comments: ${scopedComments.length}`,
  ];

  if (scopeSet && targetedArtboards.length > 0) {
    lines.push(
      `Scoped artboards: ${targetedArtboards.map((a) => `${a.title} (${a.id})`).join(', ')}`,
    );
  }

  if (auditByArtboardId) {
    let auditIssueCount = 0;
    for (const artboard of targetedArtboards) {
      auditIssueCount += auditByArtboardId[artboard.id]?.issues.length ?? 0;
    }
    if (auditIssueCount > 0) {
      lines.push(`Open audit issues: ${auditIssueCount}`);
    }
  }

  if (board.prototypeStartArtboardId) {
    const startTitle =
      artboards.find((a) => a.id === board.prototypeStartArtboardId)?.title ??
      board.prototypeStartArtboardId;
    lines.push(`Prototype Start Screen: ${startTitle} (${board.prototypeStartArtboardId})`);
  }

  const relevantFlows = scopeSet
    ? flows.filter((f) => scopeSet.has(f.fromArtboardId) || scopeSet.has(f.toArtboardId))
    : flows;
  if (relevantFlows.length > 0) {
    lines.push(`Screen flows: ${relevantFlows.length}`);
  }

  if (pendingBriefs.length > 0) {
    lines.push('', `Pending briefs (${pendingBriefs.length}):`);
    for (const brief of pendingBriefs) {
      lines.push(`- [${brief.intent} · ${brief.fidelity}] ${brief.prompt} [briefId: ${brief.id}]`);
    }
  }

  const scopeHint =
    targetedArtboards.length === 1 && scopeSet
      ? ` (pass \`artboardId: "${targetedArtboards[0]!.id}"\` to scope)`
      : '';

  lines.push(
    '',
    `Call \`get_board_feedback\` for this boardId${scopeHint} (set \`includeTokens: true\` or \`includeFlows: true\` if needed), patch via \`update_artboard\` (\`edits\`), verify with \`inspect_artboard\`, and batch-close via \`resolve_feedback\`.`,
  );

  return lines.join('\n');
}

export function buildBriefPrompt(input: {
  board: Board;
  intent: BriefIntent;
  fidelity: BriefFidelity;
  prompt: string;
  targetArtboards?: Artboard[];
}): string {
  const lines = [
    `Execute this Open Canvas design brief on board "${input.board.name}".`,
    `Board ID: ${input.board.id}`,
    `Intent: ${input.intent}`,
    `Fidelity: ${input.fidelity}`,
  ];
  if (input.targetArtboards && input.targetArtboards.length > 0) {
    lines.push(
      `Target artboards: ${input.targetArtboards.map((a) => `${a.title} (${a.id})`).join(', ')}`,
    );
  }
  lines.push(
    '',
    'Brief:',
    input.prompt.trim(),
    '',
    'Call `design_system` (`get`) and `get_board_feedback` first, apply changes via `create_artboard` / `update_artboard`, and mark completed briefs done with `resolve_feedback`.',
  );
  return lines.join('\n');
}

export function buildSingleCommentPrompt(
  board: Board,
  artboard: Artboard | undefined,
  comment: Comment,
): string {
  const lines: string[] = [
    `Address this Open Canvas comment on board "${board.name}".`,
    `Board ID: ${board.id}`,
    `Artboard: ${artboard ? `${artboard.title} (${artboard.id})` : comment.artboardId}`,
    `Comment ID: ${comment.id}`,
    `Target: ${formatCommentLocation(comment)}`,
  ];
  if (comment.elementSnippet) {
    lines.push(`Element snippet: "${comment.elementSnippet}"`);
  }
  lines.push(
    `Feedback: ${comment.body}`,
    '',
    'Update the artboard via `update_artboard` (prefer `edits`) and resolve via `resolve_feedback`.',
  );
  return lines.join('\n');
}
