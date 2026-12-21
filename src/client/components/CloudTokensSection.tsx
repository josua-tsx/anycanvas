import { Check, ClipboardCopy, Code2, KeyRound, LogIn, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { GuestMode, OAuthProvider, PersonalAccessTokenSummary } from '../../shared/types.js';
import * as api from '../lib/api.js';
import { ConfirmDialog } from './ConfirmDialog.js';

export interface CloudTokensSectionProps {
  isGuest?: boolean;
  guestMode?: GuestMode;
  activeTokens?: number;
  maxTokens?: number;
  lifetimeTokensCreated?: number;
  providers?: OAuthProvider[];
  onTokenCreated: (token: string, tokenId?: string) => void;
  onTokenRevoked?: (tokenId: string) => void;
  onTokensChanged?: () => Promise<void>;
}

export function CloudTokensSection({
  isGuest = false,
  guestMode = 'standard',
  activeTokens = 0,
  maxTokens,
  lifetimeTokensCreated = 0,
  providers = [],
  onTokenCreated,
  onTokenRevoked,
  onTokensChanged,
}: CloudTokensSectionProps) {
  const [tokens, setTokens] = useState<PersonalAccessTokenSummary[]>([]);
  const [label, setLabel] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<PersonalAccessTokenSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listPersonalAccessTokens();
      setTokens(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tokens');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const handleCreate = async () => {
    const trimmed = label.trim();
    if (!trimmed) {
      setError('Enter a token label first.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const res = await api.createPersonalAccessToken(trimmed);
      setCreatedToken(res.token);
      setTokens((prev) => [res.summary, ...prev]);
      setLabel('');
      onTokenCreated(res.token, res.summary.id);
      await onTokensChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create token');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenId: string) => {
    setError(null);
    try {
      await api.revokePersonalAccessToken(tokenId);
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
      onTokenRevoked?.(tokenId);
      await onTokensChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token');
    } finally {
      setPendingRevoke(null);
    }
  };

  const handleCopyToken = async () => {
    if (!createdToken) return;
    await navigator.clipboard.writeText(createdToken);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const resolvedMaxTokens = maxTokens ?? (guestMode === 'open' ? 3 : 1);
  const activeCount = loading ? activeTokens : tokens.length;
  const standardGuestLimitReached =
    isGuest &&
    guestMode !== 'open' &&
    resolvedMaxTokens > 0 &&
    (lifetimeTokensCreated >= resolvedMaxTokens || tokens.length >= resolvedMaxTokens);
  const openGuestLimitReached =
    isGuest && guestMode === 'open' && resolvedMaxTokens > 0 && activeCount >= resolvedMaxTokens;

  return (
    <section
      data-testid="cloud-tokens-section"
      className="rounded-xl p-3 space-y-2.5"
      style={{
        background: 'var(--oc-surface-2)',
        border: '1px solid var(--oc-border)',
      }}
    >
      <div className="flex items-center gap-1.5">
        <KeyRound className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
        <h3 className="text-[12px] font-semibold">Personal Access Tokens</h3>
      </div>

      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
        Create a workspace-scoped token to authenticate remote MCP agents. Tokens are shown once.
      </p>

      {standardGuestLimitReached ? (
        <div
          data-testid="guest-pat-signin-cta"
          className="rounded-lg p-2.5 space-y-2 text-[11px]"
          style={{
            background: 'var(--oc-surface)',
            border: '1px solid var(--oc-border)',
          }}
        >
          <p className="leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
            Guest workspaces include {resolvedMaxTokens} lifetime MCP{' '}
            {resolvedMaxTokens === 1 ? 'token' : 'tokens'}. Sign in free with GitHub or Google for
            unlimited workspace tokens.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {providers.includes('github') && (
              <a
                href="/auth/github"
                className="h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                style={{
                  background: 'var(--oc-brand)',
                  color: '#ffffff',
                }}
              >
                <Code2 className="w-3 h-3" />
                <span>Sign in with GitHub</span>
              </a>
            )}
            {providers.includes('google') && (
              <a
                href="/auth/google"
                className="h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                style={{
                  background: 'var(--oc-surface-2)',
                  color: 'var(--oc-text)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <LogIn className="w-3 h-3" />
                <span>Sign in with Google</span>
              </a>
            )}
          </div>
        </div>
      ) : openGuestLimitReached ? (
        <div
          data-testid="guest-pat-active-limit-notice"
          className="rounded-lg p-2.5 space-y-1.5 text-[11px]"
          style={{
            background: 'var(--oc-surface)',
            border: '1px solid var(--oc-border)',
          }}
        >
          <p className="leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
            Active token limit reached ({activeCount}/{resolvedMaxTokens}). Revoke an existing token
            below to create a new one, or sign in free for the full workspace.
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            data-testid="pat-label-input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Antigravity, Grok Build, Codex"
            maxLength={80}
            className="flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[11.5px] outline-none"
            style={{
              background: 'var(--oc-surface)',
              border: '1px solid var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
          <button
            type="button"
            data-testid="pat-create-btn"
            disabled={creating}
            onClick={() => void handleCreate()}
            className="h-8 px-2.5 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
            style={{
              background: 'var(--oc-brand)',
              color: '#ffffff',
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{creating ? 'Creating...' : 'Create'}</span>
          </button>
        </div>
      )}

      {error && (
        <div className="text-[11px]" style={{ color: 'var(--oc-danger)' }}>
          {error}
        </div>
      )}

      {createdToken && (
        <div
          data-testid="pat-created-banner"
          className="rounded-lg p-2.5 space-y-1.5"
          style={{
            background: 'var(--oc-surface)',
            border: '1px solid var(--oc-accent)',
          }}
        >
          <div className="text-[11px] font-semibold" style={{ color: 'var(--oc-accent)' }}>
            Copy your token now; it will not be shown again
          </div>
          <div className="flex items-center gap-1.5">
            <code
              data-testid="pat-created-value"
              className="oc-font-mono text-[10.5px] flex-1 min-w-0 truncate select-all"
            >
              {createdToken}
            </code>
            <button
              type="button"
              data-testid="pat-copy-btn"
              onClick={() => void handleCopyToken()}
              className="h-6 px-2 rounded text-[10.5px] inline-flex items-center gap-1 cursor-pointer shrink-0"
              style={{
                background: 'var(--oc-surface-2)',
                color: 'var(--oc-text)',
                border: '1px solid var(--oc-border)',
              }}
            >
              {copied ? <Check className="w-3 h-3" /> : <ClipboardCopy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}

      {!loading && tokens.length > 0 && (
        <ul data-testid="pat-list" className="space-y-1.5 pt-1">
          {tokens.map((t) => (
            <li
              key={t.id}
              className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[11px]"
              style={{
                background: 'var(--oc-surface)',
                border: '1px solid var(--oc-border)',
              }}
            >
              <div className="min-w-0">
                <div className="font-medium truncate">{t.label}</div>
                <div className="oc-font-mono text-[10px]" style={{ color: 'var(--oc-text-muted)' }}>
                  {t.createdByName ? `${t.createdByName}, ` : ''}
                  {t.prefix}...
                </div>
              </div>
              <button
                type="button"
                data-testid={`pat-revoke-${t.id}`}
                aria-label={`Revoke ${t.label}`}
                onClick={() => setPendingRevoke(t)}
                className="h-6 px-2 rounded text-[10.5px] inline-flex items-center gap-1 cursor-pointer shrink-0"
                style={{
                  color: 'var(--oc-danger)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <Trash2 className="w-3 h-3" />
                <span>Revoke</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {pendingRevoke && (
        <ConfirmDialog
          title="Revoke access token?"
          description={`Agents using "${pendingRevoke.label}" (${pendingRevoke.prefix}...) will immediately lose access to this workspace.`}
          confirmLabel="Revoke token"
          onConfirm={() => handleRevoke(pendingRevoke.id)}
          onCancel={() => setPendingRevoke(null)}
        />
      )}
    </section>
  );
}
