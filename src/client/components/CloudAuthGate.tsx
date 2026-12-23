import { lazy, Suspense, useState } from 'react';
import { matchSpaRoute } from '../../shared/routes.js';
import { App } from '../App.js';
import { useAuth } from '../hooks/useAuth.js';
import { useRuntimeConfig } from '../hooks/useRuntimeConfig.js';
import { CloudSignInModal } from './CloudSignInModal.js';
import { InviteAcceptScreen } from './InviteAcceptScreen.js';
import { NotFoundPage } from './NotFoundPage.js';
import { SharedBoardViewer } from './SharedBoardViewer.js';
import { UpgradeTeamPage } from './UpgradeTeamPage.js';

const LazyAdminDashboardPage = lazy(() =>
  import('./AdminDashboardPage.js').then((mod) => ({ default: mod.AdminDashboardPage })),
);

function LoadingScreen() {
  return (
    <div
      data-testid="auth-loading"
      className="min-h-screen w-full flex items-center justify-center text-[13px]"
      style={{
        background: 'var(--oc-bg)',
        color: 'var(--oc-text-muted)',
      }}
    >
      Loading AnyCanvas...
    </div>
  );
}

function didServerReturn404(): boolean {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return false;
  }
  const entry = performance.getEntriesByType('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  return entry?.responseStatus === 404;
}

export function CloudAuthGate() {
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const { config: runtimeConfig, ready: runtimeConfigReady } = useRuntimeConfig();
  const pathname = typeof window === 'undefined' ? '/' : window.location.pathname;
  const route = matchSpaRoute(pathname, {
    isCloud: runtimeConfigReady ? runtimeConfig.mode === 'cloud' : true,
  });
  const shareToken = route.kind === 'share' ? (route.token ?? null) : null;
  const inviteToken = route.kind === 'invite' && !inviteDismissed ? (route.token ?? null) : null;
  const isUpgradePath = route.kind === 'upgrade';
  const isAdminPath = route.kind === 'admin';
  const serverReturned404 = didServerReturn404();
  const isNotFoundPath = (runtimeConfigReady && route.kind === 'not-found') || serverReturned404;
  const allowGuestBootstrap =
    runtimeConfigReady && !inviteToken && !isUpgradePath && !isAdminPath && !isNotFoundPath;
  const auth = useAuth(
    runtimeConfig,
    runtimeConfigReady,
    !shareToken && !isNotFoundPath,
    allowGuestBootstrap,
  );

  if (isNotFoundPath) {
    return <NotFoundPage />;
  }

  if (!runtimeConfigReady || (!shareToken && auth.required && auth.status === 'loading')) {
    return <LoadingScreen />;
  }

  if (shareToken) {
    return <SharedBoardViewer token={shareToken} runtimeConfig={runtimeConfig} />;
  }

  if (inviteToken) {
    return (
      <InviteAcceptScreen
        token={inviteToken}
        auth={auth}
        providers={runtimeConfig.auth?.providers ?? []}
        onJoined={async () => {
          window.history.replaceState({}, '', '/boards');
          setInviteDismissed(true);
          await auth.refresh();
        }}
        onGoPersonal={async () => {
          window.history.replaceState({}, '', '/');
          setInviteDismissed(true);
          await auth.refresh();
        }}
      />
    );
  }

  if (isAdminPath) {
    if (
      auth.required &&
      auth.status === 'authenticated' &&
      auth.workspace?.kind !== 'guest' &&
      auth.isAdmin
    ) {
      return (
        <Suspense fallback={<LoadingScreen />}>
          <LazyAdminDashboardPage
            auth={auth}
            onBackToWorkspace={() => {
              window.location.href = '/';
            }}
          />
        </Suspense>
      );
    }
    return <NotFoundPage />;
  }

  if (auth.required && isUpgradePath) {
    if (auth.status === 'unauthenticated' || auth.workspace?.kind === 'guest') {
      return (
        <CloudSignInModal
          providers={runtimeConfig.auth?.providers ?? []}
          errorMessage={auth.authNotice}
          returnTo="/upgrade"
          subtitle="Sign in with GitHub or Google to upgrade your workspace to Team."
        />
      );
    }

    return (
      <UpgradeTeamPage
        auth={auth}
        supportEmail={runtimeConfig.supportEmail ?? null}
        onBackToStudio={() => {
          window.location.href = '/';
        }}
      />
    );
  }

  if (auth.required && auth.status === 'unauthenticated') {
    return (
      <CloudSignInModal
        providers={runtimeConfig.auth?.providers ?? []}
        errorMessage={auth.authNotice}
        canContinueAsGuest={runtimeConfig.auth?.guestEnabled === true && !isUpgradePath}
        continuingAsGuest={auth.continuingAsGuest}
        onContinueAsGuest={() => void auth.continueAsGuest()}
      />
    );
  }

  return <App key={auth.user?.id ?? 'local'} runtimeConfig={runtimeConfig} auth={auth} />;
}
