import { AlertCircle, Compass, Loader2 } from 'lucide-react';
import type { OAuthProvider } from '../../shared/types.js';
import { OAuthProviderButtons } from './OAuthProviderButtons.js';

export interface CloudSignInModalProps {
  providers: OAuthProvider[];
  errorMessage?: string | null;
  returnTo?: string | null;
  subtitle?: string;
  canContinueAsGuest?: boolean;
  continuingAsGuest?: boolean;
  onContinueAsGuest?: () => void;
}

/**
 * Blocking centered sign-in dialog rendered when Cloud auth is unauthenticated
 * (after explicit sign-out, sibling-tab revocation, guestEnabled=false, or 429 guest IP cap)
 * or when a non-guest session is required (e.g. /upgrade).
 * Matches approved AnyCanvas reference artboards ("Sign In Modal — Dark/Light").
 */
export function CloudSignInModal({
  providers,
  errorMessage = null,
  returnTo = null,
  subtitle = 'Access your boards and workspace-scoped MCP tokens.',
  canContinueAsGuest = false,
  continuingAsGuest = false,
  onContinueAsGuest,
}: CloudSignInModalProps) {
  return (
    <div
      data-testid="cloud-sign-in-modal"
      className="min-h-screen w-full flex items-center justify-center p-6"
      style={{
        background: 'var(--oc-bg)',
        color: 'var(--oc-text)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-signin-title"
        className="w-full max-w-[388px] rounded-[24px] px-7 pt-7 pb-6 text-center"
        style={{
          background: 'var(--oc-surface)',
          border: '1px solid var(--oc-border-strong)',
          boxShadow: 'var(--oc-shadow-lg)',
        }}
      >
        <div
          className="w-[44px] h-[44px] mx-auto mb-4 rounded-[13px] flex items-center justify-center"
          style={{
            background: 'var(--oc-soft)',
            border: '1px solid color-mix(in srgb, var(--oc-accent) 28%, transparent)',
          }}
        >
          <svg width="24" height="17" viewBox="0 0 24 18" fill="none" aria-hidden="true">
            <path
              d="M7.5 16h10a4.5 4.5 0 0 0 .7-8.94A6 6 0 0 0 6.5 6.2 4.8 4.8 0 0 0 7.5 16Z"
              fill="var(--oc-sky-bright)"
            />
          </svg>
        </div>

        <h1
          id="cloud-signin-title"
          className="text-[20px] font-bold tracking-[-0.025em] mb-1.5"
          style={{ color: 'var(--oc-text)' }}
        >
          Sign in to AnyCanvas
        </h1>
        <p className="text-[13px] leading-[1.5] mb-5" style={{ color: 'var(--oc-text-muted)' }}>
          {subtitle}
        </p>

        {errorMessage && (
          <div
            data-testid="auth-error-banner"
            role="alert"
            className="mb-4 rounded-[12px] px-3 py-2.5 flex items-start gap-2 text-left text-[11.5px] leading-relaxed"
            style={{
              background: 'var(--oc-danger-bg)',
              color: 'var(--oc-danger)',
              border: '1px solid color-mix(in srgb, var(--oc-danger) 28%, transparent)',
            }}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <OAuthProviderButtons providers={providers} returnTo={returnTo} />

        {canContinueAsGuest && onContinueAsGuest && (
          <>
            <div className="flex items-center gap-3 my-4">
              <div className="h-px flex-1" style={{ background: 'var(--oc-border-strong)' }} />
              <span
                className="text-[11.5px] font-medium"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                or
              </span>
              <div className="h-px flex-1" style={{ background: 'var(--oc-border-strong)' }} />
            </div>

            <button
              type="button"
              data-testid="continue-as-guest-btn"
              disabled={continuingAsGuest}
              onClick={onContinueAsGuest}
              className="w-full h-[38px] px-4 rounded-[11px] text-[13px] font-medium inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              style={{
                background: 'var(--oc-surface)',
                color: 'var(--oc-text-muted)',
                border: '1px solid var(--oc-border-strong)',
              }}
            >
              {continuingAsGuest ? (
                <Loader2 className="w-[15px] h-[15px] animate-spin" aria-hidden="true" />
              ) : (
                <Compass className="w-[15px] h-[15px]" aria-hidden="true" />
              )}
              <span>{continuingAsGuest ? 'Starting guest workspace...' : 'Continue as guest'}</span>
            </button>

            <p
              className="mt-3 text-[11.5px] leading-[1.45]"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              Try AnyCanvas without an account (50 MiB storage, no public share links).
            </p>
          </>
        )}
      </div>
    </div>
  );
}
