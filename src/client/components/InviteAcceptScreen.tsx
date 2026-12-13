import { useEffect, useState } from 'react';
import type { InvitePreviewResponse, OAuthProvider } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import * as api from '../lib/api.js';
import { workspaceInitials } from '../lib/workspace-gallery.js';
import { AccessRecoveryScreen } from './AccessRecoveryScreen.js';

export function InviteAcceptScreen({
  token,
  auth,
  providers,
  onJoined,
  onGoPersonal,
}: {
  token: string;
  auth: AuthState;
  providers: OAuthProvider[];
  onJoined: () => Promise<void>;
  onGoPersonal: () => Promise<void>;
}) {
  const [preview, setPreview] = useState<InvitePreviewResponse | null>(null);
  const [recovery, setRecovery] = useState<{
    reason: 'invalid' | 'expired';
    workspaceName?: string | null;
  } | null>(null);
  const [paused, setPaused] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const returnTo = `/invite/${token}`;
  const signedIn = auth.status === 'authenticated' && auth.workspace?.kind !== 'guest' && auth.user;

  useEffect(() => {
    let cancelled = false;
    setRecovery(null);
    void api
      .getInvitePreview(token)
      .then((next) => {
        if (!cancelled) {
          setPreview(next);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        if (err instanceof api.ApiError && err.code === 'INVITE_EXPIRED') {
          const workspaceName =
            typeof err.details?.workspaceName === 'string' ? err.details.workspaceName : null;
          setRecovery({ reason: 'expired', workspaceName });
        } else {
          setRecovery({ reason: 'invalid' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (recovery) {
    return (
      <AccessRecoveryScreen
        reason={recovery.reason}
        workspaceName={recovery.workspaceName}
        userEmail={signedIn ? auth.user?.email : null}
        onGoPersonal={onGoPersonal}
      />
    );
  }

  if (paused && preview) {
    return (
      <div
        data-testid="invite-paused-screen"
        className="min-h-screen w-full flex items-center justify-center p-6"
        style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
      >
        <main
          className="w-full max-w-sm rounded-2xl p-6 space-y-4 border shadow-xl text-center"
          style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border-strong)' }}
        >
          <div
            className="w-11 h-11 mx-auto rounded-xl text-[14px] font-bold inline-flex items-center justify-center"
            style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
          >
            {workspaceInitials(preview.workspaceName)}
          </div>
          <h1 className="text-[18px] font-semibold">Invitation paused</h1>
          <p className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
            You haven’t joined {preview.workspaceName}.
          </p>
          <button
            type="button"
            data-testid="invite-review-btn"
            onClick={() => setPaused(false)}
            className="oc-sky-cta w-full h-9 px-4 rounded-xl text-[13px] font-semibold text-white cursor-pointer"
          >
            Review invitation
          </button>
        </main>
      </div>
    );
  }

  const isEditor = preview?.role === 'editor';

  return (
    <div
      data-testid="invite-accept-screen"
      className="min-h-screen w-full flex items-center justify-center p-6"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <main
        className="w-full max-w-sm rounded-2xl p-6 space-y-4 border shadow-xl text-center"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border-strong)' }}
      >
        {preview ? (
          <>
            <div
              className="w-11 h-11 mx-auto rounded-xl text-[14px] font-bold inline-flex items-center justify-center"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              {workspaceInitials(preview.workspaceName)}
            </div>
            <p className="text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              You were invited to join
            </p>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em]">
              {preview.workspaceName}
            </h1>
            <p
              data-testid="invite-role-summary"
              className="text-[13px] leading-relaxed"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              As {isEditor ? 'an ' : 'a '}
              <strong style={{ color: 'var(--oc-text)' }}>{isEditor ? 'Editor' : 'Viewer'}</strong>
              {isEditor
                ? ', you can create, edit, and share all boards in this workspace.'
                : ', you can view and comment on all boards in this workspace.'}
            </p>
          </>
        ) : (
          <p className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
            Loading invitation…
          </p>
        )}

        {joinError && (
          <p role="alert" className="text-[12.5px]" style={{ color: 'var(--oc-danger)' }}>
            {joinError}
          </p>
        )}

        {signedIn ? (
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              data-testid="invite-join-btn"
              disabled={!preview || joining}
              className="oc-sky-cta h-9 px-4 rounded-xl text-[13px] font-semibold text-white cursor-pointer disabled:opacity-40"
              onClick={() => {
                setJoining(true);
                setJoinError(null);
                void api
                  .acceptWorkspaceInvite(token)
                  .then(() => onJoined())
                  .catch((err: unknown) => {
                    setJoining(false);
                    setJoinError(
                      err instanceof Error ? err.message : 'Could not join this workspace.',
                    );
                  });
              }}
            >
              {joining ? 'Joining…' : 'Join workspace'}
            </button>
            {auth.user?.email && (
              <p className="text-[11.5px]" style={{ color: 'var(--oc-text-subtle)' }}>
                Signed in as {auth.user.email}
              </p>
            )}
            {preview && (
              <button
                type="button"
                data-testid="invite-not-now-btn"
                onClick={() => setPaused(true)}
                className="h-9 px-4 rounded-xl text-[13px] font-medium border cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Not now
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2 pt-1">
            {providers.map((provider) => (
              <a
                key={provider}
                data-testid={`invite-sign-in-${provider}`}
                href={`/auth/${provider}?returnTo=${encodeURIComponent(returnTo)}`}
                className="h-9 px-3 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center border"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                }}
              >
                Sign in with {provider === 'github' ? 'GitHub' : 'Google'}
              </a>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
