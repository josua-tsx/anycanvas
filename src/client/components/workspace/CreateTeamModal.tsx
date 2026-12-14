import { type FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAnimatedPresence } from '../../hooks/useAnimatedPresence.js';
import * as api from '../../lib/api.js';

export interface CreateTeamModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => Promise<void>;
}

export function CreateTeamModal({ open, onClose, onCreated }: CreateTeamModalProps) {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presence = useAnimatedPresence(open, 165);

  useEffect(() => {
    if (!open) {
      return;
    }
    setName('');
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
    const trimmed = name.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.createTeamWorkspace(trimmed);
      await onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the team workspace.');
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
        aria-label="Create team workspace"
        data-testid="create-team-dialog"
        data-state={presence.state}
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
        className="oc-modal-surface w-full max-w-sm rounded-2xl p-5 space-y-4 border shadow-xl"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
      >
        <div className="space-y-1">
          <h2 className="text-[16px] font-semibold">Create team workspace</h2>
          <p className="text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
            Share boards, design systems, and reviews with your team.
          </p>
        </div>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium" style={{ color: 'var(--oc-text-muted)' }}>
            Workspace name
          </span>
          <input
            type="text"
            data-testid="create-team-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. River Studio"
            maxLength={80}
            required
            autoFocus
            className="w-full h-9 rounded-xl px-3 text-[13px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
        </label>

        {error && (
          <p role="alert" className="text-[12px]" style={{ color: 'var(--oc-danger)' }}>
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2">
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
            Cancel
          </button>
          <button
            type="submit"
            data-testid="create-team-submit"
            disabled={submitting || !name.trim()}
            className="oc-sky-cta h-8 px-3.5 rounded-xl text-[12.5px] font-semibold text-white cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
