import { useState } from 'react';
import { App } from '../App.js';
import { useAuth } from '../hooks/useAuth.js';
import { useRuntimeConfig } from '../hooks/useRuntimeConfig.js';
import { CloudSignInScreen } from './CloudSignInScreen.js';
import { InviteAcceptScreen } from './InviteAcceptScreen.js';
import { SharedBoardViewer } from './SharedBoardViewer.js';

const SHARE_PATH_RE = /^\/s\/([A-Za-z0-9_-]+)\/?$/;
const INVITE_PATH_RE = /^\/invite\/([^/]+)\/?$/;

function pathToken(pattern: RegExp): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return pattern.exec(window.location.pathname)?.[1] ?? null;
}

export function CloudAuthGate() {
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const [postInviteHomeOpen, setPostInviteHomeOpen] = useState(false);
  const shareToken = pathToken(SHARE_PATH_RE);
  const inviteToken = inviteDismissed ? null : pathToken(INVITE_PATH_RE);
  const { config: runtimeConfig, ready: runtimeConfigReady } = useRuntimeConfig();
  const auth = useAuth(runtimeConfig, runtimeConfigReady, !shareToken, !inviteToken);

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

  if (inviteToken) {
    return (
      <InviteAcceptScreen
        token={inviteToken}
        auth={auth}
        providers={runtimeConfig.auth?.providers ?? []}
        onJoined={async () => {
          window.history.replaceState({}, '', '/');
          setPostInviteHomeOpen(true);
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

  return (
    <App runtimeConfig={runtimeConfig} auth={auth} initialWorkspaceHomeOpen={postInviteHomeOpen} />
  );
}
