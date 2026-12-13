import { describe, expect, it } from 'vitest';
import { canMutateComment, partitionComments } from '../../src/client/lib/comment-permissions.js';
import type { Comment } from '../../src/shared/types.js';

function makeComment(overrides: Partial<Comment>): Comment {
  return {
    id: 'c-1',
    boardId: 'board-1',
    artboardId: 'art-1',
    selector: '.hero',
    elementSnippet: '<h1>Hero</h1>',
    xPct: 50,
    yPct: 50,
    wPct: null,
    hPct: null,
    body: 'Check contrast',
    status: 'open',
    tag: 'contrast',
    authorType: 'member',
    authorName: 'Sam',
    authorUserId: 'user-sam',
    createdAt: '2026-12-13T10:00:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

describe('comment-permissions', () => {
  it('enforces viewer-own vs editor/owner-all mutation RBAC', () => {
    const own = makeComment({ authorUserId: 'user-sam' });
    const other = makeComment({ id: 'c-2', authorUserId: 'user-alex' });

    expect(canMutateComment(own, 'viewer', 'user-sam')).toBe(true);
    expect(canMutateComment(other, 'viewer', 'user-sam')).toBe(false);
    expect(canMutateComment(other, 'viewer', null)).toBe(false);
    expect(canMutateComment(other, 'editor', 'user-sam')).toBe(true);
    expect(canMutateComment(other, 'owner', 'user-sam')).toBe(true);
    expect(canMutateComment(other, null, null)).toBe(true);
  });

  it('partitions comments into open and resolved lists with tag filtering', () => {
    const list = [
      makeComment({ id: 'c1', status: 'open', tag: 'contrast' }),
      makeComment({ id: 'c2', status: 'resolved', tag: 'spacing' }),
      makeComment({ id: 'c3', status: 'open', tag: 'spacing' }),
    ];

    expect(partitionComments(list, 'all')).toEqual({
      open: [list[0], list[2]],
      resolved: [list[1]],
    });
    expect(partitionComments(list, 'spacing')).toEqual({
      open: [list[2]],
      resolved: [list[1]],
    });
  });
});
