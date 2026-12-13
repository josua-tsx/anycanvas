import type { Comment, CommentTag, WorkspaceRole } from '../../shared/types.js';

export interface PartitionedComments {
  open: Comment[];
  resolved: Comment[];
}

/**
 * Viewers can resolve, reopen, or delete only comments they authored; editors/owners/local can mutate any.
 */
export function canMutateComment(
  comment: Pick<Comment, 'authorUserId'>,
  actorRole: WorkspaceRole | null,
  actorUserId: string | null,
): boolean {
  if (actorRole !== 'viewer') {
    return true;
  }
  return actorUserId !== null && comment.authorUserId === actorUserId;
}

/**
 * Partitions comments into open and resolved lists with optional tag filtering.
 */
export function partitionComments(
  comments: readonly Comment[],
  tagFilter: CommentTag | 'all' = 'all',
): PartitionedComments {
  const open: Comment[] = [];
  const resolved: Comment[] = [];

  for (const comment of comments) {
    if (tagFilter !== 'all' && comment.tag !== tagFilter) {
      continue;
    }
    if (comment.status === 'resolved') {
      resolved.push(comment);
    } else {
      open.push(comment);
    }
  }

  return { open, resolved };
}
