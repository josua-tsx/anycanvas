import {
  Bug,
  CheckCircle2,
  HelpCircle,
  Image as ImageIcon,
  LifeBuoy,
  Lightbulb,
  Mail,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useRef } from 'react';
import type { SupportFeedbackCategory } from '../../shared/types.js';
import {
  formatFeedbackFileSize,
  MAX_FEEDBACK_MESSAGE_LENGTH,
  type useHelpFeedback,
} from '../hooks/useHelpFeedback.js';

export interface HelpFeedbackModalProps {
  feedback: ReturnType<typeof useHelpFeedback>;
  supportEmail: string | null;
  activeBoardId: string | null;
  workspaceKind?: string | null;
  workspaceRole?: string | null;
  onReplayTour?: () => void;
}

const CATEGORIES: ReadonlyArray<{
  id: SupportFeedbackCategory;
  label: string;
  Icon: typeof Bug;
}> = [
  { id: 'bug', label: 'Bug', Icon: Bug },
  { id: 'feature', label: 'Feature', Icon: Lightbulb },
  { id: 'support', label: 'Support', Icon: HelpCircle },
];

function formatContextSummary(
  activeBoardId: string | null,
  workspaceKind?: string | null,
  workspaceRole?: string | null,
): string {
  const parts: string[] = [];
  if (activeBoardId) {
    parts.push(`Board #${activeBoardId.slice(0, 6)}`);
  }
  if (workspaceKind === 'guest') {
    parts.push('Guest');
  } else if (workspaceKind === 'team') {
    parts.push('Team');
  } else if (workspaceKind === 'personal') {
    parts.push('Personal');
  } else {
    parts.push('Local studio');
  }
  if (workspaceRole) {
    parts.push(workspaceRole.charAt(0).toUpperCase() + workspaceRole.slice(1));
  }
  return parts.join(' | ');
}

