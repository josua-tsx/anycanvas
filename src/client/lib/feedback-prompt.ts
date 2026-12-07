import { resolveEffectiveTokens, resolveEffectiveTweakValue } from '../../shared/css-tokens.js';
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
 * Formats a concise agent-ready feedback prompt summarizing the active board ID,
 * open comment count, Board.tokensCss, and any per-artboard token overrides (FR-11).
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

  const artboardsWithTweaks = targetedArtboards.filter((a) => a.tweakControls.length > 0);
  if (artboardsWithTweaks.length > 0) {
    lines.push('', 'Active custom tweak values:');
    for (const artboard of artboardsWithTweaks) {
      const effectiveByName = new Map(
        resolveEffectiveTokens(
          artboard.html,
          board.tokensCss,
          artboard.tokensCss,
          artboard.tweakControls,
        ).map((t) => [t.name, t]),
      );
      lines.push(`- ${artboard.title} (${artboard.id}):`);
      for (const control of artboard.tweakControls) {
        const effectiveValue = resolveEffectiveTweakValue(control, effectiveByName);
        const defaultNote =
          effectiveValue !== control.defaultValue ? ` (default: ${control.defaultValue})` : '';
        lines.push(
          `  - ${control.label} (${control.target.name}): ${effectiveValue}${defaultNote}`,
        );
      }
    }
  }

  if (scopeSet && scopedComments.length > 0) {
    const titles = new Map(artboards.map((a) => [a.id, a.title]));
    lines.push('', 'Open comments for selected screen(s):');
    for (const c of scopedComments) {
      lines.push(
        `- [${titles.get(c.artboardId) ?? c.artboardId}] (${formatCommentLocation(c)}): ${c.body} [commentId: ${c.id}]`,
      );
    }
  }

  if (pendingBriefs.length > 0) {
    lines.push('', `Pending briefs (${pendingBriefs.length}):`);
    for (const brief of pendingBriefs) {
      lines.push(`- [${brief.intent} · ${brief.fidelity}] ${brief.prompt} [briefId: ${brief.id}]`);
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

  const artboardTitleById = new Map(artboards.map((a) => [a.id, a.title]));
  if (board.prototypeStartArtboardId) {
    const startTitle =
      artboardTitleById.get(board.prototypeStartArtboardId) ?? board.prototypeStartArtboardId;
    lines.push('', `Prototype Start Screen: ${startTitle} (${board.prototypeStartArtboardId})`);
  }

  const relevantFlows = scopeSet
    ? flows.filter((f) => scopeSet.has(f.fromArtboardId) || scopeSet.has(f.toArtboardId))
    : flows;
  if (relevantFlows.length > 0) {
    lines.push('', `Screen Flows (${relevantFlows.length}):`);
    for (const f of relevantFlows) {
      const fromTitle = artboardTitleById.get(f.fromArtboardId) ?? f.fromArtboardId;
      const toTitle = artboardTitleById.get(f.toArtboardId) ?? f.toArtboardId;
      const trigger = f.triggerSelector ? `via \`${f.triggerSelector}\`` : 'screen-level';
      const labelPart = f.label ? `"${f.label}" ` : '';
      lines.push(`- ${fromTitle} → ${toTitle} (${labelPart}${trigger}, ${f.transition})`);
    }
  }

  lines.push(
    '',
    'Call `get_board_feedback` with this boardId to inspect all open pinned comments (including tags and region bounds), pending briefs, and `artboardTweakStates`, update the affected artboards via `update_artboard`, mark completed comments via `resolve_comment`, and close completed briefs via `complete_board_brief`.',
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
    'Call `get_design_system` and `get_board_feedback` first, apply changes via `create_artboard` / `update_artboard`, and mark any matching queued brief done with `complete_board_brief`.',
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
    `Target: ${formatCommentLocation(comment)}`,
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
