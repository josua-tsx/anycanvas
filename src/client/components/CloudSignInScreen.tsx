import { AlertCircle, Code2, LogIn, Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import type { OAuthProvider } from '../../shared/types.js';

export interface CloudSignInScreenProps {
  providers: OAuthProvider[];
  errorMessage?: string | null;
  guestEnabled?: boolean;
  onContinueAsGuest?: () => Promise<void>;
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  oauth_denied: 'Sign-in was cancelled at the identity provider.',
  invalid_oauth_state: 'Sign-in session expired or was invalid. Please try again.',
  email_not_allowed: 'Your verified email address is not on the allowlist for this workspace.',
  oauth_failed: 'Could not complete sign-in with the identity provider. Please try again.',
};

export function CloudSignInScreen({
  providers,
  errorMessage = null,
  guestEnabled = false,
  onContinueAsGuest,
}: CloudSignInScreenProps) {
  const authErrorMessage = useMemo(() => {
    if (errorMessage) {
      return errorMessage;
    }
    const params = new URLSearchParams(window.location.search);
    const code = params.get('authError');
    if (!code) {
      return null;
    }
    return AUTH_ERROR_MESSAGES[code] ?? 'Sign-in failed. Please try again.';
  }, [errorMessage]);

  return (
    <div
      data-testid="cloud-sign-in-screen"
      className="min-h-screen w-full flex items-center justify-center p-6"
      style={{
        background: 'var(--oc-bg)',
        color: 'var(--oc-text)',
      }}
    >
      <div
        className="w-full max-w-[400px] rounded-2xl p-7 space-y-6"
        style={{
          background: 'var(--oc-surface)',
          border: '1px solid var(--oc-border)',
          boxShadow: 'var(--oc-shadow-lg)',
        }}
      >
        <div className="space-y-2">
          <div
            className="text-[11px] font-semibold uppercase tracking-[0.08em]"
            style={{ color: 'var(--oc-accent)' }}
          >
            Open Canvas Cloud
          </div>
          <h1 className="text-[22px] font-bold tracking-[-0.02em]">Sign in to your studio</h1>
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
            Access your personal boards, live agent activity, and workspace-scoped MCP tokens.
          </p>
        </div>

        {authErrorMessage && (
          <div
            data-testid="auth-error-banner"
            role="alert"
            className="rounded-xl p-3 flex items-start gap-2.5 text-[12.5px]"
            style={{
              background: 'var(--oc-danger-bg)',
              color: 'var(--oc-danger)',
              border: '1px solid var(--oc-border)',
            }}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{authErrorMessage}</span>
          </div>
        )}

        <div className="space-y-2.5">
          {providers.includes('github') && (
            <a
              href="/auth/github"
              data-testid="sign-in-github-btn"
              className="w-full h-10 px-4 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-90"
              style={{
                background: 'var(--oc-accent)',
                color: 'var(--oc-accent-fg)',
              }}
            >
              <Code2 className="w-4 h-4" />
              <span>Continue with GitHub</span>
            </a>
          )}

          {providers.includes('google') && (
            <a
              href="/auth/google"
              data-testid="sign-in-google-btn"
              className="w-full h-10 px-4 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              style={{
                background: 'var(--oc-surface-2)',
                color: 'var(--oc-text)',
                border: '1px solid var(--oc-border)',
              }}
            >
              <LogIn className="w-4 h-4" />
              <span>Continue with Google</span>
            </a>
          )}

          {guestEnabled && onContinueAsGuest && (
            <button
              type="button"
              data-testid="continue-as-guest-btn"
              onClick={() => void onContinueAsGuest()}
              className="w-full h-10 px-4 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              style={{
                background: 'transparent',
                color: 'var(--oc-text-muted)',
                border: '1px dashed var(--oc-border)',
              }}
            >
              <Sparkles className="w-4 h-4" />
              <span>Continue as Guest</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
