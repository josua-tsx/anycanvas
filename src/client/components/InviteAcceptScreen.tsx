import { useEffect, useState } from 'react';
import type { InvitePreviewResponse, OAuthProvider } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import * as api from '../lib/api.js';

export function InviteAcceptScreen({
  token,
  auth,
  providers,
  onJoined,
}: {
  token: string;
  auth: AuthState;
  providers: OAuthProvider[];
  onJoined: () => Promise<void>;
}) {
  const [preview, setPreview] = useState<InvitePreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const returnTo = `/invite/${token}`;
  const signedIn = auth.status === 'authenticated' && auth.workspace?.kind !== 'guest' && auth.user;

  useEffect(() => {
    let cancelled = false;
    void api
      .getInvitePreview(token)
      .then((next) => {
        if (!cancelled) {
          setPreview(next);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'This invite is no longer valid.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div
      data-testid="invite-accept-screen"
      className="min-h-screen w-full flex items-center justify-center p-6"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <div
        className="w-full max-w-sm rounded-2xl p-5 space-y-4"
        style={{ background: 'var(--oc-surface)', border: '1px solid var(--oc-border)' }}
      >
        <h1 className="text-[18px] font-semibold">Join workspace</h1>
        {error && (
          <p className="text-[13px]" style={{ color: 'var(--oc-danger)' }}>
            {error}
          </p>
        )}
        {preview && (
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
            {preview.workspaceName} invited you as {preview.role}.
          </p>
        )}
        {signedIn ? (
          <button
            type="button"
            data-testid="invite-join-btn"
            disabled={!preview || joining}
            className="h-9 px-3 rounded-xl text-[13px] font-semibold cursor-pointer disabled:opacity-40"
            style={{ background: 'var(--oc-accent)', color: 'white' }}
            onClick={() => {
              setJoining(true);
              void api
                .acceptWorkspaceInvite(token)
                .then(() => onJoined())
                .catch((err: unknown) => {
                  setJoining(false);
                  setError(err instanceof Error ? err.message : 'Could not join this workspace.');
                });
            }}
          >
            Join workspace
          </button>
        ) : (
          <div className="flex flex-col gap-2">
            {providers.map((provider) => (
              <a
                key={provider}
                data-testid={`invite-sign-in-${provider}`}
                href={`/auth/${provider}?returnTo=${encodeURIComponent(returnTo)}`}
                className="h-9 px-3 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center"
                style={{ background: 'var(--oc-surface-2)', border: '1px solid var(--oc-border)' }}
              >
                Sign in with {provider === 'github' ? 'GitHub' : 'Google'}
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
