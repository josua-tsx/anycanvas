import { CheckCircle2, MessageSquare, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { Comment } from '../../shared/types.js';

export interface PendingCommentPick {
  artboardId: string;
  artboardTitle: string;
  selector: string;
  elementSnippet: string;
  xPct: number;
  yPct: number;
}

export interface CommentsPanelProps {
  pendingPick: PendingCommentPick | null;
  comments: Comment[];
  artboardTitles: Record<string, string>;
  onSubmitComment: (body: string) => Promise<void>;
  onCancelPending: () => void;
  onResolveComment: (commentId: string) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  onClose: () => void;
}

export function CommentsPanel({
  pendingPick,
  comments,
  artboardTitles,
  onSubmitComment,
  onCancelPending,
  onResolveComment,
  onDeleteComment,
  onClose,
}: CommentsPanelProps) {
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (pendingPick) {
      setBody('');
      setError(null);
    }
  }, [pendingPick]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) {
      setError('Comment cannot be empty.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmitComment(body.trim());
      setBody('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create comment.');
    } finally {
      setSubmitting(false);
    }
  };

  const openComments = comments.filter((c) => c.status === 'open');
  const resolvedComments = comments.filter((c) => c.status === 'resolved');

  return (
    <aside
      data-testid="comments-panel"
      className="w-[340px] shrink-0 flex flex-col h-full"
      style={{ borderLeft: '1px solid var(--oc-hair)', background: 'var(--oc-panel)' }}
    >
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4" style={{ color: 'var(--oc-mute)' }} />
          <h2 className="text-sm font-semibold">
            Comments ({openComments.length} open)
          </h2>
        </div>
        <button
          type="button"
          aria-label="Close Comments panel"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {pendingPick && (
          <form
            data-testid="comment-composer"
            onSubmit={(e) => void handleSubmit(e)}
            className="rounded-md border border-indigo-500/50 bg-indigo-950/30 p-3 space-y-2"
          >
            <div className="text-[11px] text-indigo-200 font-medium truncate">
              Pin on {pendingPick.artboardTitle}
            </div>
            <div className="text-[10px] font-mono text-slate-300 bg-slate-950/70 rounded px-2 py-1 truncate">
              {pendingPick.selector}
            </div>
            {pendingPick.elementSnippet && (
              <div className="text-[11px] text-slate-400 truncate">
                “{pendingPick.elementSnippet}”
              </div>
            )}
            <textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Describe the design change..."
              aria-label="Comment body"
              autoFocus
              className="w-full rounded bg-slate-950 border border-slate-700 p-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
            {error && (
              <p data-testid="comment-error" role="alert" className="text-[11px] text-rose-300">
                {error}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                {submitting ? 'Saving...' : 'Submit Comment'}
              </button>
              <button
                type="button"
                onClick={onCancelPending}
                className="rounded border border-slate-700 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {comments.length === 0 && !pendingPick && (
          <p className="text-xs text-slate-500 text-center py-6">
            Switch to Comment mode and click any element inside an artboard to pin feedback.
          </p>
        )}

        {openComments.map((comment, idx) => (
          <div
            key={comment.id}
            data-testid={`comment-item-${comment.id}`}
            className="rounded-md border border-slate-800 bg-slate-950/60 p-2.5 text-xs space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-indigo-300 truncate">
                #{idx + 1} · {artboardTitles[comment.artboardId] ?? 'Artboard'}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Resolve comment"
                  onClick={() => void onResolveComment(comment.id)}
                  className="p-1 text-slate-400 hover:text-emerald-400 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Delete comment"
                  onClick={() => void onDeleteComment(comment.id)}
                  className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="text-[10px] font-mono text-slate-400 truncate">{comment.selector}</div>
            <p className="text-slate-100">{comment.body}</p>
          </div>
        ))}

        {resolvedComments.length > 0 && (
          <div className="pt-2 border-t border-slate-800 space-y-2">
            <div className="text-[11px] font-medium text-slate-400">
              Resolved ({resolvedComments.length})
            </div>
            {resolvedComments.map((comment) => (
              <div
                key={comment.id}
                data-testid={`comment-item-${comment.id}`}
                className="rounded-md border border-slate-800/60 bg-slate-950/30 p-2 text-xs opacity-70 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 truncate">
                    {artboardTitles[comment.artboardId] ?? 'Artboard'}
                  </span>
                  <button
                    type="button"
                    aria-label="Delete comment"
                    onClick={() => void onDeleteComment(comment.id)}
                    className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
                <p className="text-slate-300 line-through">{comment.body}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
