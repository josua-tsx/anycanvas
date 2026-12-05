import {
  CheckCheck,
  CheckCircle2,
  ClipboardCopy,
  MessageSquare,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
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
  activeCommentId?: string | null;
  onSelectComment?: (comment: Comment) => void;
  onSubmitComment: (body: string) => Promise<void>;
  onCancelPending: () => void;
  onResolveComment: (commentId: string) => Promise<void>;
  onResolveAll?: () => Promise<void>;
  onCopyCommentPrompt?: (comment: Comment) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  onClose: () => void;
}

function formatRelativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) {
    return 'now';
  }
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) {
    return `${mins}m`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  return `${Math.floor(hours / 24)}d`;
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
}: CommentsPanelProps) {
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resolvingAll, setResolvingAll] = useState(false);
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('all');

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

  const openComments = useMemo(
    () => comments.filter((c) => c.status === 'open'),
    [comments],
  );
  const resolvedComments = useMemo(
    () => comments.filter((c) => c.status === 'resolved'),
    [comments],
  );

  const visibleComments = useMemo(() => {
    const list =
      filter === 'open'
        ? openComments
        : filter === 'resolved'
          ? resolvedComments
          : [...openComments, ...resolvedComments];
    return list;
  }, [filter, openComments, resolvedComments]);

  const openIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    openComments.forEach((c, idx) => map.set(c.id, idx + 1));
    return map;
  }, [openComments]);

  return (
    <aside
      data-testid="comments-panel"
      className="w-[340px] shrink-0 flex flex-col h-full"
      style={{ borderLeft: '1px solid var(--oc-hair)', background: 'var(--oc-panel)' }}
    >
      <div
        className="px-4 py-3 flex items-center justify-between gap-2"
        style={{ borderBottom: '1px solid var(--oc-hair)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-mute)' }} />
          <h2 className="text-sm font-semibold truncate">All comments</h2>
          <span
            className="text-[11px] font-mono px-1.5 py-0.5 rounded"
            style={{ background: '#26201b', color: 'var(--oc-dock-mute)' }}
          >
            {openComments.length}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {openComments.length > 0 && onResolveAll && (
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
              style={{ color: 'var(--oc-dock-mute)' }}
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
              Resolve all
            </button>
          )}
          <button
            type="button"
            aria-label="Close Comments panel"
            onClick={onClose}
            className="p-1 rounded hover:text-white cursor-pointer"
            style={{ color: 'var(--oc-mute)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        className="px-3 py-2 flex items-center gap-1 text-[11px]"
        style={{ borderBottom: '1px solid var(--oc-hair)' }}
      >
        {(
          [
            { id: 'all', label: `All (${comments.length})` },
            { id: 'open', label: `Open (${openComments.length})` },
            { id: 'resolved', label: `Resolved (${resolvedComments.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className="px-2.5 py-1 rounded-md cursor-pointer transition-colors"
            style={
              filter === tab.id
                ? { background: '#2a241f', color: 'var(--oc-ink)', fontWeight: 500 }
                : { color: 'var(--oc-mute)' }
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {pendingPick && (
          <form
            data-testid="comment-composer"
            onSubmit={(e) => void handleSubmit(e)}
            className="rounded-xl p-3 space-y-2"
            style={{
              background: '#171411',
              border: '1px solid var(--oc-accent)',
            }}
          >
            <div className="text-[11px] font-medium truncate" style={{ color: 'var(--oc-accent)' }}>
              Pin on {pendingPick.artboardTitle}
            </div>
            <div
              className="text-[10px] font-mono rounded px-2 py-1 truncate"
              style={{ background: '#100e0c', color: 'var(--oc-mute)' }}
            >
              {pendingPick.selector}
            </div>
            {pendingPick.elementSnippet && (
              <div className="text-[11px] truncate" style={{ color: 'var(--oc-dock-mute)' }}>
                “{pendingPick.elementSnippet}”
              </div>
            )}
            <textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="What should change here?"
              aria-label="Comment body"
              autoFocus
              className="w-full rounded-lg p-2 text-xs text-[#ece7df] placeholder-[#8a847c] focus:outline-none"
              style={{ background: '#100e0c', border: '1px solid var(--oc-hair)' }}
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
                className="flex-1 rounded-lg py-1.5 text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                style={{ background: 'var(--oc-brand)' }}
              >
                {submitting ? 'Saving...' : 'Submit Comment'}
              </button>
              <button
                type="button"
                onClick={onCancelPending}
                className="rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer hover:bg-white/5"
                style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {visibleComments.length === 0 && !pendingPick && (
          <p className="text-xs text-center py-8" style={{ color: 'var(--oc-mute)' }}>
            Press <kbd className="font-mono">C</kbd> or pick Comment, then click any element on a screen to leave feedback.
          </p>
        )}

        {visibleComments.map((comment) => {
          const isOpen = comment.status === 'open';
          const pinNum = openIndexMap.get(comment.id);
          const isActive = activeCommentId === comment.id;
          const artTitle = artboardTitles[comment.artboardId] ?? 'Artboard';
          return (
            <div
              key={comment.id}
              data-testid={`comment-item-${comment.id}`}
              onClick={() => onSelectComment?.(comment)}
              className={`rounded-xl p-3 text-xs space-y-2 transition-colors ${
                onSelectComment ? 'cursor-pointer hover:bg-white/[0.04]' : ''
              } ${!isOpen ? 'opacity-65' : ''}`}
              style={{
                background: isActive ? '#26201a' : '#15120f',
                border: isActive
                  ? '1px solid var(--oc-accent)'
                  : '1px solid var(--oc-hair)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {pinNum !== undefined ? (
                    <span
                      className="w-5 h-5 rounded-full text-[10px] font-bold text-white flex items-center justify-center shrink-0"
                      style={{ background: 'var(--oc-accent)' }}
                    >
                      {pinNum}
                    </span>
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-3 h-3" />
                    </span>
                  )}
                  <span className="font-medium truncate text-[#ece7df]">{artTitle}</span>
                  <span className="text-[10px] shrink-0" style={{ color: 'var(--oc-mute)' }}>
                    {formatRelativeTime(comment.createdAt)}
                  </span>
                </div>

                <div
                  className="flex items-center gap-0.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {isOpen && (
                    <button
                      type="button"
                      title="Resolve comment"
                      aria-label="Resolve comment"
                      onClick={() => void onResolveComment(comment.id)}
                      className="p-1 rounded hover:bg-white/10 text-[#8a847c] hover:text-emerald-400 cursor-pointer"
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
                      className="p-1 rounded hover:bg-white/10 text-[#8a847c] hover:text-white cursor-pointer"
                    >
                      <ClipboardCopy className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Delete comment"
                    aria-label="Delete comment"
                    onClick={() => void onDeleteComment(comment.id)}
                    className="p-1 rounded hover:bg-white/10 text-[#8a847c] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <p className={`leading-relaxed ${isOpen ? 'text-[#f3ece3]' : 'text-[#8a847c] line-through'}`}>
                {comment.body}
              </p>

              <div
                className="text-[10px] font-mono truncate px-2 py-1 rounded"
                style={{ background: '#100e0c', color: 'var(--oc-mute)' }}
              >
                {comment.selector}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
