import { normalizeAgentClientName } from '../../shared/agent-name.js';
import {
  type AgentActivitySnapshot,
  type Artboard,
  AUTO_STAGGER_GAP_PX,
  DEFAULT_ARTBOARD_HEIGHT,
  type StoreChangeEvent,
  VIEWPORT_WIDTHS,
} from '../../shared/types.js';

export type LiveCursorMotionMode = 'animated' | 'static';
export type LiveCursorPhase = 'active' | 'flourish';

export const LIVE_CURSOR_FLOURISH_MS = 2_000;

export interface LiveFlourishEntry {
  artboardId: string;
  agentName: string;
  kind: 'create' | 'update';
  expiresAt: number;
}

export interface LiveEditCursorTarget {
  eventId: string;
  artboardId: string;
  agentName: string;
  startedAt: string;
  phase: LiveCursorPhase;
  kind: 'create' | 'update';
  labels: readonly ['Layout', 'Copy', 'Style'];
}

export interface LiveBuildDraftTarget {
  eventId: string;
  boardId: string;
  agentName: string;
  startedAt: string;
  x: number;
  y: number;
  width: number;
  height: number;
  labels: readonly ['Layout', 'Art', 'Copy'];
}

export interface LiveCursorTargets {
  editTargets: LiveEditCursorTarget[];
  buildDrafts: LiveBuildDraftTarget[];
}

export interface DeriveLiveCursorOptions {
  clearedArtboardIds?: ReadonlySet<string>;
  clearedBuildCount?: number;
  flourishes?: ReadonlyMap<string, LiveFlourishEntry>;
  nowMs?: number;
}

const EDIT_LABELS = ['Layout', 'Copy', 'Style'] as const;
const BUILD_LABELS = ['Layout', 'Art', 'Copy'] as const;

function resolveDisplayAgentName(
  eventAgent: string | null | undefined,
  snapshotAgent: string | null | undefined,
): string {
  return (
    normalizeAgentClientName(eventAgent) ?? normalizeAgentClientName(snapshotAgent) ?? 'MCP Agent'
  );
}

/**
 * Derives live MCP edit and build cursor targets from in-flight `activeCount > 0`
 * events merged with unexpired post-write `flourish` arrivals.
 */
export function deriveLiveCursorTargets(
  agentActivity: AgentActivitySnapshot | null,
  activeBoardId: string | null,
  artboards: readonly Pick<Artboard, 'id' | 'x' | 'y' | 'width' | 'height'>[],
  options: DeriveLiveCursorOptions = {},
): LiveCursorTargets {
  if (!activeBoardId) {
    return { editTargets: [], buildDrafts: [] };
  }

  const nowMs = options.nowMs ?? Date.now();
  const clearedArtboardIds = options.clearedArtboardIds;
  const clearedBuildCount = Math.max(0, options.clearedBuildCount ?? 0);
  const artboardIds = new Set(artboards.map((a) => a.id));

  const editTargets: LiveEditCursorTarget[] = [];
  const seenEditArtboards = new Set<string>();
  const pendingCreates: NonNullable<AgentActivitySnapshot['recentEvents']> = [];

  if (agentActivity && agentActivity.activeCount > 0) {
    const runningEvents = agentActivity.recentEvents.filter((e) => e.status === 'running');
    for (const event of runningEvents) {
      const agentName = resolveDisplayAgentName(event.agentName, agentActivity.agentName);
      if (event.toolName === 'update_artboard') {
        if (
          event.artboardId &&
          artboardIds.has(event.artboardId) &&
          !clearedArtboardIds?.has(event.artboardId) &&
          !seenEditArtboards.has(event.artboardId)
        ) {
          seenEditArtboards.add(event.artboardId);
          editTargets.push({
            eventId: event.id,
            artboardId: event.artboardId,
            agentName,
            startedAt: event.startedAt,
            phase: 'active',
            kind: 'update',
            labels: EDIT_LABELS,
          });
        }
      } else if (event.toolName === 'create_artboards' && event.boardId === activeBoardId) {
        pendingCreates.push(event);
      }
    }
  }

  if (options.flourishes) {
    for (const entry of options.flourishes.values()) {
      if (
        entry.expiresAt > nowMs &&
        artboardIds.has(entry.artboardId) &&
        !seenEditArtboards.has(entry.artboardId)
      ) {
        seenEditArtboards.add(entry.artboardId);
        editTargets.push({
          eventId: `flourish-${entry.artboardId}`,
          artboardId: entry.artboardId,
          agentName: resolveDisplayAgentName(entry.agentName, agentActivity?.agentName),
          startedAt: new Date(entry.expiresAt - LIVE_CURSOR_FLOURISH_MS).toISOString(),
          phase: 'flourish',
          kind: entry.kind,
          labels: EDIT_LABELS,
        });
      }
    }
  }

  pendingCreates.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const remainingCreates =
    clearedBuildCount > 0 ? pendingCreates.slice(clearedBuildCount) : pendingCreates;

  const baseRight = artboards.reduce(
    (max, a) => Math.max(max, a.x + a.width),
    Number.NEGATIVE_INFINITY,
  );
  let nextX = Number.isFinite(baseRight) ? baseRight + AUTO_STAGGER_GAP_PX : 0;
  const draftWidth = VIEWPORT_WIDTHS.desktop;
  const draftHeight = DEFAULT_ARTBOARD_HEIGHT;

  const buildDrafts: LiveBuildDraftTarget[] = remainingCreates.map((event) => {
    const x = nextX;
    nextX += draftWidth + AUTO_STAGGER_GAP_PX;
    return {
      eventId: event.id,
      boardId: activeBoardId,
      agentName: resolveDisplayAgentName(event.agentName, agentActivity?.agentName),
      startedAt: event.startedAt,
      x,
      y: 0,
      width: draftWidth,
      height: draftHeight,
      labels: BUILD_LABELS,
    };
  });

  return { editTargets, buildDrafts };
}

/**
 * Immediately clears a matching edit cursor or oldest build draft when a
 * `store:event` (`artboard:changed`) arrives on the active board.
 */
export function clearLiveCursorForArtboardEvent(
  targets: LiveCursorTargets,
  event: StoreChangeEvent,
  activeBoardId: string | null,
): LiveCursorTargets {
  if (event.type !== 'artboard:changed' || !activeBoardId || event.boardId !== activeBoardId) {
    return targets;
  }

  if (targets.editTargets.some((t) => t.artboardId === event.entityId)) {
    return {
      editTargets: targets.editTargets.filter((t) => t.artboardId !== event.entityId),
      buildDrafts: targets.buildDrafts,
    };
  }

  if (targets.buildDrafts.length > 0) {
    let oldestIdx = 0;
    for (let i = 1; i < targets.buildDrafts.length; i += 1) {
      if (targets.buildDrafts[i]!.startedAt < targets.buildDrafts[oldestIdx]!.startedAt) {
        oldestIdx = i;
      }
    }
    return {
      editTargets: targets.editTargets,
      buildDrafts: targets.buildDrafts.filter((_, idx) => idx !== oldestIdx),
    };
  }

  return targets;
}

/**
 * Resolves cursor motion mode from `Reduce motion` preferences only;
 * disabling `Cloud motion` does not suppress live MCP cursors.
 */
export function resolveLiveCursorMotionMode(options: {
  reduceMotion: boolean;
  prefersReducedMotion?: boolean;
  cloudMotion?: boolean;
}): LiveCursorMotionMode {
  return options.reduceMotion || options.prefersReducedMotion ? 'static' : 'animated';
}
