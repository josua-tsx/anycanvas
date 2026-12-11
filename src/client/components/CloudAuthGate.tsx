import { App } from '../App.js';
import { useAuth } from '../hooks/useAuth.js';
import { useRuntimeConfig } from '../hooks/useRuntimeConfig.js';
import { CloudSignInScreen } from './CloudSignInScreen.js';

export function CloudAuthGate() {
  const { config: runtimeConfig, ready: runtimeConfigReady } = useRuntimeConfig();
  const auth = useAuth(runtimeConfig, runtimeConfigReady);

  if (!runtimeConfigReady || (auth.required && auth.status === 'loading')) {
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
