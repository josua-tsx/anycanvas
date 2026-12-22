import { CheckCircle2, ClipboardCopy, Trash2, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import type { Comment, CommentTag, WorkspaceRole } from '../../shared/types.js';
import type { PresenceState } from '../hooks/useAnimatedPresence.js';
import { CloudEmblem } from './CloudEmblem.js';
import type { PendingCommentPick } from './CommentsPanel.js';

const COMMENT_TAGS: ReadonlyArray<CommentTag> = ['spacing', 'contrast', 'copy', 'layout', 'bug'];

export interface CommentPinPopoverProps {
  comment?: Comment | null;
  pendingPick?: PendingCommentPick | null;
  artboardTitle: string;
  screenX: number;
  screenY: number;
  onSubmitPending?: (input: { body: string; tag: CommentTag | null }) => Promise<void>;
  onCancelPending?: () => void;
  authorName?: string;
  onChangeAuthorName?: (name: string) => void;
  requireAuthorName?: boolean;
  submitError?: string | null;
  onClearSubmitError?: () => void;
  onResolve: (commentId: string) => void | Promise<void>;
  onCopyPrompt: (comment: Comment) => void | Promise<void>;
  onDelete: (commentId: string) => void | Promise<void>;
  onClose: () => void;
  onPopoverMouseEnter?: () => void;
  onPopoverMouseLeave?: () => void;
  presenceState?: PresenceState;
  readOnly?: boolean;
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
    return `${mins}m`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function CommentPinPopover({
  comment,
  pendingPick,
  artboardTitle,
  screenX,
  screenY,
  onSubmitPending,
  onCancelPending,
  authorName,
  onChangeAuthorName,
  requireAuthorName = false,
  submitError = null,
  onClearSubmitError,
  onResolve,
  onCopyPrompt,
  onDelete,
  onClose,
  onPopoverMouseEnter,
  onPopoverMouseLeave,
  presenceState = 'open',
  readOnly = false,
  actorRole = null,
  actorUserId = null,
}: CommentPinPopoverProps) {
  const [body, setBody] = useState('');
  const [selectedTag, setSelectedTag] = useState<CommentTag | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const pendingPickKey = pendingPick
    ? `${pendingPick.artboardId}:${pendingPick.selector}:${pendingPick.xPct}:${pendingPick.yPct}:${pendingPick.wPct ?? ''}:${pendingPick.hPct ?? ''}`
    : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset draft only when pick identity changes
  useEffect(() => {
    if (pendingPickKey) {
      setBody('');
      setSelectedTag(null);
      setLocalError(null);
      onClearSubmitError?.();
    }
  }, [pendingPickKey]);

  if (!pendingPick && !comment) {
    return null;
  }

  const left = Math.min(Math.max(16, screenX + 16), window.innerWidth - 312);
  const top = Math.min(Math.max(52, screenY - 20), window.innerHeight - 250);
  const side = left < screenX ? 'left' : 'right';

  if (pendingPick && onSubmitPending) {
    const hasRegion = typeof pendingPick.wPct === 'number' && typeof pendingPick.hPct === 'number';

    const effectiveError = submitError ?? localError;

    const handleSubmit = async (e?: FormEvent) => {
      e?.preventDefault();
      if (submitting) {
        return;
      }
      if (requireAuthorName && !(authorName ?? '').trim()) {
        setLocalError('Enter your name before posting.');
        return;
      }
      const trimmed = body.trim();
      if (!trimmed) {
        return;
      }
      setLocalError(null);
      onClearSubmitError?.();
      setSubmitting(true);
      try {
        await onSubmitPending({ body: trimmed, tag: selectedTag });
        setBody('');
        setSelectedTag(null);
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'Failed to post comment');
      } finally {
        setSubmitting(false);
      }
    };

    return (
      <form
        data-testid="inline-comment-popover"
        data-state={presenceState}
        data-side={side}
        onSubmit={handleSubmit}
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          left: `${left}px`,
          top: `${top}px`,
          background: 'var(--oc-surface)',
          border: '1px solid var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
        className="oc-comment-expand fixed z-40 w-[308px] rounded-[22px] p-3.5 flex flex-col gap-2.5 select-text"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0"
              style={{
                background: 'linear-gradient(135deg, var(--oc-sky-bright), var(--oc-brand))',
              }}
            >
              <CloudEmblem size={12} />
            </span>
            <span className="text-[11px] font-medium truncate">
              {hasRegion ? 'Region' : 'Comment'}
            </span>
            {pendingPick.selector && (
              <span
                className="font-mono text-[10px] truncate"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                {pendingPick.selector}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="Cancel inline comment"
            onClick={() => onCancelPending?.()}
            className="oc-tactile w-7 h-7 rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Single-row intent tags */}
        <div className="flex items-center gap-1 flex-nowrap overflow-x-auto">
          {COMMENT_TAGS.map((tag) => {
            const active = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                data-testid={`comment-tag-${tag}`}
                onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                className="px-1.5 py-0.5 rounded text-[9.5px] border whitespace-nowrap cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--oc-accent-soft)' : 'transparent',
                  borderColor: active ? 'var(--oc-accent)' : 'var(--oc-border)',
                  color: active ? 'var(--oc-accent)' : 'var(--oc-text-muted)',
                  fontWeight: active ? 600 : 400,
                }}
              >
                {tag}
              </button>
            );
          })}
        </div>

        {onChangeAuthorName && (
          <input
            type="text"
            data-testid="inline-comment-author-input"
            value={authorName ?? ''}
            maxLength={60}
            onChange={(e) => {
              onChangeAuthorName(e.target.value);
              if (localError) setLocalError(null);
              if (submitError) onClearSubmitError?.();
            }}
            placeholder={requireAuthorName ? 'Your name (required)' : 'Your name'}
            aria-label="Your name"
            className="w-full h-8 rounded-xl px-3 text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
        )}

        <textarea
          data-testid="inline-comment-input"
          autoFocus={!onChangeAuthorName || Boolean((authorName ?? '').trim())}
          rows={3}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            if (localError) setLocalError(null);
            if (submitError) onClearSubmitError?.();
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSubmit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onCancelPending?.();
            }
          }}
          placeholder="Leave feedback for your agent..."
          className="w-full rounded-xl px-3 py-2 text-[12px] border resize-none outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        />

        {effectiveError && (
          <p
            data-testid="inline-comment-error"
            role="alert"
            className="rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
            style={{
              background: 'var(--oc-danger-bg)',
              color: 'var(--oc-danger)',
              border: '1px solid var(--oc-danger)',
            }}
          >
            {effectiveError}
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
            {hasRegion
              ? `${Math.round(pendingPick.wPct!)}% × ${Math.round(pendingPick.hPct!)}% (⌘↵)`
              : '⌘↵ to post'}
          </span>
          <button
            type="submit"
            data-testid="inline-comment-submit"
            disabled={!body.trim() || submitting}
            className="oc-sky-cta h-7 px-3 rounded-full text-[11.5px] font-semibold disabled:opacity-40 cursor-pointer"
          >
            {submitting ? 'Saving...' : 'Post'}
          </button>
        </div>
      </form>
    );
  }

  if (!comment) {
    return null;
  }

  return (
    <div
      data-testid="comment-pin-popover"
      data-state={presenceState}
      data-side={side}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseEnter={() => {
        if (presenceState !== 'closing') {
          onPopoverMouseEnter?.();
        }
      }}
      onMouseLeave={onPopoverMouseLeave}
      style={{
        left: `${left}px`,
        top: `${top}px`,
        background: 'var(--oc-surface)',
        border: '1px solid var(--oc-border-strong)',
        color: 'var(--oc-text)',
      }}
      className="oc-comment-expand fixed z-40 w-[308px] rounded-[22px] p-3.5 space-y-2.5 select-text"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2">
          <span
            className="w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0"
            style={{
              background: 'linear-gradient(135deg, var(--oc-sky-bright), var(--oc-brand))',
            }}
          >
            <CloudEmblem size={11} />
          </span>
          <div className="min-w-0 flex items-baseline gap-1.5">
            <span className="text-[12px] font-semibold truncate">{artboardTitle}</span>
            <span className="text-[10.5px] shrink-0" style={{ color: 'var(--oc-text-subtle)' }}>
              {formatRelativeTime(comment.createdAt)}
            </span>
          </div>
          {comment.authorType === 'member' && comment.authorName && (
            <span
              data-testid="pin-member-badge"
              className="px-1.5 py-0.5 rounded-md text-[9.5px] font-medium truncate max-w-[100px]"
              style={{
                background: 'var(--oc-surface-2)',
                color: 'var(--oc-text-muted)',
              }}
            >
              {comment.authorName}
            </span>
          )}
          {comment.authorType === 'stakeholder' && comment.authorName && (
            <span
              data-testid="pin-stakeholder-badge"
              className="px-1.5 py-0.5 rounded-md text-[9.5px] font-medium truncate max-w-[100px]"
              style={{
                background: 'var(--oc-surface-2)',
                color: 'var(--oc-text-muted)',
              }}
            >
              {comment.authorName}
            </span>
          )}
          {comment.tag && (
            <span
              className="px-1.5 py-0.5 rounded-md text-[9.5px] font-semibold shrink-0"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              {comment.tag}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {!readOnly &&
            comment.status === 'open' &&
            (actorRole !== 'viewer' || comment.authorUserId === actorUserId) && (
              <button
                type="button"
                title="Resolve comment"
                aria-label="Resolve pinned comment"
                onClick={() => void onResolve(comment.id)}
                className="oc-tactile w-6 h-6 rounded-full inline-flex items-center justify-center hover:bg-[var(--oc-active)] cursor-pointer transition-colors"
                style={{ color: 'var(--oc-success)' }}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
              </button>
            )}
          {!readOnly && (
            <button
              type="button"
              title="Copy prompt for this comment"
              aria-label="Copy prompt for pinned comment"
              onClick={() => void onCopyPrompt(comment)}
              className="oc-tactile w-6 h-6 rounded-full inline-flex items-center justify-center hover:bg-[var(--oc-active)] cursor-pointer transition-colors"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <ClipboardCopy className="w-3.5 h-3.5" />
            </button>
          )}
          {!readOnly && (actorRole !== 'viewer' || comment.authorUserId === actorUserId) && (
            <button
              type="button"
              title="Delete comment"
              aria-label="Delete pinned comment"
              onClick={() => void onDelete(comment.id)}
              className="oc-tactile w-6 h-6 rounded-full inline-flex items-center justify-center hover:bg-[var(--oc-active)] cursor-pointer transition-colors"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <span
            aria-hidden="true"
            className="w-px h-3.5 mx-0.5 shrink-0"
            style={{ background: 'var(--oc-border)' }}
          />
          <button
            type="button"
            aria-label="Close comment popover"
            onClick={onClose}
            className="oc-tactile w-6 h-6 rounded-full inline-flex items-center justify-center hover:bg-[var(--oc-active)] cursor-pointer transition-colors"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <p className="text-[13px] leading-[1.5] break-words" style={{ color: 'var(--oc-text)' }}>
        {comment.body}
      </p>

      <div
        className="text-[10.5px] oc-font-mono rounded-xl px-2.5 py-1.5 truncate border"
        style={{
          background: 'var(--oc-surface-2)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-text-muted)',
        }}
      >
        {comment.wPct !== null && comment.hPct !== null
          ? `region ${Math.round(comment.wPct)}%×${Math.round(comment.hPct)}% (${comment.selector})`
          : comment.selector}
      </div>
    </div>
  );
}
