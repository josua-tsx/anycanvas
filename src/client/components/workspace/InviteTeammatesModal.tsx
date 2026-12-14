import { Check, Link2, Mail, X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAnimatedPresence } from '../../hooks/useAnimatedPresence.js';
import * as api from '../../lib/api.js';

export interface InviteTeammatesModalProps {
  open: boolean;
  workspaceId: string;
  workspaceName: string;
  emailEnabled: boolean;
  onClose: () => void;
  onInvited: () => void;
}

export function InviteTeammatesModal({
  open,
  workspaceId,
  workspaceName,
  emailEnabled,
  onClose,
  onInvited,
}: InviteTeammatesModalProps) {
  const [delivery, setDelivery] = useState<'link' | 'email'>('link');
  const [role, setRole] = useState<'viewer' | 'editor'>('viewer');
  const [email, setEmail] = useState('');
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [clipboardFallback, setClipboardFallback] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const presence = useAnimatedPresence(open, 165);

  useEffect(() => {
    if (!open) {
      return;
    }
    setDelivery('link');
    setRole('viewer');
    setEmail('');
    setGeneratedLink(null);
    setCopied(false);
    setClipboardFallback(false);
    setStatusMessage(null);
    setError(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!presence.mounted) {
    return null;
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    if (delivery === 'email' && !emailEnabled) {
      setError('Email invitations are not configured on this server. Use Invite link instead.');
      return;
    }
    const trimmedEmail = email.trim();
    if (delivery === 'email' && !trimmedEmail) {
      setError('Enter an email address.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    setCopied(false);
    setClipboardFallback(false);

    try {
      const created = await api.createWorkspaceInvite(workspaceId, {
        role,
        ...(delivery === 'email' ? { email: trimmedEmail } : {}),
      });
      onInvited();

      if (delivery === 'link') {
        setGeneratedLink(created.inviteUrl);
        try {
          await navigator.clipboard.writeText(created.inviteUrl);
          setCopied(true);
        } catch {
          setClipboardFallback(true);
          requestAnimationFrame(() => linkInputRef.current?.select());
        }
      } else {
        setEmail('');
        setGeneratedLink(created.inviteUrl);
        if (created.emailDelivery?.sent === false) {
          setStatusMessage(
            'Invitation created, but email delivery failed. Copy and share the invite link below.',
          );
        } else {
          setStatusMessage(`Invitation sent to ${trimmedEmail}.`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create invitation.');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      data-state={presence.state}
      className="oc-backdrop fixed inset-0 z-[96] flex items-center justify-center p-4 backdrop-blur-[4px]"
      style={{ background: 'var(--oc-veil)' }}
      onPointerDown={onClose}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Invite teammates"
        data-testid="invite-teammates-modal"
        data-state={presence.state}
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
        className="oc-modal-surface w-full max-w-md rounded-2xl p-5 space-y-4 border shadow-xl"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-[16px] font-semibold">Invite teammates</h2>
            <p className="text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              Grant access to all boards in {workspaceName}.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer hover:bg-white/[0.06]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Independent delivery method */}
        <div className="space-y-1.5">
          <span className="text-[12px] font-medium" style={{ color: 'var(--oc-text-muted)' }}>
            Delivery method
          </span>
          <div
            role="group"
            aria-label="Delivery method"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
            style={{ background: 'var(--oc-surface-2)', borderColor: 'var(--oc-border)' }}
          >
            <button
              type="button"
              data-testid="invite-delivery-link"
              aria-pressed={delivery === 'link'}
              onClick={() => {
                setDelivery('link');
                setError(null);
                setStatusMessage(null);
              }}
              className="h-8 rounded-lg text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                background: delivery === 'link' ? 'var(--oc-surface)' : 'transparent',
                color: delivery === 'link' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Invite link</span>
            </button>
            <button
              type="button"
              data-testid="invite-delivery-email"
              aria-pressed={delivery === 'email'}
              disabled={!emailEnabled}
              title={
                emailEnabled
                  ? 'Send a single-use email invitation'
                  : 'Email delivery is not configured on this server'
              }
              onClick={() => {
                setDelivery('email');
                setError(null);
                setStatusMessage(null);
                setGeneratedLink(null);
              }}
              className="h-8 rounded-lg text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              style={{
                background: delivery === 'email' ? 'var(--oc-surface)' : 'transparent',
                color: delivery === 'email' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email{emailEnabled ? '' : ' (unavailable)'}</span>
            </button>
          </div>
        </div>

        {/* Independent role */}
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium" style={{ color: 'var(--oc-text-muted)' }}>
            Workspace role
          </span>
          <select
            data-testid="invite-role-select"
            value={role}
            onChange={(e) => {
              setRole(e.target.value === 'editor' ? 'editor' : 'viewer');
              setGeneratedLink(null);
              setCopied(false);
            }}
            className="w-full h-9 rounded-xl px-3 text-[13px] border outline-none"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
          </select>
          <p
            data-testid="invite-role-hint"
            className="text-[11.5px]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {role === 'viewer'
              ? 'View boards, comment, and export handoffs.'
              : 'Create, edit, and share boards and connect agents.'}
          </p>
        </label>

        {delivery === 'email' && (
          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium" style={{ color: 'var(--oc-text-muted)' }}>
              Email address
            </span>
            <input
              type="email"
              data-testid="invite-email-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@studio.com"
              maxLength={254}
              required
              className="w-full h-9 rounded-xl px-3 text-[13px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
          </label>
        )}

        {generatedLink && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                ref={linkInputRef}
                type="text"
                readOnly
                data-testid="invite-generated-link"
                aria-label="Invitation link"
                value={generatedLink}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 h-8 rounded-lg px-2.5 text-[12px] font-mono border"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              />
              <button
                type="button"
                data-testid="invite-copy-link-btn"
                onClick={() => {
                  linkInputRef.current?.select();
                  void navigator.clipboard
                    .writeText(generatedLink)
                    .then(() => {
                      setCopied(true);
                      setClipboardFallback(false);
                    })
                    .catch(() => setClipboardFallback(true));
                }}
                className="h-8 px-2.5 rounded-lg text-[12px] font-medium border cursor-pointer shrink-0 inline-flex items-center gap-1"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                {copied && <Check className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            {clipboardFallback && (
              <p className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                Press ⌘C or Ctrl+C to copy the selected link.
              </p>
            )}
          </div>
        )}

        {statusMessage && (
          <p role="status" className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
            {statusMessage}
          </p>
        )}

        {error && (
          <p role="alert" className="text-[12px]" style={{ color: 'var(--oc-danger)' }}>
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-xl text-[12.5px] font-medium cursor-pointer border"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            Done
          </button>
          <button
            type="submit"
            data-testid="invite-submit-btn"
            disabled={submitting || (delivery === 'email' && !emailEnabled)}
            className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Working…' : delivery === 'email' ? 'Send invitation' : 'Create link'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
