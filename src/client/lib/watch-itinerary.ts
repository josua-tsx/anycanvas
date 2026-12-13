import type { Flow } from '../../shared/types.js';

export type WatchItineraryMode = 'all-paths' | 'this-path';

export interface WatchItineraryStep {
  flowId: string;
  fromArtboardId: string;
  toArtboardId: string;
  triggerSelector: string | null;
  label: string;
  transition: Flow['transition'];
}

export interface BuildWatchItineraryInput {
  flows: readonly Flow[];
  startArtboardId: string | null | undefined;
  activeFlowId?: string | null;
  mode: WatchItineraryMode;
  artboardIds?: readonly string[];
}

export interface WatchItineraryResult {
  mode: WatchItineraryMode;
  startArtboardId: string | null;
  steps: WatchItineraryStep[];
  visitedArtboardIds: string[];
  isEmpty: boolean;
  emptyReason: string | null;
}

function toStep(flow: Flow): WatchItineraryStep {
  return {
    flowId: flow.id,
    fromArtboardId: flow.fromArtboardId,
    toArtboardId: flow.toArtboardId,
    triggerSelector: flow.triggerSelector,
    label: flow.label,
    transition: flow.transition,
  };
}

/**
 * Computes a deterministic, cycle-safe prototype walkthrough itinerary
 * for `All paths` (DFS) or `This path` (linear) Watch playback.
 */
export function buildWatchItinerary(input: BuildWatchItineraryInput): WatchItineraryResult {
  const { flows, startArtboardId, activeFlowId, mode, artboardIds } = input;

  const outgoingByScreen = new Map<string, Flow[]>();
  for (const flow of flows) {
    const list = outgoingByScreen.get(flow.fromArtboardId) ?? [];
    list.push(flow);
    outgoingByScreen.set(flow.fromArtboardId, list);
  }

  let originId: string | null =
    startArtboardId && startArtboardId.trim().length > 0 ? startArtboardId : null;
  if (!originId) {
    originId =
      artboardIds?.find((id) => (outgoingByScreen.get(id)?.length ?? 0) > 0) ??
      flows[0]?.fromArtboardId ??
      null;
  }

  if (!originId || (outgoingByScreen.get(originId)?.length ?? 0) === 0) {
    return {
      mode,
      startArtboardId: originId,
      steps: [],
      visitedArtboardIds: originId ? [originId] : [],
      isEmpty: true,
      emptyReason: 'No outgoing prototype flows from this screen.',
    };
  }

  const getOrderedOutgoing = (screenId: string): Flow[] => {
    const raw = outgoingByScreen.get(screenId) ?? [];
    if (screenId !== originId || !activeFlowId) {
      return raw;
    }
    const active = raw.find((f) => f.id === activeFlowId);
    if (!active) {
      return raw;
    }
    return [active, ...raw.filter((f) => f.id !== activeFlowId)];
  };

  const steps: WatchItineraryStep[] = [];
  const visitedOrder: string[] = [];

  if (mode === 'this-path') {
    const visited = new Set<string>();
    let curr: string | null = originId;
    while (curr && !visited.has(curr)) {
      visited.add(curr);
      visitedOrder.push(curr);
      const nextFlow: Flow | undefined = getOrderedOutgoing(curr)[0];
      if (!nextFlow) {
        break;
      }
      steps.push(toStep(nextFlow));
      curr = nextFlow.toArtboardId;
    }
  } else {
    const visitedOrigins = new Set<string>();
    const dfs = (curr: string) => {
      if (visitedOrigins.has(curr)) {
        return;
      }
      visitedOrigins.add(curr);
      visitedOrder.push(curr);
      for (const flow of getOrderedOutgoing(curr)) {
        steps.push(toStep(flow));
        if (!visitedOrigins.has(flow.toArtboardId)) {
          dfs(flow.toArtboardId);
        }
      }
    };
    dfs(originId);
  }

  return {
    mode,
    startArtboardId: originId,
    steps,
    visitedArtboardIds: visitedOrder,
    isEmpty: steps.length === 0,
    emptyReason: steps.length === 0 ? 'No outgoing prototype flows from this screen.' : null,
  };
}
