import { MessageSquare, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type { Comment } from '../../shared/types.js';
import type { PendingCommentPick } from './CommentsPanel.js';

export interface SharedCommentsDrawerProps {
  open: boolean;
  comments: Comment[];
  artboardTitles: Record<string, string>;
  authorName: string;
  onChangeAuthorName: (name: string) => void;
  pendingPick: PendingCommentPick | null;
  onSubmitPending: (body: string, name: string) => Promise<void>;
  onCancelPending: () => void;
  onSelectComment: (comment: Comment) => void;
  onClose: () => void;
}

export function SharedCommentsDrawer({
  open,
  comments,
  artboardTitles,
  authorName,
  onChangeAuthorName,
  pendingPick,
  onSubmitPending,
  onCancelPending,
  onSelectComment,
  onClose,
}: SharedCommentsDrawerProps) {
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open && !pendingPick) {
    return null;
  }

  const openComments = comments.filter((c) => c.status === 'open');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = authorName.trim();
    const trimmedBody = body.trim();
    if (!trimmedName) {
      setError('Enter your name before posting.');
      return;
    }
    if (!trimmedBody) {
      setError('Enter a comment.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmitPending(trimmedBody, trimmedName);
      setBody('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post comment');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      data-testid="shared-comments-drawer"
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed right-4 top-20 bottom-4 w-80 rounded-2xl p-3.5 z-40 flex flex-col gap-3 oc-glass-panel"
      style={{
        background: 'var(--oc-bg)',
        border: '1px solid var(--oc-border)',
        color: 'var(--oc-text)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4" style={{ color: 'var(--oc-accent)' }} />
          <span className="text-[13px] font-semibold">Comments ({openComments.length})</span>
        </div>
        <button
          type="button"
          aria-label="Close comments"
          onClick={onClose}
          className="oc-icon-orb !w-7 !h-7"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {pendingPick && (
        <form
          data-testid="shared-comment-composer"
          onSubmit={(e) => void handleSubmit(e)}
          className="rounded-xl p-3 space-y-2 border"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-accent)',
          }}
        >
          <div className="text-[11px] font-semibold truncate" style={{ color: 'var(--oc-accent)' }}>
            Pin on {pendingPick.artboardTitle}
          </div>
          <input
            type="text"
            data-testid="shared-comment-author-input"
            value={authorName}
            maxLength={60}
            onChange={(e) => onChangeAuthorName(e.target.value)}
            placeholder="Your name (required)"
            aria-label="Your name"
            className="w-full h-8 rounded-lg px-2.5 text-xs border outline-none"
            style={{
              background: 'var(--oc-bg)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
          <textarea
            data-testid="shared-comment-body-input"
            rows={3}
            value={body}
            maxLength={4000}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Leave feedback..."
            aria-label="Comment body"
            className="w-full rounded-lg p-2 text-xs border outline-none resize-none"
            style={{
              background: 'var(--oc-bg)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
          {error && (
            <p
              data-testid="shared-comment-error"
              className="text-[11px]"
              style={{ color: 'var(--oc-danger)' }}
            >
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              data-testid="shared-comment-submit"
              disabled={submitting}
              className="oc-sky-cta flex-1 h-8 rounded-lg text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Posting...' : 'Post Comment'}
            </button>
            <button
              type="button"
              onClick={onCancelPending}
              className="h-8 px-2.5 rounded-lg border text-xs cursor-pointer"
              style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
        {openComments.length === 0 ? (
          <p className="text-xs text-center py-8" style={{ color: 'var(--oc-text-subtle)' }}>
            No open comments yet. Switch to Comment mode and click any screen to pin feedback.
          </p>
        ) : (
          openComments.map((comment, idx) => (
            <button
              key={comment.id}
              type="button"
              data-testid={`shared-comment-item-${comment.id}`}
              onClick={() => onSelectComment(comment)}
              className="w-full text-left rounded-xl p-2.5 space-y-1 transition-colors cursor-pointer"
              style={{
                background: 'var(--oc-surface)',
                border: '1px solid var(--oc-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="font-semibold" style={{ color: 'var(--oc-accent)' }}>
                  #{idx + 1} · {artboardTitles[comment.artboardId] ?? 'Screen'}
                </span>
                <span className="truncate max-w-[120px]" style={{ color: 'var(--oc-text-muted)' }}>
                  {comment.authorName ?? 'Owner'}
                </span>
              </div>
              <p className="text-[12px] leading-snug break-words">{comment.body}</p>
            </button>
          ))
        )}
      </div>
    </aside>
  );
}
