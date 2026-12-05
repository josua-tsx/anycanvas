import { CheckCircle2, ClipboardCopy, Trash2, X } from 'lucide-react';
import type { Comment } from '../../shared/types.js';

export interface CommentPinPopoverProps {
  comment: Comment;
  artboardTitle: string;
  screenX: number;
  screenY: number;
  onResolve: (commentId: string) => void | Promise<void>;
  onCopyPrompt: (comment: Comment) => void | Promise<void>;
  onDelete: (commentId: string) => void | Promise<void>;
  onClose: () => void;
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
  artboardTitle,
  screenX,
  screenY,
  onResolve,
  onCopyPrompt,
  onDelete,
  onClose,
}: CommentPinPopoverProps) {
  const left = Math.min(Math.max(16, screenX + 18), window.innerWidth - 310);
  const top = Math.min(Math.max(56, screenY - 24), window.innerHeight - 230);

  return (
    <div
      data-testid="comment-pin-popover"
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        left: `${left}px`,
        top: `${top}px`,
        background: '#1c1916',
        border: '1px solid var(--oc-dock-line)',
        color: 'var(--oc-ink)',
      }}
      className="fixed z-40 w-[290px] rounded-xl shadow-2xl p-3 space-y-2.5 select-text"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-1.5">
          <span className="text-[11px] font-semibold truncate">{artboardTitle}</span>
          <span className="text-[10px]" style={{ color: 'var(--oc-mute)' }}>
            {formatRelativeTime(comment.createdAt)}
          </span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {comment.status === 'open' && (
            <button
              type="button"
              title="Resolve comment"
              aria-label="Resolve pinned comment"
              onClick={() => void onResolve(comment.id)}
              className="p-1 rounded hover:bg-white/10 text-emerald-400 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Copy prompt for this comment"
            aria-label="Copy prompt for pinned comment"
            onClick={() => void onCopyPrompt(comment)}
            className="p-1 rounded hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <ClipboardCopy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Delete comment"
            aria-label="Delete pinned comment"
            onClick={() => void onDelete(comment.id)}
            className="p-1 rounded hover:bg-white/10 text-[#8a847c] hover:text-rose-400 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Close comment popover"
            onClick={onClose}
            className="p-1 rounded hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--oc-mute)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-[#f3ece3]">{comment.body}</p>

      <div
        className="text-[10px] font-mono rounded px-2 py-1 truncate"
        style={{ background: '#110f0d', color: 'var(--oc-mute)' }}
      >
        {comment.selector}
      </div>
    </div>
  );
}
