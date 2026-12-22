import type { Artboard, BoardFlowStart, Flow } from '../../shared/types.js';

export interface PrototypeNamedFlow {
  /** Stable key: persisted `flowStart.id`, `legacy:<artboardId>`, or `auto:<rootArtboardId>`. */
  id: string;
  /** Non-null when backed by a persisted `board_flow_starts` row. */
  flowStartId: string | null;
  /** Display name of the flow. */
  name: string;
  /** Starting artboard ID for this flow. */
  startArtboardId: string;
  /** True when explicitly pinned in `board_flow_starts` (or legacy fallback). */
  isPinned: boolean;
  /** Page-scoped screens ordered BFS-first from `startArtboardId`. */
  screens: Artboard[];
}

export interface ClusteredPrototypeFlows {
  namedFlows: PrototypeNamedFlow[];
  unlinked: Artboard[];
  allPageScreens: Artboard[];
  connectedIds: Set<string>;
}

function collectBfsScreens(
  startId: string,
  byId: Map<string, Artboard>,
  outgoing: Map<string, string[]>,
): Artboard[] {
  const start = byId.get(startId);
  if (!start) {
    return [];
  }
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];
  const screens: Artboard[] = [];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const artboard = byId.get(currentId);
    if (artboard) {
      screens.push(artboard);
    }
    for (const nextId of outgoing.get(currentId) ?? []) {
      if (!visited.has(nextId) && byId.has(nextId)) {
        visited.add(nextId);
        queue.push(nextId);
      }
    }
  }
  return screens;
}

/**
 * Clusters a page's artboards and flows into Named Flows (explicit `board_flow_starts` first,
 * then auto-derived BFS roots of remaining connected components) plus `unlinked` screens.
 */
export function clusterPrototypeFlows(input: {
  pageArtboards: Artboard[];
  flows: Flow[];
  flowStarts: BoardFlowStart[];
  legacyStartArtboardId?: string | null;
}): ClusteredPrototypeFlows {
  const { pageArtboards, flows, flowStarts, legacyStartArtboardId = null } = input;
  const byId = new Map<string, Artboard>();
  for (const artboard of pageArtboards) {
    byId.set(artboard.id, artboard);
  }

  const connectedIds = new Set<string>();
  const pageOutgoing = new Map<string, string[]>();
  const pageInDegree = new Map<string, number>();
  const pageOutDegree = new Map<string, number>();

  for (const flow of flows) {
    const fromOnPage = byId.has(flow.fromArtboardId);
    const toOnPage = byId.has(flow.toArtboardId);
    if (fromOnPage) {
      connectedIds.add(flow.fromArtboardId);
      pageOutDegree.set(flow.fromArtboardId, (pageOutDegree.get(flow.fromArtboardId) ?? 0) + 1);
    }
    if (toOnPage) {
      connectedIds.add(flow.toArtboardId);
    }
    if (fromOnPage && toOnPage) {
      const list = pageOutgoing.get(flow.fromArtboardId) ?? [];
      list.push(flow.toArtboardId);
      pageOutgoing.set(flow.fromArtboardId, list);
      pageInDegree.set(flow.toArtboardId, (pageInDegree.get(flow.toArtboardId) ?? 0) + 1);
    }
  }

  const namedFlows: PrototypeNamedFlow[] = [];
  const coveredIds = new Set<string>();

  const pageFlowStarts = flowStarts
    .filter((fs) => byId.has(fs.artboardId))
    .slice()
    .sort((a, b) => a.position - b.position);

  // Explicit persisted flow starts on this page first
  for (const fs of pageFlowStarts) {
    const screens = collectBfsScreens(fs.artboardId, byId, pageOutgoing);
    for (const s of screens) {
      coveredIds.add(s.id);
    }
    namedFlows.push({
      id: fs.id,
      flowStartId: fs.id,
      name: fs.name,
      startArtboardId: fs.artboardId,
      isPinned: true,
      screens,
    });
  }

  // Safe fallback for single-page/shared callers without board_flow_starts rows
  if (flowStarts.length === 0 && legacyStartArtboardId && byId.has(legacyStartArtboardId)) {
    const startArt = byId.get(legacyStartArtboardId)!;
    const screens = collectBfsScreens(startArt.id, byId, pageOutgoing);
    for (const s of screens) {
      coveredIds.add(s.id);
    }
    namedFlows.push({
      id: `legacy:${startArt.id}`,
      flowStartId: null,
      name: startArt.title,
      startArtboardId: startArt.id,
      isPinned: true,
      screens,
    });
  }

  // Auto-derive BFS roots for remaining connected components on this page
  const remainingConnected = () =>
    pageArtboards.filter((a) => connectedIds.has(a.id) && !coveredIds.has(a.id));

  let uncovered = remainingConnected();
  while (uncovered.length > 0) {
    const naturalRoot = uncovered.find(
      (a) => (pageInDegree.get(a.id) ?? 0) === 0 && (pageOutDegree.get(a.id) ?? 0) > 0,
    );
    const root = naturalRoot ?? uncovered[0]!;
    const screens = collectBfsScreens(root.id, byId, pageOutgoing);
    for (const s of screens) {
      coveredIds.add(s.id);
    }
    namedFlows.push({
      id: `auto:${root.id}`,
      flowStartId: null,
      name: root.title,
      startArtboardId: root.id,
      isPinned: false,
      screens,
    });
    uncovered = remainingConnected();
  }

  const unlinked = pageArtboards.filter((a) => !coveredIds.has(a.id));

  return {
    namedFlows,
    unlinked,
    allPageScreens: [...pageArtboards],
    connectedIds,
  };
}

/**
 * Resolves the initial screen ID when entering Prototype mode or switching pages:
 * 1. First explicitly pinned flow start on the page
 * 2. First selected artboard on the page
 * 3. First auto-derived flow root on the page
 * 4. First unlinked / page screen
 */
export function resolveInitialPrototypeScreen(input: {
  clustered: ClusteredPrototypeFlows;
  selectedArtboardIds: string[];
}): string | null {
  const { clustered, selectedArtboardIds } = input;
  if (clustered.allPageScreens.length === 0) {
    return null;
  }
  const pageIds = new Set(clustered.allPageScreens.map((a) => a.id));

  const firstPinned = clustered.namedFlows.find((f) => f.isPinned);
  if (firstPinned) {
    return firstPinned.startArtboardId;
  }

  for (const selectedId of selectedArtboardIds) {
    if (pageIds.has(selectedId)) {
      return selectedId;
    }
  }

  if (clustered.namedFlows.length > 0) {
    return clustered.namedFlows[0]!.startArtboardId;
  }

  return clustered.unlinked[0]?.id ?? clustered.allPageScreens[0]?.id ?? null;
}
