import { isArtboardInSection } from './section-geometry.js';
import type {
  Artboard,
  Board,
  BoardPage,
  BoardSection,
  HandoffArtboardRole,
  HandoffScope,
  HandoffStatusFilter,
} from './types.js';

export interface ResolveHandoffScopeInput {
  board: Pick<Board, 'id' | 'name' | 'prototypeStartArtboardId'>;
  artboards: Artboard[];
  sections: BoardSection[];
  mode: 'selection' | 'section' | 'page' | 'board';
  selectedArtboardIds?: string[];
  targetSection?: BoardSection;
  targetPage?: Pick<BoardPage, 'id' | 'name'>;
  statusFilter: HandoffStatusFilter;
}

export interface ResolvedHandoffEntry {
  artboard: Artboard;
  role: HandoffArtboardRole;
  referenceFor: string[];
}

export interface ResolveHandoffScopeResult {
  entries: ResolvedHandoffEntry[];
  targets: Artboard[];
  responsiveReferences: Artboard[];
  scope: HandoffScope;
  warnings: string[];
}

function makeExactSourceKey(artboard: Artboard): string {
  return JSON.stringify([artboard.html, artboard.tokensCss ?? '', artboard.tweakControls]);
}

function makeViewportKey(artboard: Artboard): string {
  return `${artboard.viewportPreset}:${artboard.width}`;
}

function compareSpatialOrder<T extends { x: number; y: number }>(
  a: T,
  b: T,
  indexMap: Map<T, number>,
): number {
  if (a.y !== b.y) {
    return a.y - b.y;
  }
  if (a.x !== b.x) {
    return a.x - b.x;
  }
  return (indexMap.get(a) ?? 0) - (indexMap.get(b) ?? 0);
}

function orderTargets(
  targets: Artboard[],
  mode: 'selection' | 'section' | 'page' | 'board',
  board: Pick<Board, 'prototypeStartArtboardId'>,
  artboardIndex: Map<Artboard, number>,
  sections: BoardSection[],
): Artboard[] {
  if (mode === 'selection' || targets.length <= 1) {
    return [...targets];
  }

  const startId = board.prototypeStartArtboardId;
  const startArtboard = startId ? targets.find((t) => t.id === startId) : undefined;
  const remaining = startArtboard ? targets.filter((t) => t.id !== startId) : [...targets];

  let orderedRemaining: Artboard[];
  if (mode === 'section' || sections.length === 0) {
    orderedRemaining = [...remaining].sort((a, b) => compareSpatialOrder(a, b, artboardIndex));
  } else {
    const sectionIndex = new Map<BoardSection, number>(sections.map((s, idx) => [s, idx]));
    const sortedSections = [...sections].sort((a, b) => compareSpatialOrder(a, b, sectionIndex));
    const grouped = new Map<string, Artboard[]>();
    for (const sec of sortedSections) {
      grouped.set(sec.id, []);
    }
    const unsectioned: Artboard[] = [];

    for (const target of remaining) {
      const firstSection = sortedSections.find((sec) => isArtboardInSection(target, sec));
      if (firstSection) {
        grouped.get(firstSection.id)!.push(target);
      } else {
        unsectioned.push(target);
      }
    }

    orderedRemaining = [];
    for (const sec of sortedSections) {
      const list = grouped.get(sec.id)!;
      list.sort((a, b) => compareSpatialOrder(a, b, artboardIndex));
      orderedRemaining.push(...list);
    }
    unsectioned.sort((a, b) => compareSpatialOrder(a, b, artboardIndex));
    orderedRemaining.push(...unsectioned);
  }

  return startArtboard ? [startArtboard, ...orderedRemaining] : orderedRemaining;
}

/**
 * Pure shared scope resolver for handoff target selection, Option 1 ordering
 * (Prototype Start pin first, then canvas reading order), and exact-source
 * responsive-reference matching.
 */
