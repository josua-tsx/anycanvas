import { resolveHandoffScope } from '../../shared/handoff-scope.js';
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
  scopeKind: 'selection' | 'section' | 'board-decided' | 'board-drafts-fallback' | 'empty';
  isEmpty: boolean;
  targetArtboards: Artboard[];
  responsiveReferences: Artboard[];
  section?: BoardSection;
  toastText: string;
  prompt: string;
}

/**
 * Formats an authoritative coding-agent implementation brief with strict scope
 * precedence (selected artboards -> selected section -> board Decided -> all drafts fallback),
 * pointing the agent to `export_handoff` without pasting raw CSS, HTML, or O(N) screen lists.
 */
export function buildImplementPrompt({
  board,
  artboards,
  sections = [],
  notesCount = 0,
  selectedArtboardIds = [],
  selectedSectionId = null,
}: BuildImplementPromptInput): ImplementPromptResult {
  const artboardById = new Map(artboards.map((a) => [a.id, a]));
  const validSelectedIds = selectedArtboardIds
    .map((id) => id.trim())
    .filter((id) => artboardById.has(id));

  let mode: 'selection' | 'section' | 'board' = 'board';
  let section: BoardSection | undefined;

  if (validSelectedIds.length > 0) {
    mode = 'selection';
  } else if (selectedSectionId && sections.some((s) => s.id === selectedSectionId)) {
    mode = 'section';
    section = sections.find((s) => s.id === selectedSectionId)!;
  }

  const resolved = resolveHandoffScope({
    board,
    artboards,
    sections,
    mode,
    selectedArtboardIds: mode === 'selection' ? validSelectedIds : undefined,
    targetSection: section,
    statusFilter: 'decided',
  });

  const targetArtboards = resolved.targets;
  const responsiveReferences = resolved.responsiveReferences;

  if (targetArtboards.length === 0) {
    return {
      scopeKind: 'empty',
      isEmpty: true,
      targetArtboards: [],
      responsiveReferences: [],
      ...(section ? { section } : {}),
      toastText: section
        ? `No screens to hand off in "${section.title}"`
        : `No screens to hand off on "${board.name}"`,
      prompt: '',
    };
  }

  const refCount = responsiveReferences.length;
  const refToastSuffix =
    refCount > 0 ? ` · ${refCount} ${refCount === 1 ? 'responsive ref' : 'responsive refs'}` : '';
  const refScopeSuffix =
    refCount > 0 ? `, ${refCount} responsive ${refCount === 1 ? 'reference' : 'references'}` : '';

  let scopeKind: ImplementPromptResult['scopeKind'];
  let toastText: string;
  let scopeSummary: string;
  let fallbackNotice: string | null = null;
  let exportHint: string;

  const count = targetArtboards.length;
  if (mode === 'selection') {
    scopeKind = 'selection';
    toastText = `Copied Implement Prompt · ${count} selected ${count === 1 ? 'screen' : 'screens'}${refToastSuffix}`;
    scopeSummary = `${count} selected ${count === 1 ? 'screen' : 'screens'}${refScopeSuffix}`;
    const idsList = targetArtboards.map((a) => `"${a.id}"`).join(', ');
    exportHint = `\`export_handoff({ boardId: "${board.id}", artboardIds: [${idsList}], includePreviews: true })\``;
  } else if (mode === 'section' && section) {
    scopeKind = 'section';
    if (!resolved.scope.fallbackToDrafts) {
      toastText = `Copied Implement Prompt · ${section.title} (${count} Decided)${refToastSuffix}`;
      scopeSummary = `Section "${section.title}" (${count} Decided${refScopeSuffix})`;
    } else {
      toastText = `Copied Implement Prompt · ${section.title} (${count} ${count === 1 ? 'draft' : 'drafts'} · none Decided)${refToastSuffix}`;
      scopeSummary = `Section "${section.title}" (${count} ${count === 1 ? 'draft' : 'drafts'} · none Decided${refScopeSuffix})`;
      fallbackNotice = `Note: No screens in section "${section.title}" are marked Decided yet; falling back to all ${count} ${count === 1 ? 'draft' : 'drafts'} in this section.`;
    }
    exportHint = `\`export_handoff({ boardId: "${board.id}", artboardIds: [${targetArtboards.map((a) => `"${a.id}"`).join(', ')}], includePreviews: true })\``;
  } else {
    if (!resolved.scope.fallbackToDrafts) {
      scopeKind = 'board-decided';
      toastText = `Copied Implement Prompt · ${board.name} (${count} Decided)${refToastSuffix}`;
      scopeSummary = `Board Decided screens (${count} Decided${refScopeSuffix})`;
    } else {
      scopeKind = 'board-drafts-fallback';
      toastText = `Copied Implement Prompt · ${board.name} (${count} ${count === 1 ? 'draft' : 'drafts'} · none Decided)${refToastSuffix}`;
      scopeSummary = `All board drafts (${count} ${count === 1 ? 'draft' : 'drafts'} · none Decided${refScopeSuffix})`;
      fallbackNotice = `Note: No screens are marked Decided yet; falling back to all ${count} ${count === 1 ? 'draft' : 'drafts'} on this board.`;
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
  if (notesCount > 0) {
    lines.push(`Board notes: ${notesCount}`);
  }
  lines.push(
    '',
    `1. Call ${exportHint} to fetch the authoritative HTML, \`designMd\`, \`tokensCss\`, \`notes\`, \`assets\`, \`handoffChecklist\`, and visual previews.`,
    '2. Follow the returned `handoffChecklist` in target build order, adapting linked responsive references and exercising interactive/motion states beyond the opening frame.',
    '3. Copy extracted assets and apply canonical `DESIGN.md` and `tokensCss` tokens; for any screen without a preview image, render locally at its recorded dimensions, compare same-size before/after, fix discrepancies, and explicitly report every target and reference (naming any unverified or unreachable screen).',
  );

  return {
    scopeKind,
    isEmpty: false,
    targetArtboards,
    responsiveReferences,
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
    `Call \`board_feedback\` (\`get\`) for this boardId${scopeHint} (set \`includeTokens: true\` or \`includeFlows: true\` if needed), patch via \`update_artboard\` (\`edits\`), verify with \`inspect_artboard\`, and batch-close via \`board_feedback\` (\`resolve\`).`,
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
    'Call `design_system` (`get`) and `board_feedback` (`get`) first, apply changes via `create_artboards` / `update_artboard`, and mark completed comments done with `board_feedback` (`resolve`).',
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
    'Update the artboard via `update_artboard` (prefer `edits`) and resolve via `board_feedback` (`resolve`).',
  );
  return lines.join('\n');
}
