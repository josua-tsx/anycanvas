import { AlertCircle } from 'lucide-react';
import type { OAuthProvider } from '../../shared/types.js';
import { OAuthProviderButtons } from './OAuthProviderButtons.js';

export interface CloudSignInModalProps {
  providers: OAuthProvider[];
  errorMessage?: string | null;
  returnTo?: string | null;
  subtitle?: string;
}

/**
 * Blocking centered sign-in dialog rendered only when Cloud auth is unauthenticated
 * (e.g. guestEnabled=false or 429 guest IP cap) or when a non-guest session is required.
 * Matches approved artboard G03.
 */
export function CloudSignInModal({
  providers,
  errorMessage = null,
  returnTo = null,
  subtitle = 'Access your boards and workspace-scoped MCP tokens.',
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
        className="w-full max-w-[380px] rounded-[24px] px-6 pt-[26px] pb-6 text-center"
        style={{
          background: 'var(--oc-surface)',
          border: '1px solid var(--oc-border-strong)',
          boxShadow: 'var(--oc-shadow-lg)',
        }}
      >
        <div
          className="w-[42px] h-[42px] mx-auto mb-3.5 rounded-[13px] flex items-center justify-center"
          style={{
            background: 'var(--oc-soft)',
            border: '1px solid color-mix(in srgb, var(--oc-accent) 28%, transparent)',
          }}
        >
          <svg width="22" height="16" viewBox="0 0 24 18" fill="none" aria-hidden="true">
            <path
              d="M7.5 16h10a4.5 4.5 0 0 0 .7-8.94A6 6 0 0 0 6.5 6.2 4.8 4.8 0 0 0 7.5 16Z"
              fill="var(--oc-sky-bright)"
            />
          </svg>
        </div>

        <h1
          id="cloud-signin-title"
          className="text-[19px] font-bold tracking-[-0.025em] mb-1.5"
          style={{ color: 'var(--oc-text)' }}
        >
          Sign in to AnyCanvas
        </h1>
        <p className="text-[12.5px] leading-relaxed mb-4" style={{ color: 'var(--oc-text-muted)' }}>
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
      </div>
    </div>
  );
}
