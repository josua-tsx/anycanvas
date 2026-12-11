import { App } from '../App.js';
import { useAuth } from '../hooks/useAuth.js';
import { useRuntimeConfig } from '../hooks/useRuntimeConfig.js';
import { CloudSignInScreen } from './CloudSignInScreen.js';
import { SharedBoardViewer } from './SharedBoardViewer.js';

const SHARE_PATH_RE = /^\/s\/([A-Za-z0-9_-]+)\/?$/;

function extractShareTokenFromPathname(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const match = SHARE_PATH_RE.exec(window.location.pathname);
  return match?.[1] ?? null;
}

export function CloudAuthGate() {
  const shareToken = extractShareTokenFromPathname();
  const { config: runtimeConfig, ready: runtimeConfigReady } = useRuntimeConfig();
  const auth = useAuth(runtimeConfig, runtimeConfigReady, !shareToken);

  if (!runtimeConfigReady || (!shareToken && auth.required && auth.status === 'loading')) {
    return (
      <div
        data-testid="auth-loading"
        className="min-h-screen w-full flex items-center justify-center text-[13px]"
        style={{
          background: 'var(--oc-bg)',
          color: 'var(--oc-text-muted)',
        }}
      >
        Loading Open Canvas...
      </div>
    );
  }

  if (shareToken) {
    return <SharedBoardViewer token={shareToken} runtimeConfig={runtimeConfig} />;
  }

  if (auth.required && auth.status === 'unauthenticated') {
    return (
      <CloudSignInScreen
        providers={runtimeConfig.auth?.providers ?? []}
        errorMessage={auth.authNotice}
        guestEnabled={runtimeConfig.auth?.guestEnabled === true}
        onContinueAsGuest={auth.continueAsGuest}
      />
    );
  }

  return <App runtimeConfig={runtimeConfig} auth={auth} />;
}