export function HelpFeedbackModal({
  feedback,
  supportEmail,
  activeBoardId,
  workspaceKind,
  workspaceRole,
  onReplayTour,
}: HelpFeedbackModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!feedback.open) {
      return;
    }
    const timer = window.setTimeout(() => {
      messageInputRef.current?.focus();
    }, 30);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        feedback.closeModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [feedback.open, feedback.closeModal]);

  if (!feedback.open) {
    return null;
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    void feedback.handleSelectScreenshot(file);
    event.target.value = '';
  };

  const contextLabel = formatContextSummary(activeBoardId, workspaceKind, workspaceRole);
  const mailtoHref = supportEmail ? `mailto:${supportEmail}` : null;
  const charCount = feedback.message.length;

  return (
    <div
      data-testid="help-feedback-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-feedback-title"
      className="fixed inset-0 z-[75] flex items-center justify-center p-4"
      style={{ background: 'rgba(10, 12, 16, 0.62)', backdropFilter: 'blur(6px)' }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          feedback.closeModal();
        }
      }}
    >
      <div
        data-testid="help-feedback-modal"
        className="w-full max-w-[500px] rounded-2xl border shadow-2xl overflow-hidden"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-3"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-xl flex items-center justify-center border shrink-0"
              style={{
                background: 'var(--oc-soft)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-accent)',
              }}
            >
              <LifeBuoy className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="help-feedback-title" className="text-[15px] font-semibold leading-tight m-0">
                Help &amp; Feedback
              </h2>
              <p className="text-[11.5px] m-0" style={{ color: 'var(--oc-text-muted)' }}>
                Report a bug, request a feature, or ask for help.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="help-feedback-close-btn"
            aria-label="Close Help & Feedback"
            onClick={feedback.closeModal}
            className="w-7 h-7 rounded-lg flex items-center justify-center border cursor-pointer shrink-0 transition-colors hover:bg-[var(--oc-surface-2)]"
            style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {feedback.submitted ? (
          <div data-testid="help-feedback-confirmation" className="p-6 text-center space-y-3">
            <div
              className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center border"
              style={{
                background: 'var(--oc-soft)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-accent)',
              }}
            >
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-[15px] font-semibold m-0">Thanks — feedback received</h3>
              <p className="text-[12.5px] m-0" style={{ color: 'var(--oc-text-muted)' }}>
                Your {feedback.submitted.category} report has been saved privately for review.
              </p>
              <p
                className="oc-font-mono text-[11px] tabular-nums pt-1 m-0"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                Ref #{feedback.submitted.id.slice(0, 8)}
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                data-testid="help-feedback-done-btn"
                onClick={feedback.closeModal}
                className="h-9 px-5 rounded-xl text-[12.5px] font-semibold text-white cursor-pointer"
                style={{ background: 'var(--oc-brand)' }}
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form
            className="p-5 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void feedback.handleSubmit();
            }}
          >
            <div>
              <span
                className="block text-[11.5px] font-semibold mb-1.5"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Category
              </span>
              <div
                role="radiogroup"
                aria-label="Feedback category"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
                style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
              >
                {CATEGORIES.map(({ id, label, Icon }) => {
                  const active = feedback.category === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      data-testid={`help-feedback-category-${id}`}
                      onClick={() => feedback.setCategory(id)}
                      className="h-8 rounded-lg text-[12px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      style={{
                        background: active ? 'var(--oc-surface-2)' : 'transparent',
                        color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                        fontWeight: active ? 600 : 500,
                      }}
                    >
                      <Icon
                        className="w-3.5 h-3.5 shrink-0"
                        style={active ? { color: 'var(--oc-accent)' } : undefined}
                      />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="help-feedback-message"
                  className="text-[11.5px] font-semibold"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  What happened?
                </label>
                <span
                  data-testid="help-feedback-char-count"
                  className="oc-font-mono text-[10.5px] tabular-nums"
                  style={{
                    color:
                      charCount > MAX_FEEDBACK_MESSAGE_LENGTH
                        ? 'var(--oc-danger)'
                        : 'var(--oc-text-subtle)',
                  }}
                >
                  {charCount} / {MAX_FEEDBACK_MESSAGE_LENGTH}
                </span>
              </div>
              <textarea
                ref={messageInputRef}
                id="help-feedback-message"
                data-testid="help-feedback-message-input"
                rows={4}
                maxLength={MAX_FEEDBACK_MESSAGE_LENGTH}
                value={feedback.message}
                onChange={(event) => feedback.setMessage(event.target.value)}
                placeholder="Describe what you saw, steps to reproduce, or what you'd like to improve."
                className="w-full rounded-xl border p-3 text-[12.5px] leading-relaxed resize-y min-h-[104px] outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text)',
                }}
              />
            </div>

            <div>
              <span
                className="block text-[11.5px] font-semibold mb-1.5"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Screenshot (optional, PNG/JPG/WebP up to 5 MB)
              </span>
              <input
                ref={fileInputRef}
                type="file"
                data-testid="help-feedback-file-input"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={handleFileChange}
              />
              {feedback.screenshot ? (
                <div
                  data-testid="help-feedback-screenshot-preview"
                  className="rounded-xl border p-3 flex items-center justify-between gap-3"
                  style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className="w-9 h-9 rounded-lg border flex items-center justify-center shrink-0"
                      style={{
                        background: 'var(--oc-surface-2)',
                        borderColor: 'var(--oc-border-strong)',
                        color: 'var(--oc-accent)',
                      }}
                    >
                      <ImageIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium truncate">
                        {feedback.screenshot.name}
                      </div>
                      <div
                        className="oc-font-mono text-[10.5px] tabular-nums"
                        style={{ color: 'var(--oc-text-subtle)' }}
                      >
                        {formatFeedbackFileSize(feedback.screenshot.sizeBytes)} | Stored privately
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="help-feedback-remove-screenshot-btn"
                    onClick={feedback.handleRemoveScreenshot}
                    className="h-7 px-2.5 rounded-lg border text-[11px] font-medium shrink-0 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
                    style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="help-feedback-attach-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-10 px-3 rounded-xl border border-dashed text-[12px] font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border-strong)',
                    color: 'var(--oc-text-muted)',
                  }}
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>Attach screenshot</span>
                </button>
              )}
            </div>

            <div
              className="rounded-xl px-3 py-2 border flex items-center justify-between gap-3 text-[11px]"
              style={{
                background: 'var(--oc-bg)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-subtle)',
              }}
            >
              <span>Auto-attached context</span>
              <span className="oc-font-mono truncate">{contextLabel}</span>
            </div>

            {feedback.error && (
              <div
                data-testid="help-feedback-error"
                role="alert"
                className="rounded-xl px-3 py-2.5 border text-[12px] leading-snug"
                style={{
                  background: 'rgba(239, 68, 68, 0.1)',
                  borderColor: 'rgba(239, 68, 68, 0.3)',
                  color: 'var(--oc-danger)',
                }}
              >
                {feedback.error}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {onReplayTour ? (
                <button
                  type="button"
                  data-testid="help-feedback-replay-tour-btn"
                  onClick={() => {
                    feedback.closeModal();
                    onReplayTour();
                  }}
                  className="h-9 px-3 rounded-xl border text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                >
                  Replay tour
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="help-feedback-cancel-btn"
                  onClick={feedback.closeModal}
                  className="h-9 px-3.5 rounded-xl border text-[12.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="help-feedback-submit-btn"
                  disabled={feedback.submitting}
                  className="h-9 px-4 rounded-xl text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  style={{ background: 'var(--oc-brand)' }}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{feedback.submitting ? 'Sending…' : 'Submit feedback'}</span>
                </button>
              </div>
            </div>
          </form>
        )}

        {mailtoHref && (
          <div
            data-testid="help-feedback-email-footer"
            className="px-5 py-3 border-t flex items-center justify-between gap-3 text-[11.5px]"
            style={{
              background: 'var(--oc-bg)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text-muted)',
            }}
          >
            <span>Prefer email?</span>
            <a
              href={mailtoHref}
              data-testid="help-feedback-mailto-link"
              className="inline-flex items-center gap-1.5 font-semibold truncate hover:underline"
              style={{ color: 'var(--oc-accent)' }}
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{supportEmail}</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
