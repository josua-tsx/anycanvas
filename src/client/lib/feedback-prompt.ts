import { isArtboardInSection } from '../../shared/section-geometry.js';
import type {
  Artboard,
  ArtboardAuditReport,
  Board,
  BoardBrief,
  BoardSection,
  BriefFidelity,
  BriefIntent,
  Comment,
  Flow,
} from '../../shared/types.js';

export interface BuildImplementPromptInput {
  board: Board;
  artboards: Artboard[];
  sections?: BoardSection[];
  notesCount?: number;
  selectedArtboardIds?: string[];
  selectedSectionId?: string | null;
}

export interface ImplementPromptResult {
  scopeKind: 'selection' | 'section' | 'board-decided' | 'board-drafts-fallback';
  targetArtboards: Artboard[];
  section?: BoardSection;
  toastText: string;
  prompt: string;
}

/**
 * Formats an authoritative coding-agent implementation brief with strict scope
 * precedence (selected artboards -> selected section -> board Decided -> all drafts fallback),
 * pointing the agent to `export_handoff` without pasting raw CSS or HTML.
 */
export function buildImplementPrompt({
  board,
  artboards,
  sections = [],
  notesCount = 0,
  selectedArtboardIds = [],
  selectedSectionId = null,
}: BuildImplementPromptInput): ImplementPromptResult {
  const selectedIdsSet = new Set(selectedArtboardIds);
  const selectedArtboards =
    selectedIdsSet.size > 0 ? artboards.filter((a) => selectedIdsSet.has(a.id)) : [];

  let scopeKind: ImplementPromptResult['scopeKind'];
  let targetArtboards: Artboard[];
  let section: BoardSection | undefined;
  let toastText: string;
  let scopeSummary: string;
  let fallbackNotice: string | null = null;
  let exportHint: string;

  if (selectedArtboards.length > 0) {
    scopeKind = 'selection';
    targetArtboards = selectedArtboards;
    const count = selectedArtboards.length;
    toastText = `Copied Implement Prompt · ${count} selected ${count === 1 ? 'screen' : 'screens'}`;
    scopeSummary = `${count} selected ${count === 1 ? 'screen' : 'screens'}`;
    const idsList = selectedArtboards.map((a) => `"${a.id}"`).join(', ');
    exportHint = `\`export_handoff({ boardId: "${board.id}", artboardIds: [${idsList}], includePreviews: true })\``;
  } else if (selectedSectionId && sections.some((s) => s.id === selectedSectionId)) {
    section = sections.find((s) => s.id === selectedSectionId)!;
    scopeKind = 'section';
    const inSection = artboards.filter((a) => isArtboardInSection(a, section!));
    const decidedInSection = inSection.filter((a) => a.status === 'decided');
    if (decidedInSection.length > 0) {
      targetArtboards = decidedInSection;
      toastText = `Copied Implement Prompt · ${section.title} (${decidedInSection.length} Decided)`;
      scopeSummary = `Section "${section.title}" (${decidedInSection.length} Decided)`;
    } else if (inSection.length > 0) {
      targetArtboards = inSection;
      toastText = `Copied Implement Prompt · ${section.title} (${inSection.length} ${inSection.length === 1 ? 'draft' : 'drafts'} · none Decided)`;
      scopeSummary = `Section "${section.title}" (${inSection.length} ${inSection.length === 1 ? 'draft' : 'drafts'} · none Decided)`;
      fallbackNotice = `Note: No screens in section "${section.title}" are marked Decided yet; falling back to all ${inSection.length} ${inSection.length === 1 ? 'draft' : 'drafts'} in this section.`;
    } else {
      targetArtboards = [];
      toastText = `Copied Implement Prompt · ${section.title} (0 screens)`;
      scopeSummary = `Section "${section.title}" (0 screens)`;
      fallbackNotice = `Note: Section "${section.title}" currently contains 0 screens.`;
    }
    exportHint = `\`export_handoff({ boardId: "${board.id}", sectionId: "${section.id}", includePreviews: true })\``;
  } else {
    const boardDecided = artboards.filter((a) => a.status === 'decided');
    if (boardDecided.length > 0) {
      scopeKind = 'board-decided';
      targetArtboards = boardDecided;
      toastText = `Copied Implement Prompt · ${board.name} (${boardDecided.length} Decided)`;
      scopeSummary = `Board Decided screens (${boardDecided.length} Decided)`;
    } else {
      scopeKind = 'board-drafts-fallback';
      targetArtboards = artboards;
      toastText = `Copied Implement Prompt · ${board.name} (${artboards.length} ${artboards.length === 1 ? 'draft' : 'drafts'} · none Decided)`;
      scopeSummary = `All board drafts (${artboards.length} ${artboards.length === 1 ? 'draft' : 'drafts'} · none Decided)`;
      fallbackNotice = `Note: No screens are marked Decided yet; falling back to all ${artboards.length} ${artboards.length === 1 ? 'draft' : 'drafts'} on this board.`;
    }
    exportHint = `\`export_handoff({ boardId: "${board.id}", includePreviews: true })\``;
  }

  const lines: string[] = [
    `Implement the Open Canvas design from board "${board.name}".`,
    `Board ID: ${board.id}`,
  ];
  if (section) {
    lines.push(`Section: ${section.title} (${section.id})`);
  }
  lines.push(`Scope: ${scopeSummary}`);
  if (fallbackNotice) {
    lines.push(fallbackNotice);
  }
  if (targetArtboards.length > 0) {
    lines.push(`Target screens: ${targetArtboards.map((a) => `${a.title} (${a.id})`).join(', ')}`);
  }
  if (notesCount > 0) {
    lines.push(`Board notes: ${notesCount}`);
  }
  lines.push(
    '',
    `1. Call ${exportHint} to fetch the authoritative HTML, \`designMd\`, \`tokensCss\`, \`notes\`, \`assets\`, and visual previews.`,
    '2. Visually inspect every returned screen preview image before writing code.',
    '3. Copy extracted assets into the app and apply the canonical `DESIGN.md` and `tokensCss` tokens without diverging.',
  );

  return {
    scopeKind,
    targetArtboards,
    ...(section ? { section } : {}),
    toastText,
    prompt: lines.join('\n'),
  };
}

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

  const stakeholderCount = scopedComments.filter((c) => c.authorType === 'stakeholder').length;
  const openCommentsLine =
    stakeholderCount > 0
      ? `Open comments: ${scopedComments.length} (${stakeholderCount} from stakeholders)`
      : `Open comments: ${scopedComments.length}`;

  const lines: string[] = [
    `Apply Open Canvas feedback on board "${board.name}".`,
    `Board ID: ${board.id}`,
    openCommentsLine,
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
  if (comment.authorType === 'stakeholder' && comment.authorName) {
    lines.push(`Author: [Stakeholder: ${comment.authorName}]`);
  }
  if (comment.authorType === 'member' && comment.authorName) {
    lines.push(`Author: [Member: ${comment.authorName}]`);
  }
  lines.push(
    `Feedback: ${comment.body}`,
    '',
    'Update the artboard via `update_artboard` (prefer `edits`) and resolve via `resolve_feedback`.',
  );
  return lines.join('\n');
}
