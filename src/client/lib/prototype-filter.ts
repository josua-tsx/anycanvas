import type { Artboard, Flow } from '../../shared/types.js';

export type PrototypeScreenTab = 'connected' | 'explorations' | 'all';

export interface ClassifiedPrototypeScreens {
  connected: Artboard[];
  explorations: Artboard[];
  all: Artboard[];
  connectedIds: Set<string>;
}

/**
 * Classifies artboards into Connected (reachable or part of any flow, ordered BFS-first
 * from startArtboardId then preserving board order for disconnected flow components),
 * Explorations (no incoming or outgoing flows), and All (full board order).
 */
export function classifyPrototypeScreens(
  artboards: Artboard[],
  flows: Flow[],
  startArtboardId: string | null,
): ClassifiedPrototypeScreens {
  const byId = new Map<string, Artboard>();
  for (const artboard of artboards) {
    byId.set(artboard.id, artboard);
  }

  const connectedIds = new Set<string>();
  const outgoing = new Map<string, string[]>();

  for (const flow of flows) {
    if (!byId.has(flow.fromArtboardId) || !byId.has(flow.toArtboardId)) continue;
    connectedIds.add(flow.fromArtboardId);
    connectedIds.add(flow.toArtboardId);
    const list = outgoing.get(flow.fromArtboardId) ?? [];
    list.push(flow.toArtboardId);
    outgoing.set(flow.fromArtboardId, list);
  }

  const connected: Artboard[] = [];
  const visited = new Set<string>();

  if (startArtboardId && connectedIds.has(startArtboardId)) {
    const queue: string[] = [startArtboardId];
    visited.add(startArtboardId);
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const artboard = byId.get(currentId);
      if (artboard) connected.push(artboard);
      for (const nextId of outgoing.get(currentId) ?? []) {
        if (!visited.has(nextId) && byId.has(nextId)) {
          visited.add(nextId);
          queue.push(nextId);
        }
      }
    }
  }

  for (const artboard of artboards) {
    if (connectedIds.has(artboard.id) && !visited.has(artboard.id)) {
      visited.add(artboard.id);
      connected.push(artboard);
    }
  }

  const explorations = artboards.filter((artboard) => !connectedIds.has(artboard.id));

  return {
    connected,
    explorations,
    all: [...artboards],
    connectedIds,
  };
}

/**
 * Defaults to 'connected' when at least one flow exists on the board, otherwise 'all'.
 */
export function resolveDefaultPrototypeTab(flows: Flow[]): PrototypeScreenTab {
  return flows.length > 0 ? 'connected' : 'all';
}