export function resolveHandoffScope(input: ResolveHandoffScopeInput): ResolveHandoffScopeResult {
  const {
    board,
    artboards,
    sections,
    mode,
    selectedArtboardIds,
    targetSection,
    targetPage,
    statusFilter,
  } = input;
  const warnings: string[] = [];
  const artboardIndex = new Map<Artboard, number>(artboards.map((a, idx) => [a, idx]));

  let rawTargets: Artboard[] = [];
  let scope: HandoffScope;

  if (mode === 'selection') {
    const byId = new Map(artboards.map((a) => [a.id, a]));
    const seen = new Set<string>();
    for (const rawId of selectedArtboardIds ?? []) {
      const id = rawId.trim();
      if (!seen.has(id)) {
        const found = byId.get(id);
        if (found) {
          seen.add(id);
          rawTargets.push(found);
        }
      }
    }
    scope = {
      mode: 'selection',
      status: statusFilter,
      fallbackToDrafts: false,
    };
  } else if (mode === 'section' && targetSection) {
    const inSection = artboards.filter((a) => isArtboardInSection(a, targetSection));
    let fallbackToDrafts = false;
    if (inSection.length === 0) {
      warnings.push(`Section "${targetSection.title}" contains 0 artboards.`);
      rawTargets = [];
    } else if (statusFilter === 'all') {
      rawTargets = inSection;
    } else {
      const decidedInSection = inSection.filter((a) => a.status === 'decided');
      if (decidedInSection.length > 0) {
        rawTargets = decidedInSection;
      } else {
        fallbackToDrafts = true;
        rawTargets = inSection;
        warnings.push(
          `No decided screens in section "${targetSection.title}"; falling back to ${inSection.length} draft(s) in that section.`,
        );
      }
    }
    scope = {
      mode: 'section',
      sectionId: targetSection.id,
      sectionTitle: targetSection.title,
      status: statusFilter,
      fallbackToDrafts,
    };
  } else if (mode === 'page' && targetPage) {
    const inPage = artboards.filter((a) => a.pageId === targetPage.id);
    let fallbackToDrafts = false;
    if (inPage.length === 0) {
      warnings.push(`Page "${targetPage.name}" contains 0 artboards.`);
      rawTargets = [];
    } else if (statusFilter === 'all') {
      rawTargets = inPage;
    } else {
      const decidedOnPage = inPage.filter((a) => a.status === 'decided');
      if (decidedOnPage.length > 0) {
        rawTargets = decidedOnPage;
      } else {
        fallbackToDrafts = true;
        rawTargets = inPage;
        warnings.push(
          `No decided screens on page "${targetPage.name}"; falling back to ${inPage.length} draft(s) on that page.`,
        );
      }
    }
    scope = {
      mode: 'page',
      pageId: targetPage.id,
      pageName: targetPage.name,
      status: statusFilter,
      fallbackToDrafts,
    };
  } else {
    let fallbackToDrafts = false;
    if (artboards.length === 0) {
      warnings.push(`Board "${board.name}" contains 0 artboards.`);
      rawTargets = [];
    } else if (statusFilter === 'all') {
      rawTargets = artboards;
    } else {
      const decided = artboards.filter((a) => a.status === 'decided');
      if (decided.length > 0) {
        rawTargets = decided;
      } else {
        fallbackToDrafts = true;
        rawTargets = artboards;
        warnings.push(
          `No decided screens on board "${board.name}"; falling back to ${artboards.length} draft(s).`,
        );
      }
    }
    scope = {
      mode: 'board',
      status: statusFilter,
      fallbackToDrafts,
    };
  }

  const sectionsForOrdering =
    mode === 'page' && targetPage ? sections.filter((s) => s.pageId === targetPage.id) : sections;
  const orderedTargets = orderTargets(rawTargets, mode, board, artboardIndex, sectionsForOrdering);
  const targetIds = new Set(orderedTargets.map((t) => t.id));
  const targetOrderIndex = new Map<string, number>(orderedTargets.map((t, idx) => [t.id, idx]));

  const candidateDrafts = artboards.filter((a) => {
    if (a.status !== 'draft' || targetIds.has(a.id)) {
      return false;
    }
    if (mode === 'section' && targetSection) {
      return isArtboardInSection(a, targetSection);
    }
    if (mode === 'page' && targetPage) {
      return a.pageId === targetPage.id;
    }
    return true;
  });

  const targetsBySource = new Map<string, Artboard[]>();
  for (const target of orderedTargets) {
    const key = makeExactSourceKey(target);
    const list = targetsBySource.get(key) ?? [];
    list.push(target);
    targetsBySource.set(key, list);
  }

  const draftsBySource = new Map<string, Artboard[]>();
  for (const draft of candidateDrafts) {
    const key = makeExactSourceKey(draft);
    if (!targetsBySource.has(key)) {
      continue;
    }
    const list = draftsBySource.get(key) ?? [];
    list.push(draft);
    draftsBySource.set(key, list);
  }

  const matchedReferences: Array<{ artboard: Artboard; referenceFor: string[] }> = [];

  for (const [sourceKey, groupTargets] of targetsBySource) {
    const groupDrafts = draftsBySource.get(sourceKey);
    if (!groupDrafts || groupDrafts.length === 0) {
      continue;
    }

    const occupiedViewportKeys = new Set<string>();
    let hasTargetViewportConflict = false;
    for (const target of groupTargets) {
      const vk = makeViewportKey(target);
      if (occupiedViewportKeys.has(vk)) {
        hasTargetViewportConflict = true;
        break;
      }
      occupiedViewportKeys.add(vk);
    }

    if (hasTargetViewportConflict) {
      warnings.push(
        `Skipped responsive-reference matching for "${groupTargets[0]!.title}" because multiple targets share the same viewport.`,
      );
      continue;
    }

    const groupTargetIds = groupTargets.map((t) => t.id);
    const draftsByViewport = new Map<string, Artboard[]>();
    for (const draft of groupDrafts) {
      const vk = makeViewportKey(draft);
      const list = draftsByViewport.get(vk) ?? [];
      list.push(draft);
      draftsByViewport.set(vk, list);
    }

    for (const [vk, vkDrafts] of draftsByViewport) {
      if (occupiedViewportKeys.has(vk)) {
        continue;
      }
      if (vkDrafts.length > 1) {
        warnings.push(
          `Skipped responsive-reference matching at ${vk} for "${groupTargets[0]!.title}" because ${vkDrafts.length} drafts share that viewport.`,
        );
        continue;
      }
      matchedReferences.push({
        artboard: vkDrafts[0]!,
        referenceFor: groupTargetIds,
      });
    }
  }

  matchedReferences.sort((a, b) => {
    const idxA = targetOrderIndex.get(a.referenceFor[0] ?? '') ?? Number.MAX_SAFE_INTEGER;
    const idxB = targetOrderIndex.get(b.referenceFor[0] ?? '') ?? Number.MAX_SAFE_INTEGER;
    if (idxA !== idxB) {
      return idxA - idxB;
    }
    if (a.artboard.viewportPreset !== b.artboard.viewportPreset) {
      return a.artboard.viewportPreset.localeCompare(b.artboard.viewportPreset);
    }
    if (a.artboard.width !== b.artboard.width) {
      return a.artboard.width - b.artboard.width;
    }
    return (artboardIndex.get(a.artboard) ?? 0) - (artboardIndex.get(b.artboard) ?? 0);
  });

  const entries: ResolvedHandoffEntry[] = [
    ...orderedTargets.map((artboard) => ({
      artboard,
      role: 'target' as const,
      referenceFor: [],
    })),
    ...matchedReferences.map(({ artboard, referenceFor }) => ({
      artboard,
      role: 'responsive-reference' as const,
      referenceFor,
    })),
  ];

  return {
    entries,
    targets: orderedTargets,
    responsiveReferences: matchedReferences.map((r) => r.artboard),
    scope,
    warnings,
  };
}
