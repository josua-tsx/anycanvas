import { useState } from 'react';
import { App } from '../App.js';
import { useAuth } from '../hooks/useAuth.js';
import { useRuntimeConfig } from '../hooks/useRuntimeConfig.js';
import { AdminDashboardPage } from './AdminDashboardPage.js';
import { CloudSignInModal } from './CloudSignInModal.js';
import { InviteAcceptScreen } from './InviteAcceptScreen.js';
import { SharedBoardViewer } from './SharedBoardViewer.js';
import { UpgradeProPage } from './UpgradeProPage.js';

const SHARE_PATH_RE = /^\/s\/([A-Za-z0-9_-]+)\/?$/;
const INVITE_PATH_RE = /^\/invite\/([^/]+)\/?$/;
const UPGRADE_PATH_RE = /^\/upgrade\/?$/;
const ADMIN_PATH_RE = /^\/admin\/?$/;

function pathToken(pattern: RegExp): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return pattern.exec(window.location.pathname)?.[1] ?? null;
}

function matchesPath(pattern: RegExp): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return pattern.test(window.location.pathname);
}

export function CloudAuthGate() {
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const shareToken = pathToken(SHARE_PATH_RE);
  const inviteToken = inviteDismissed ? null : pathToken(INVITE_PATH_RE);
  const isUpgradePath = matchesPath(UPGRADE_PATH_RE);
  const isAdminPath = matchesPath(ADMIN_PATH_RE);
  const allowGuestBootstrap = !inviteToken && !isUpgradePath && !isAdminPath;
  const { config: runtimeConfig, ready: runtimeConfigReady } = useRuntimeConfig();
  const auth = useAuth(runtimeConfig, runtimeConfigReady, !shareToken, allowGuestBootstrap);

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
        Loading AnyCanvas...
      </div>
    );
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

  if (auth.required && (isUpgradePath || isAdminPath)) {
    const returnTo = isUpgradePath ? '/upgrade' : '/admin';
    if (auth.status === 'unauthenticated' || auth.workspace?.kind === 'guest') {
      const subtitle = isUpgradePath
        ? 'Sign in with GitHub or Google to upgrade your workspace to Pro.'
        : 'Sign in with an authorized admin account to continue.';
      return (
        <CloudSignInModal
          providers={runtimeConfig.auth?.providers ?? []}
          errorMessage={auth.authNotice}
          returnTo={returnTo}
          subtitle={subtitle}
        />
      );
    }

    if (isUpgradePath) {
      return (
        <UpgradeProPage
          auth={auth}
          onBackToStudio={() => {
            window.location.href = '/';
          }}
        />
      );
    }

    if (isAdminPath) {
      return (
        <AdminDashboardPage
          auth={auth}
          onBackToWorkspace={() => {
            window.location.href = '/';
          }}
        />
      );
    }
  }

  if (auth.required && auth.status === 'unauthenticated') {
    return (
      <CloudSignInModal
        providers={runtimeConfig.auth?.providers ?? []}
        errorMessage={auth.authNotice}
      />
    );
  }

  return <App key={auth.user?.id ?? 'local'} runtimeConfig={runtimeConfig} auth={auth} />;
}
