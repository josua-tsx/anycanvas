import { useRef, useState } from 'react';
import { workspaceInitials } from '../lib/workspace-gallery.js';
import { buildRecoveryCopy, type RecoveryReason } from '../lib/workspace-recovery.js';

export interface AccessRecoveryScreenProps {
  reason: RecoveryReason;
  workspaceName?: string | null;
  userEmail?: string | null;
  onGoPersonal: () => void | Promise<void>;
}

export function AccessRecoveryScreen({
  reason,
  workspaceName = null,
  userEmail = null,
  onGoPersonal,
}: AccessRecoveryScreenProps) {
  const copy = buildRecoveryCopy(reason, workspaceName);
  const [drafting, setDrafting] = useState(false);
  const [message, setMessage] = useState(copy.draftMessage);
  const [copied, setCopied] = useState(false);
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const badgeText =
    copy.showWorkspaceMark && workspaceName ? workspaceInitials(workspaceName) : 'OC';

  const handleCopy = async () => {
    textareaRef.current?.select();
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setClipboardHint(null);
    } catch {
      setCopied(false);
      setClipboardHint('Press ⌘C or Ctrl+C');
    }
  };

  return (
    <div
      data-testid="access-recovery-screen"
      data-recovery-reason={reason}
      className="fixed inset-0 z-[99] flex items-center justify-center p-6"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <main
        className="w-full max-w-sm rounded-2xl p-6 space-y-4 border shadow-xl text-center"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-strong)',
        }}
      >
        <div
          data-testid="recovery-mark"
          className="w-11 h-11 mx-auto rounded-xl text-[14px] font-bold inline-flex items-center justify-center"
          style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
        >
          {badgeText}
        </div>

        {drafting ? (
          <>
            <h1 className="text-[18px] font-semibold">{copy.draftHeading}</h1>
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
              {copy.draftInstruction}
            </p>
            <textarea
              ref={textareaRef}
              data-testid="recovery-message-textarea"
              aria-label="Message to copy"
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setCopied(false);
              }}
              rows={4}
              className="w-full rounded-xl p-3 text-[13px] text-left leading-relaxed border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
            <div className="flex flex-col gap-2">
              <button
                type="button"
                data-testid="recovery-copy-btn"
                onClick={() => void handleCopy()}
                className="oc-sky-cta h-9 px-4 rounded-xl text-[13px] font-semibold text-white cursor-pointer"
              >
                {clipboardHint ?? (copied ? 'Copied' : 'Copy message')}
              </button>
              <button
                type="button"
                data-testid="recovery-draft-back-btn"
                onClick={() => setDrafting(false)}
                className="h-9 px-4 rounded-xl text-[13px] font-medium border cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Back
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="text-[18px] font-semibold">{copy.title}</h1>
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
              {copy.explanation}
            </p>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                data-testid="recovery-draft-btn"
                onClick={() => {
                  setMessage(copy.draftMessage);
                  setCopied(false);
                  setClipboardHint(null);
                  setDrafting(true);
                }}
                className="oc-sky-cta h-9 px-4 rounded-xl text-[13px] font-semibold text-white cursor-pointer"
              >
                Draft a message
              </button>

              {userEmail && (
                <p className="text-[11.5px] py-0.5" style={{ color: 'var(--oc-text-subtle)' }}>
                  Signed in as {userEmail}
                </p>
              )}

              <button
                type="button"
                data-testid="recovery-home-btn"
                onClick={() => void onGoPersonal()}
                className="h-9 px-4 rounded-xl text-[13px] font-medium border cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Go to personal workspace
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
