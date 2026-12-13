import {
  type AgentActivitySnapshot,
  type Artboard,
  AUTO_STAGGER_GAP_PX,
  DEFAULT_ARTBOARD_HEIGHT,
  type StoreChangeEvent,
  VIEWPORT_WIDTHS,
} from '../../shared/types.js';

export type LiveCursorMotionMode = 'animated' | 'static';

export interface LiveEditCursorTarget {
  eventId: string;
  artboardId: string;
  agentName: string;
  startedAt: string;
  labels: readonly ['Copy', 'Art'];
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
}

const EDIT_LABELS = ['Copy', 'Art'] as const;
const BUILD_LABELS = ['Layout', 'Art', 'Copy'] as const;

/**
 * Derives live MCP edit and build cursor targets strictly from in-flight
 * `activeCount > 0` events, ignoring the server's 3.5 s burst-grace window.
 */
export function deriveLiveCursorTargets(
  agentActivity: AgentActivitySnapshot | null,
  activeBoardId: string | null,
  artboards: readonly Pick<Artboard, 'id' | 'x' | 'y' | 'width' | 'height'>[],
  options: DeriveLiveCursorOptions = {},
): LiveCursorTargets {
  if (!agentActivity || agentActivity.activeCount <= 0 || !activeBoardId) {
    return { editTargets: [], buildDrafts: [] };
  }

  const clearedArtboardIds = options.clearedArtboardIds;
  const clearedBuildCount = Math.max(0, options.clearedBuildCount ?? 0);
  const artboardIds = new Set(artboards.map((a) => a.id));
  const runningEvents = agentActivity.recentEvents.filter((e) => e.status === 'running');

  const editTargets: LiveEditCursorTarget[] = [];
  const seenEditArtboards = new Set<string>();
  const pendingCreates: typeof runningEvents = [];

  for (const event of runningEvents) {
    const agentName = event.agentName?.trim() || agentActivity.agentName?.trim() || 'MCP Agent';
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
          labels: EDIT_LABELS,
        });
      }
    } else if (event.toolName === 'create_artboard' && event.boardId === activeBoardId) {
      pendingCreates.push(event);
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
      agentName: event.agentName?.trim() || agentActivity.agentName?.trim() || 'MCP Agent',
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
