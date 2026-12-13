import type { Artboard, Board, BoardSection, Flow } from '../../shared/types.js';
import { buildImplementPrompt, type ImplementPromptResult } from './feedback-prompt.js';

export type HandoffScopeMode = 'board' | 'section' | 'selection';

export interface HandoffPromptExtras {
  includeSharedStyles: boolean;
  includeAssets: boolean;
  includePrototypeLinks: boolean;
}

export const DEFAULT_HANDOFF_PROMPT_EXTRAS: HandoffPromptExtras = {
  includeSharedStyles: true,
  includeAssets: true,
  includePrototypeLinks: true,
};

export interface BuildScopedHandoffPromptInput {
  board: Board;
  artboards: Artboard[];
  sections?: BoardSection[];
  flows?: Flow[];
  notesCount?: number;
  scope: HandoffScopeMode;
  selectedArtboardIds?: string[];
  selectedSectionId?: string | null;
  extras?: Partial<HandoffPromptExtras>;
}

export interface ScopedHandoffPromptResult extends ImplementPromptResult {
  scopeMode: HandoffScopeMode;
  scopedArtboardIds: string[];
  extras: HandoffPromptExtras;
  zipQueryParams: string | null;
}

/**
 * Resolves initial Handoff scope from the active canvas context.
 */
export function resolveInitialHandoffScope(input: {
  selectedArtboardIds: readonly string[];
  selectedSectionId: string | null;
  sections: readonly Pick<BoardSection, 'id'>[];
}): HandoffScopeMode {
  if (input.selectedArtboardIds.length > 0) {
    return 'selection';
  }
  if (input.selectedSectionId && input.sections.some((s) => s.id === input.selectedSectionId)) {
    return 'section';
  }
  return 'board';
}

function emptyScopedResult(
  scopeMode: HandoffScopeMode,
  toastText: string,
  extras: HandoffPromptExtras,
): ScopedHandoffPromptResult {
  return {
    scopeKind: 'empty',
    isEmpty: true,
    targetArtboards: [],
    responsiveReferences: [],
    toastText,
    prompt: '',
    scopeMode,
    scopedArtboardIds: [],
    extras,
    zipQueryParams: null,
  };
}

/**
 * Generates a strictly-scoped Implement prompt and `.zip` export query parameters,
 * applying `Shared styles`, `Assets`, and `Prototype links` extras toggles.
 */
export function buildScopedHandoffPrompt(
  input: BuildScopedHandoffPromptInput,
): ScopedHandoffPromptResult {
  const {
    board,
    artboards,
    sections = [],
    flows = [],
    notesCount = 0,
    scope,
    selectedArtboardIds = [],
    selectedSectionId = null,
  } = input;

  const extras: HandoffPromptExtras = {
    includeSharedStyles:
      input.extras?.includeSharedStyles ?? DEFAULT_HANDOFF_PROMPT_EXTRAS.includeSharedStyles,
    includeAssets: input.extras?.includeAssets ?? DEFAULT_HANDOFF_PROMPT_EXTRAS.includeAssets,
    includePrototypeLinks:
      input.extras?.includePrototypeLinks ?? DEFAULT_HANDOFF_PROMPT_EXTRAS.includePrototypeLinks,
  };

  if (scope === 'selection') {
    const validIds = selectedArtboardIds.filter((id) => artboards.some((a) => a.id === id));
    if (validIds.length === 0) {
      return emptyScopedResult('selection', 'Select at least one screen to hand off.', extras);
    }
    const base = buildImplementPrompt({
      board,
      artboards,
      sections,
      notesCount,
      selectedArtboardIds: validIds,
      selectedSectionId: null,
    });
    return finalizeResult(base, 'selection', flows, extras, null);
  }

  if (scope === 'section') {
    const section = selectedSectionId
      ? sections.find((s) => s.id === selectedSectionId)
      : undefined;
    if (!section) {
      return emptyScopedResult('section', 'Select a section to hand off.', extras);
    }
    const base = buildImplementPrompt({
      board,
      artboards,
      sections,
      notesCount,
      selectedArtboardIds: [],
      selectedSectionId: section.id,
    });
    return finalizeResult(base, 'section', flows, extras, section.id);
  }

  const base = buildImplementPrompt({
    board,
    artboards,
    sections,
    notesCount,
    selectedArtboardIds: [],
    selectedSectionId: null,
  });
  return finalizeResult(base, 'board', flows, extras, null);
}

function finalizeResult(
  base: ImplementPromptResult,
  scopeMode: HandoffScopeMode,
  flows: readonly Flow[],
  extras: HandoffPromptExtras,
  sectionId: string | null,
): ScopedHandoffPromptResult {
  if (base.isEmpty) {
    return {
      ...base,
      scopeMode,
      scopedArtboardIds: [],
      extras,
      zipQueryParams: null,
    };
  }

  const scopedArtboardIds = base.targetArtboards.map((a) => a.id);
  const scopedSet = new Set(scopedArtboardIds);
  const relevantFlowCount = flows.filter(
    (f) => scopedSet.has(f.fromArtboardId) || scopedSet.has(f.toArtboardId),
  ).length;

  let zipQueryParams = '';
  if (scopeMode === 'section' && sectionId) {
    zipQueryParams = `sectionId=${encodeURIComponent(sectionId)}`;
  } else if (scopeMode === 'selection') {
    zipQueryParams = `artboardIds=${scopedArtboardIds.map((id) => encodeURIComponent(id)).join(',')}`;
  }

  const flowSuffix =
    extras.includePrototypeLinks && relevantFlowCount > 0
      ? ` (${relevantFlowCount} ${relevantFlowCount === 1 ? 'flow' : 'flows'})`
      : '';

  const optionLines = [
    '',
    'Handoff options:',
    `- Shared styles: ${extras.includeSharedStyles ? 'include canonical DESIGN.md and tokensCss' : 'exclude shared token setup'}`,
    `- Assets: ${extras.includeAssets ? 'include extracted SVG and image assets' : 'exclude binary/SVG asset copying'}`,
    `- Prototype links: ${extras.includePrototypeLinks ? `include screen flow transitions${flowSuffix}` : 'exclude prototype flow wiring'}`,
  ];

  return {
    ...base,
    prompt: `${base.prompt}\n${optionLines.join('\n')}`,
    scopeMode,
    scopedArtboardIds,
    extras,
    zipQueryParams,
  };
}
