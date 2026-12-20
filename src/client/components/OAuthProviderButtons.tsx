import { isSafeRelativeReturnTo } from '../../shared/return-to.js';
import type { OAuthProvider } from '../../shared/types.js';

export interface OAuthProviderButtonsProps {
  providers: OAuthProvider[];
  githubTestId?: string;
  googleTestId?: string;
  returnTo?: string | null;
}

export function GitHubMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.27-.01-1.18-.02-2.14-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.76 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export function GoogleMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path
        className="oc-google-red"
        d="M12 5.04c1.66 0 3.15.57 4.32 1.69l3.24-3.24C17.6 1.66 15.04.6 12 .6 7.46.6 3.55 3.21 1.65 7.01l3.77 2.93C6.31 7.21 8.93 5.04 12 5.04Z"
      />
      <path
        className="oc-google-blue"
        d="M23.49 12.27c0-.81-.07-1.59-.21-2.34H12v4.43h6.44a5.5 5.5 0 0 1-2.39 3.61l3.67 2.85c2.15-1.98 3.77-4.9 3.77-8.55Z"
      />
      <path
        className="oc-google-yellow"
        d="M5.42 14.06a6.94 6.94 0 0 1 0-4.12L1.65 7.01a11.4 11.4 0 0 0 0 9.98l3.77-2.93Z"
      />
      <path
        className="oc-google-green"
        d="M12 23.4c3.08 0 5.66-1.02 7.55-2.77l-3.67-2.85c-1.02.68-2.32 1.09-3.88 1.09-3.07 0-5.69-2.17-6.58-5.1L1.65 16.7C3.55 20.5 7.46 23.4 12 23.4Z"
      />
    </svg>
  );
}

/**
 * Shared OAuth provider CTA buttons matching approved design G03 (Dark & Light WCAG AA >= 4.5:1).
 */
export function OAuthProviderButtons({
  providers,
  githubTestId = 'sign-in-github-btn',
  googleTestId = 'sign-in-google-btn',
  returnTo = null,
}: OAuthProviderButtonsProps) {
  const safeReturnTo = returnTo && isSafeRelativeReturnTo(returnTo) ? returnTo : null;
  const query = safeReturnTo ? `?returnTo=${encodeURIComponent(safeReturnTo)}` : '';

  return (
    <div className="flex flex-col gap-2">
      {providers.includes('github') && (
        <a
          href={`/auth/github${query}`}
          data-testid={githubTestId}
          className="w-full h-[38px] px-4 rounded-[10px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-90"
          style={{
            background: 'var(--oc-text)',
            color: 'var(--oc-bg)',
          }}
        >
          <GitHubMark />
          <span>Continue with GitHub</span>
        </a>
      )}

      {providers.includes('google') && (
        <a
          href={`/auth/google${query}`}
          data-testid={googleTestId}
          className="w-full h-[38px] px-4 rounded-[10px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-90"
          style={{
            background: 'var(--oc-surface-2)',
            color: 'var(--oc-text)',
            border: '1px solid var(--oc-border-strong)',
          }}
        >
          <GoogleMark />
          <span>Continue with Google</span>
        </a>
      )}
    </div>
  );
}
