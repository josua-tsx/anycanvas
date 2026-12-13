import { CheckCheck, CheckCircle2, ClipboardCopy, RotateCcw, Trash2, X } from 'lucide-react';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import type { Comment, CommentTag, WorkspaceRole } from '../../shared/types.js';
import { canMutateComment, partitionComments } from '../lib/comment-permissions.js';

export interface PendingCommentPick {
  artboardId: string;
  artboardTitle: string;
  selector: string;
  elementSnippet: string;
  xPct: number;
  yPct: number;
  wPct?: number | null;
  hPct?: number | null;
}

export interface CommentsPanelProps {
  pendingPick: PendingCommentPick | null;
  comments: Comment[];
  artboardTitles: Record<string, string>;
  activeCommentId?: string | null;
  onSelectComment?: (comment: Comment) => void;
  onSubmitComment: (body: string) => Promise<void>;
  onCancelPending: () => void;
  onResolveComment: (commentId: string) => Promise<void>;
  onReopenComment?: (commentId: string) => Promise<void>;
  onResolveAll?: () => Promise<void>;
  onCopyCommentPrompt?: (comment: Comment) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  onClose: () => void;
  actorRole?: WorkspaceRole | null;
  actorUserId?: string | null;
}

function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) {
    return 'just now';
  }
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) {
    return `${mins}m ago`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function CommentsPanel({
  pendingPick,
  comments,
  artboardTitles,
  activeCommentId,
  onSelectComment,
  onSubmitComment,
  onCancelPending,
  onResolveComment,
  onReopenComment,
  onResolveAll,
  onCopyCommentPrompt,
  onDeleteComment,
  onClose,
  actorRole = null,
  actorUserId = null,
}: CommentsPanelProps) {
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resolvingAll, setResolvingAll] = useState(false);
  const [reopeningIds, setReopeningIds] = useState<Record<string, boolean>>({});
  const reopeningRef = useRef<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<CommentTag | 'all'>('all');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed) {
      setError('Comment cannot be empty.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmitComment(trimmed);
      setBody('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save comment');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReopen = async (commentId: string) => {
    if (!onReopenComment || reopeningRef.current.has(commentId)) {
      return;
    }
    reopeningRef.current.add(commentId);
    setReopeningIds((prev) => ({ ...prev, [commentId]: true }));
    setError(null);
    try {
      await onReopenComment(commentId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reopen comment');
    } finally {
      reopeningRef.current.delete(commentId);
      setReopeningIds((prev) => {
        const next = { ...prev };
        delete next[commentId];
        return next;
      });
    }
  };

  const { open: openComments, resolved: resolvedComments } = useMemo(
    () => partitionComments(comments, tagFilter),
    [comments, tagFilter],
  );

  const openIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    openComments.forEach((c, idx) => {
      map.set(c.id, idx + 1);
    });
    return map;
  }, [openComments]);

  return (
    <aside
      data-testid="comments-panel"
      className="sm:w-[300px] shrink-0 flex flex-col fixed inset-x-0 bottom-0 w-full h-auto max-h-[75dvh] rounded-t-[24px] border-t z-40 shadow-[var(--oc-depth)] sm:relative sm:inset-auto sm:h-full sm:my-0 sm:mr-0 sm:max-h-none sm:rounded-none sm:border-t-0 sm:z-20 sm:shadow-none px-4 pt-3 pb-4 overflow-hidden"
      style={{
        background: 'var(--oc-surface)',
        borderColor: 'var(--oc-border)',
        color: 'var(--oc-text)',
      }}
    >
      <div className="h-9 flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-[13px] font-semibold truncate">Comments</h2>
        <div className="flex items-center gap-1 shrink-0">
          {openComments.length > 0 && onResolveAll && actorRole !== 'viewer' && (
            <button
              type="button"
              disabled={resolvingAll}
              aria-label="Resolve all"
              onClick={async () => {
                setResolvingAll(true);
                try {
                  await onResolveAll();
                } finally {
                  setResolvingAll(false);
                }
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] hover:bg-white/10 disabled:opacity-40 cursor-pointer"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <CheckCheck className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />
              Resolve all
            </button>
          )}
          <button
            type="button"
            aria-label="Close Comments panel"
            onClick={onClose}
            className="w-6 h-6 rounded flex items-center justify-center hover:bg-white/5 cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        className="pt-1 pb-2.5 flex items-center justify-between gap-2 text-[11.5px] shrink-0"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <span className="font-medium" style={{ color: 'var(--oc-text-muted)' }}>
          Open ({openComments.length})
        </span>

        <select
          aria-label="Filter comments by tag"
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value as CommentTag | 'all')}
          className="bg-transparent text-[10.5px] font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] cursor-pointer"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <option value="all">All tags</option>
          <option value="spacing">spacing</option>
          <option value="contrast">contrast</option>
          <option value="copy">copy</option>
          <option value="layout">layout</option>
          <option value="bug">bug</option>
        </select>
      </div>

      <div
        className="flex-1 overflow-y-auto pt-2.5 space-y-2"
        style={{
          maskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
        }}
      >
        {error && !pendingPick && (
          <p
            data-testid="comment-error"
            role="alert"
            className="rounded-lg border px-2.5 py-2 text-[11px]"
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'var(--oc-danger)',
              color: 'var(--oc-danger)',
            }}
          >
            {error}
          </p>
        )}

        {pendingPick && (
          <form
            data-testid="comment-composer"
            onSubmit={(e) => void handleSubmit(e)}
            className="rounded-lg p-3 space-y-2 border mb-2"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-accent)',
            }}
          >
            <div className="text-[11px] font-medium truncate" style={{ color: 'var(--oc-accent)' }}>
              Pin on {pendingPick.artboardTitle}
            </div>
            <textarea
              rows={2}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="What should change here?"
              aria-label="Comment body"
              className="w-full rounded-md p-2 text-xs border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-bg)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
            {error && (
              <p
                data-testid="comment-error"
                role="alert"
                className="text-[11px]"
                style={{ color: 'var(--oc-danger)' }}
              >
                {error}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 rounded-md py-1.5 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                style={{ background: 'var(--oc-brand)' }}
              >
                {submitting ? 'Saving...' : 'Submit Comment'}
              </button>
              <button
                type="button"
                onClick={onCancelPending}
                className="rounded-md border px-2.5 py-1.5 text-xs cursor-pointer hover:bg-white/5"
                style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {openComments.length === 0 && !pendingPick && (
          <div
            data-testid="comments-empty-state"
            className="rounded-xl border p-4 text-center space-y-1"
            style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
          >
            <div className="text-xs font-semibold">
              {resolvedComments.length > 0 ? 'All comments resolved' : 'No comments yet'}
            </div>
            <p className="text-[11.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              {resolvedComments.length > 0
                ? 'Resolved comments stay here for reference.'
                : 'Choose Comment or press C, then click or drag on a screen to leave feedback.'}
            </p>
          </div>
        )}

        {openComments.map((comment) => {
          const pinNum = openIndexMap.get(comment.id);
          const isActive = activeCommentId === comment.id;
          const artTitle = artboardTitles[comment.artboardId] ?? 'Artboard';
          const isRegion = comment.wPct !== null && comment.hPct !== null;
          const canMutate = canMutateComment(comment, actorRole, actorUserId);

          return (
            <div
              key={comment.id}
              data-testid={`comment-item-${comment.id}`}
              onClick={() => onSelectComment?.(comment)}
              className={`rounded-lg p-2.5 text-xs space-y-1.5 transition-colors ${
                onSelectComment ? 'cursor-pointer hover:bg-white/[0.04]' : ''
              }`}
              style={{
                background: isActive ? 'var(--oc-accent-soft)' : 'transparent',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {pinNum !== undefined && (
                    <span
                      className="w-[18px] h-[18px] rounded-full text-[10px] font-bold text-white flex items-center justify-center shrink-0"
                      style={{ background: 'var(--oc-accent)' }}
                    >
                      {pinNum}
                    </span>
                  )}
                  {comment.authorType === 'member' && comment.authorName && (
                    <span
                      data-testid="comment-member-badge"
                      className="px-1.5 py-0.5 rounded text-[9.5px] font-medium truncate max-w-[120px]"
                      style={{
                        background: 'var(--oc-surface-2)',
                        color: 'var(--oc-text-muted)',
                        border: '1px solid var(--oc-border)',
                      }}
                    >
                      {comment.authorName} · Member
                    </span>
                  )}
                  {comment.authorType === 'stakeholder' && comment.authorName && (
                    <span
                      data-testid="comment-stakeholder-badge"
                      className="px-1.5 py-0.5 rounded text-[9.5px] font-medium truncate max-w-[120px]"
                      style={{
                        background: 'var(--oc-surface-2)',
                        color: 'var(--oc-text-muted)',
                        border: '1px solid var(--oc-border)',
                      }}
                    >
                      {comment.authorName} · Stakeholder
                    </span>
                  )}
                  {comment.tag && (
                    <span className="text-[10px] font-medium" style={{ color: 'var(--oc-accent)' }}>
                      {comment.tag}
                    </span>
                  )}
                  {isRegion && (
                    <span
                      className="font-mono text-[9.5px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      Region
                    </span>
                  )}
                </div>

                <div
                  className="flex items-center gap-0.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {canMutate && (
                    <button
                      type="button"
                      title="Resolve comment"
                      aria-label="Resolve comment"
                      onClick={() => void onResolveComment(comment.id)}
                      className="p-1 rounded hover:bg-white/10 cursor-pointer"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onCopyCommentPrompt && (
                    <button
                      type="button"
                      title="Copy prompt"
                      aria-label="Copy comment prompt"
                      onClick={() => void onCopyCommentPrompt(comment)}
                      className="p-1 rounded hover:bg-white/10 cursor-pointer"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <ClipboardCopy className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canMutate && (
                    <button
                      type="button"
                      title="Delete comment"
                      aria-label="Delete comment"
                      onClick={() => void onDeleteComment(comment.id)}
                      className="p-1 rounded hover:bg-white/10 cursor-pointer"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <p className="leading-relaxed" style={{ color: 'var(--oc-text)' }}>
                {comment.body}
              </p>

              <div
                className="flex items-center justify-between text-[10px] font-mono"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                <span className="truncate">
                  {artTitle}
                  {comment.selector ? ` · ${comment.selector}` : ''}
                </span>
                <span className="shrink-0 ml-2">{formatRelativeTime(comment.createdAt)}</span>
              </div>
            </div>
          );
        })}

        {resolvedComments.length > 0 && (
          <details
            data-testid="comments-resolved-disclosure"
            open={openComments.length === 0}
            className="pt-2"
            style={{ borderTop: '1px solid var(--oc-border)' }}
          >
            <summary
              className="text-[11.5px] font-semibold cursor-pointer py-1.5 select-none"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Resolved ({resolvedComments.length})
            </summary>
            <div className="space-y-1.5 pt-1.5">
              {resolvedComments.map((comment) => {
                const artTitle = artboardTitles[comment.artboardId] ?? 'Artboard';
                const canMutate = canMutateComment(comment, actorRole, actorUserId);
                const reopening = reopeningIds[comment.id] === true;
                return (
                  <div
                    key={comment.id}
                    data-testid={`comment-item-${comment.id}`}
                    className="rounded-xl border p-2.5 text-xs space-y-1.5"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[10.5px] font-medium truncate"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        {comment.authorName ?? artTitle}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {canMutate && onReopenComment && (
                          <button
                            type="button"
                            data-testid={`reopen-comment-${comment.id}`}
                            disabled={reopening}
                            onClick={() => void handleReopen(comment.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                            style={{ color: 'var(--oc-accent)' }}
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{reopening ? 'Reopening...' : 'Reopen'}</span>
                          </button>
                        )}
                        {canMutate && (
                          <button
                            type="button"
                            title="Delete comment"
                            aria-label="Delete comment"
                            onClick={() => void onDeleteComment(comment.id)}
                            className="p-1 rounded hover:bg-white/10 cursor-pointer"
                            style={{ color: 'var(--oc-text-muted)' }}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
                      {comment.body}
                    </p>
                    <div
                      className="flex items-center justify-between text-[10px] font-mono"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      <span className="truncate">{artTitle}</span>
                      <span className="shrink-0 ml-2">{formatRelativeTime(comment.createdAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </details>
        )}
      </div>
    </aside>
  );
}
