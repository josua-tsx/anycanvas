import { CheckCheck, CheckCircle2, ClipboardCopy, Trash2, X } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import type { Comment, CommentTag, WorkspaceRole } from '../../shared/types.js';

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
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('open');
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

  const openComments = useMemo(() => comments.filter((c) => c.status === 'open'), [comments]);
  const resolvedComments = useMemo(
    () => comments.filter((c) => c.status === 'resolved'),
    [comments],
  );

  const visibleComments = useMemo(() => {
    const base =
      filter === 'open'
        ? openComments
        : filter === 'resolved'
          ? resolvedComments
          : [...openComments, ...resolvedComments];
    if (tagFilter === 'all') {
      return base;
    }
    return base.filter((c) => c.tag === tagFilter);
  }, [filter, tagFilter, openComments, resolvedComments]);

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
      className="w-[300px] shrink-0 flex flex-col h-full px-3.5 pt-2 pb-4 relative z-20"
      style={{ color: 'var(--oc-text)' }}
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
        <div className="flex items-center gap-3">
          {(
            [
              { id: 'open', label: `Open (${openComments.length})` },
              { id: 'resolved', label: `Resolved (${resolvedComments.length})` },
              { id: 'all', label: 'All' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className="pb-1 cursor-pointer transition-colors"
              style={{
                color: filter === tab.id ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                fontWeight: filter === tab.id ? 500 : 400,
                borderBottom:
                  filter === tab.id ? '1.5px solid var(--oc-text)' : '1.5px solid transparent',
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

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
        className="flex-1 overflow-y-auto pt-2.5 space-y-1.5"
        style={{
          maskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
        }}
      >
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

        {visibleComments.length === 0 && !pendingPick && (
          <p className="text-xs text-center py-8" style={{ color: 'var(--oc-text-subtle)' }}>
            Press <kbd className="font-mono">C</kbd> or pick Comment, then click or drag a region on
            any screen to leave feedback.
          </p>
        )}

        {visibleComments.map((comment) => {
          const isOpen = comment.status === 'open';
          const pinNum = openIndexMap.get(comment.id);
          const isActive = activeCommentId === comment.id;
          const artTitle = artboardTitles[comment.artboardId] ?? 'Artboard';
          const isRegion = comment.wPct !== null && comment.hPct !== null;

          return (
            <div
              key={comment.id}
              data-testid={`comment-item-${comment.id}`}
              onClick={() => onSelectComment?.(comment)}
              className={`rounded-lg p-2.5 text-xs space-y-1.5 transition-colors ${
                onSelectComment ? 'cursor-pointer hover:bg-white/[0.04]' : ''
              } ${!isOpen ? 'opacity-60' : ''}`}
              style={{
                background: isActive ? 'var(--oc-accent-soft)' : 'transparent',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {pinNum !== undefined ? (
                    <span
                      className="w-[18px] h-[18px] rounded-full text-[10px] font-bold text-white flex items-center justify-center shrink-0"
                      style={{ background: 'var(--oc-accent)' }}
                    >
                      {pinNum}
                    </span>
                  ) : (
                    <span
                      className="w-[18px] h-[18px] rounded-full flex items-center justify-center shrink-0"
                      style={{ background: 'var(--oc-success-bg)', color: 'var(--oc-success)' }}
                    >
                      <CheckCircle2 className="w-3 h-3" />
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
                  {isOpen && (actorRole !== 'viewer' || comment.authorUserId === actorUserId) && (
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
                  {(actorRole !== 'viewer' || comment.authorUserId === actorUserId) && (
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

              <p
                className={`leading-relaxed ${isOpen ? '' : 'line-through'}`}
                style={{ color: isOpen ? 'var(--oc-text)' : 'var(--oc-text-muted)' }}
              >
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
      </div>
    </aside>
  );
}
