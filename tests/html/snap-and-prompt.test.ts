import { describe, expect, it } from 'vitest';
import { buildFeedbackPrompt, buildSingleCommentPrompt } from '../../src/client/lib/feedback-prompt.js';
import { EMPTY_HISTORY, pushHistory, type HistoryStack } from '../../src/client/lib/history.js';
import { computeSnapPosition } from '../../src/client/lib/snap-guides.js';
import type { Artboard, Board, Comment } from '../../src/shared/types.js';

describe('Canvas snap guides, scoped prompts, and undo stack helpers', () => {
  it('snaps moving artboard edges and 64px gaps against sibling frames', () => {
    const siblings = [
      { id: 'a1', x: 0, y: 0, width: 1280, height: 800 },
    ];

    // Near left-edge alignment (x=5) and 64px below bottom (y=860 near 864)
    const snapped = computeSnapPosition(
      { x: 5, y: 860, width: 1280, height: 800 },
      siblings,
      10,
      64,
    );
    expect(snapped.x).toBe(0);
    expect(snapped.y).toBe(864);
    expect(snapped.guides).toHaveLength(2);
  });

  it('scopes feedback prompt to selected artboards and formats single comment prompt', () => {
    const board: Board = {
      id: 'b1',
      name: 'App Redesign',
      designMd: '# Rules',
      linkedDesignMdPath: null,
      tokensCss: ':root { --brand: #e85d04; }',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art1: Artboard = {
      id: 'a1',
      boardId: 'b1',
      idempotencyKey: null,
      title: 'Home',
      html: '<div>Home</div>',
      tokensCss: ':root { --radius: 12px; }',
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
      viewportPreset: 'desktop',
      source: {},
      currentVersionId: 'v1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const art2: Artboard = {
      ...art1,
      id: 'a2',
      title: 'Settings',
      tokensCss: ':root { --radius: 4px; }',
    };
    const comments: Comment[] = [
      {
        id: 'c1',
        boardId: 'b1',
        artboardId: 'a1',
        selector: '#hero',
        elementSnippet: 'Home',
        xPct: 10,
        yPct: 10,
        body: 'Refine Home contrast',
        status: 'open',
        createdAt: '2026-01-01T00:00:00Z',
        resolvedAt: null,
      },
      {
        id: 'c2',
        boardId: 'b1',
        artboardId: 'a2',
        selector: '#nav',
        elementSnippet: 'Settings',
        xPct: 20,
        yPct: 20,
        body: 'Fix Settings padding',
        status: 'open',
        createdAt: '2026-01-01T00:00:00Z',
        resolvedAt: null,
      },
    ];

    const scoped = buildFeedbackPrompt({
      board,
      openComments: comments,
      artboards: [art1, art2],
      scopedArtboardIds: ['a1'],
    });
    expect(scoped).toContain('Open comments: 1');
    expect(scoped).toContain('Refine Home contrast');
    expect(scoped).not.toContain('Fix Settings padding');
    expect(scoped).not.toContain('Settings (a2)');

    const single = buildSingleCommentPrompt(board, art2, comments[1]!);
    expect(single).toContain('Comment ID: c2');
    expect(single).toContain('Fix Settings padding');
  });

  it('caps history stack cleanly and clears redo future on new push', () => {
    let stack: HistoryStack = {
      ...EMPTY_HISTORY,
      future: [{ type: 'sections', label: 'redo me', before: [], after: [] }],
    };
    stack = pushHistory(stack, { type: 'sections', label: 'cmd1', before: [], after: [] }, 2);
    stack = pushHistory(stack, { type: 'sections', label: 'cmd2', before: [], after: [] }, 2);
    stack = pushHistory(stack, { type: 'sections', label: 'cmd3', before: [], after: [] }, 2);

    expect(stack.future).toEqual([]);
    expect(stack.past.map((c) => c.label)).toEqual(['cmd2', 'cmd3']);
  });
});
