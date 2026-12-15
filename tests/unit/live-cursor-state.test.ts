import { describe, expect, it } from 'vitest';
import {
  clearLiveCursorForArtboardEvent,
  deriveLiveCursorTargets,
  LIVE_CURSOR_FLOURISH_MS,
  resolveLiveCursorMotionMode,
} from '../../src/client/lib/live-cursor-state.js';
import {
  type AgentActivityEvent,
  type AgentActivitySnapshot,
  type Artboard,
  AUTO_STAGGER_GAP_PX,
  DEFAULT_ARTBOARD_HEIGHT,
  type StoreChangeEvent,
  VIEWPORT_WIDTHS,
} from '../../src/shared/types.js';

function makeEvent(overrides: Partial<AgentActivityEvent> = {}): AgentActivityEvent {
  return {
    id: 'evt-1',
    sessionId: 'sess-1',
    toolName: 'update_artboard',
    agentName: 'Antigravity',
    boardId: 'board-1',
    artboardId: 'art-1',
    summary: 'Running update_artboard',
    status: 'running',
    startedAt: '2026-12-13T10:00:00.000Z',
    finishedAt: null,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<AgentActivitySnapshot> = {}): AgentActivitySnapshot {
  return {
    status: 'creating',
    activeCount: 1,
    sessionCount: 1,
    sessionStartedAt: '2026-12-13T09:59:00.000Z',
    agentName: 'Antigravity',
    toolName: 'update_artboard',
    boardId: 'board-1',
    artboardId: 'art-1',
    lastActiveAt: '2026-12-13T10:00:00.000Z',
    lastError: null,
    recentEvents: [],
    ...overrides,
  };
}

function makeArtboard(
  overrides: Partial<Artboard> = {},
): Pick<Artboard, 'id' | 'x' | 'y' | 'width' | 'height'> {
  return {
    id: 'art-1',
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
    ...overrides,
  };
}

describe('live-cursor-state (AC-1)', () => {
  it('returns empty targets when agentActivity is null or activeCount is 0 even during burst-grace status=creating', () => {
    expect(deriveLiveCursorTargets(null, 'board-1', [makeArtboard()])).toEqual({
      editTargets: [],
      buildDrafts: [],
    });

    const burstGraceSnapshot = makeSnapshot({
      status: 'creating',
      activeCount: 0,
      recentEvents: [
        makeEvent({ toolName: 'update_artboard', status: 'running', artboardId: 'art-1' }),
        makeEvent({
          id: 'evt-2',
          toolName: 'create_artboards',
          status: 'running',
          artboardId: null,
        }),
      ],
    });
    expect(deriveLiveCursorTargets(burstGraceSnapshot, 'board-1', [makeArtboard()])).toEqual({
      editTargets: [],
      buildDrafts: [],
    });

    expect(
      deriveLiveCursorTargets(makeSnapshot({ activeCount: 1 }), null, [makeArtboard()]),
    ).toEqual({
      editTargets: [],
      buildDrafts: [],
    });
  });

  it('matches running update_artboard events on activeBoardId and ignores non-running or off-board events', () => {
    const snapshot = makeSnapshot({
      activeCount: 3,
      recentEvents: [
        makeEvent({
          id: 'e1',
          toolName: 'update_artboard',
          artboardId: 'art-1',
          status: 'running',
          agentName: 'Codex',
        }),
        makeEvent({ id: 'e2', toolName: 'update_artboard', artboardId: 'art-2', status: 'ok' }),
        makeEvent({
          id: 'e3',
          toolName: 'update_artboard',
          artboardId: 'art-other-board',
          status: 'running',
        }),
        makeEvent({
          id: 'e4',
          toolName: 'update_artboard',
          artboardId: 'art-2',
          status: 'running',
          agentName: 'Claude',
        }),
      ],
    });

    const result = deriveLiveCursorTargets(snapshot, 'board-1', [
      makeArtboard({ id: 'art-1' }),
      makeArtboard({ id: 'art-2', x: 1344 }),
    ]);

    expect(result.editTargets).toEqual([
      {
        eventId: 'e1',
        artboardId: 'art-1',
        agentName: 'Codex',
        startedAt: '2026-12-13T10:00:00.000Z',
        phase: 'active',
        kind: 'update',
        labels: ['Layout', 'Copy', 'Style'],
      },
      {
        eventId: 'e4',
        artboardId: 'art-2',
        agentName: 'Claude',
        startedAt: '2026-12-13T10:00:00.000Z',
        phase: 'active',
        kind: 'update',
        labels: ['Layout', 'Copy', 'Style'],
      },
    ]);
    expect(result.buildDrafts).toEqual([]);
  });

  it('merges unexpired flourish arrivals and drops them after LIVE_CURSOR_FLOURISH_MS', () => {
    const flourishes = new Map([
      [
        'art-1',
        {
          artboardId: 'art-1',
          agentName: 'Go-http-client/2.0',
          kind: 'create' as const,
          expiresAt: 10_000 + LIVE_CURSOR_FLOURISH_MS,
        },
      ],
    ]);

    const activeRes = deriveLiveCursorTargets(
      makeSnapshot({ activeCount: 0, agentName: null }),
      'board-1',
      [makeArtboard({ id: 'art-1' })],
      { flourishes, nowMs: 10_500 },
    );
    expect(activeRes.editTargets).toHaveLength(1);
    expect(activeRes.editTargets[0]?.phase).toBe('flourish');
    expect(activeRes.editTargets[0]?.agentName).toBe('MCP Agent');
    expect(activeRes.editTargets[0]?.labels).toEqual(['Layout', 'Copy', 'Style']);

    const expiredRes = deriveLiveCursorTargets(
      makeSnapshot({ activeCount: 0 }),
      'board-1',
      [makeArtboard({ id: 'art-1' })],
      { flourishes, nowMs: 10_000 + LIVE_CURSOR_FLOURISH_MS },
    );
    expect(expiredRes.editTargets).toHaveLength(0);
  });

  it('deduplicates concurrent update_artboard events targeting the same artboardId', () => {
    const snapshot = makeSnapshot({
      activeCount: 2,
      recentEvents: [
        makeEvent({
          id: 'e-newer',
          toolName: 'update_artboard',
          artboardId: 'art-1',
          status: 'running',
          agentName: 'Agent B',
        }),
        makeEvent({
          id: 'e-older',
          toolName: 'update_artboard',
          artboardId: 'art-1',
          status: 'running',
          agentName: 'Agent A',
        }),
      ],
    });

    const result = deriveLiveCursorTargets(snapshot, 'board-1', [makeArtboard({ id: 'art-1' })]);
    expect(result.editTargets).toHaveLength(1);
    expect(result.editTargets[0]?.eventId).toBe('e-newer');
    expect(result.editTargets[0]?.agentName).toBe('Agent B');
  });

  it('computes auto-staggered buildDrafts for running create_artboards events on activeBoardId', () => {
    const snapshot = makeSnapshot({
      activeCount: 2,
      recentEvents: [
        makeEvent({
          id: 'c2',
          toolName: 'create_artboards',
          boardId: 'board-1',
          artboardId: null,
          agentName: 'Builder 2',
          startedAt: '2026-12-13T10:00:02.000Z',
        }),
        makeEvent({
          id: 'c1',
          toolName: 'create_artboards',
          boardId: 'board-1',
          artboardId: null,
          agentName: 'Builder 1',
          startedAt: '2026-12-13T10:00:01.000Z',
        }),
        makeEvent({
          id: 'c-other',
          toolName: 'create_artboards',
          boardId: 'board-2',
          artboardId: null,
          status: 'running',
        }),
      ],
    });

    // Empty board starts at x = 0
    const emptyBoard = deriveLiveCursorTargets(
      makeSnapshot({
        activeCount: 1,
        recentEvents: [
          makeEvent({
            id: 'c1',
            toolName: 'create_artboards',
            boardId: 'board-1',
            artboardId: null,
          }),
        ],
      }),
      'board-1',
      [],
    );
    expect(emptyBoard.buildDrafts).toEqual([
      {
        eventId: 'c1',
        boardId: 'board-1',
        agentName: 'Antigravity',
        startedAt: '2026-12-13T10:00:00.000Z',
        x: 0,
        y: 0,
        width: VIEWPORT_WIDTHS.desktop,
        height: DEFAULT_ARTBOARD_HEIGHT,
        labels: ['Layout', 'Art', 'Copy'],
      },
    ]);

    // Existing artboard at x=100, width=400 -> first draft at 500 + AUTO_STAGGER_GAP_PX, second staggered further
    const existing = [makeArtboard({ id: 'art-1', x: 100, width: 400 })];
    const multi = deriveLiveCursorTargets(snapshot, 'board-1', existing);
    const firstX = 500 + AUTO_STAGGER_GAP_PX;
    const secondX = firstX + VIEWPORT_WIDTHS.desktop + AUTO_STAGGER_GAP_PX;
    expect(multi.buildDrafts).toHaveLength(2);
    expect(multi.buildDrafts[0]?.x).toBe(firstX);
    expect(multi.buildDrafts[1]?.x).toBe(secondX);
    expect(multi.buildDrafts[0]?.labels).toEqual(['Layout', 'Art', 'Copy']);
  });

  it('clears edit cursors and oldest build drafts immediately when matching store:event artboard:changed arrives', () => {
    const initial = deriveLiveCursorTargets(
      makeSnapshot({
        activeCount: 2,
        recentEvents: [
          makeEvent({
            id: 'e1',
            toolName: 'update_artboard',
            artboardId: 'art-1',
            status: 'running',
          }),
          makeEvent({
            id: 'c1',
            toolName: 'create_artboards',
            boardId: 'board-1',
            artboardId: null,
            startedAt: '2026-12-13T10:00:01.000Z',
          }),
          makeEvent({
            id: 'c2',
            toolName: 'create_artboards',
            boardId: 'board-1',
            artboardId: null,
            startedAt: '2026-12-13T10:00:02.000Z',
          }),
        ],
      }),
      'board-1',
      [makeArtboard({ id: 'art-1' })],
    );

    // Other board event does nothing
    const offBoardEvent: StoreChangeEvent = {
      type: 'artboard:changed',
      boardId: 'board-2',
      entityId: 'art-1',
      timestamp: '2026-12-13T10:00:03.000Z',
    };
    expect(clearLiveCursorForArtboardEvent(initial, offBoardEvent, 'board-1')).toBe(initial);

    // Matching edit artboard clears edit target
    const afterEditCleared = clearLiveCursorForArtboardEvent(
      initial,
      {
        type: 'artboard:changed',
        boardId: 'board-1',
        entityId: 'art-1',
        timestamp: '2026-12-13T10:00:03.000Z',
      },
      'board-1',
    );
    expect(afterEditCleared.editTargets).toEqual([]);
    expect(afterEditCleared.buildDrafts).toHaveLength(2);

    // New artboard created event clears oldest build draft
    const afterBuildCleared = clearLiveCursorForArtboardEvent(
      afterEditCleared,
      {
        type: 'artboard:changed',
        boardId: 'board-1',
        entityId: 'art-new',
        timestamp: '2026-12-13T10:00:04.000Z',
      },
      'board-1',
    );
    expect(afterBuildCleared.buildDrafts).toHaveLength(1);
    expect(afterBuildCleared.buildDrafts[0]?.eventId).toBe('c2');
  });

  it('resolves motion mode strictly from reduceMotion / prefersReducedMotion and ignores cloudMotion=false', () => {
    expect(
      resolveLiveCursorMotionMode({
        reduceMotion: true,
        prefersReducedMotion: false,
        cloudMotion: true,
      }),
    ).toBe('static');
    expect(
      resolveLiveCursorMotionMode({
        reduceMotion: false,
        prefersReducedMotion: true,
        cloudMotion: true,
      }),
    ).toBe('static');
    expect(
      resolveLiveCursorMotionMode({
        reduceMotion: false,
        prefersReducedMotion: false,
        cloudMotion: false,
      }),
    ).toBe('animated');
    expect(resolveLiveCursorMotionMode({ reduceMotion: false, cloudMotion: true })).toBe(
      'animated',
    );
  });
});
