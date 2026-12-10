import type { SqliteAuthStore } from '../../src/server/auth-store.js';
import type { OAuthProvider } from '../../src/shared/types.js';

export const CLOUD_TEST_OAUTH_ENV = {
  OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
  OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
} as const;

export interface CloudTestSession {
  user: {
    id: string;
    email: string | null;
    name: string;
  };
  workspace: {
    id: string;
  };
  sessionId: string;
  sessionToken: string;
  cookie: {
    name: 'oc_session';
    value: string;
  };
  cookieHeader: string;
  headers: Record<string, string>;
}

export function createCloudTestSession(
  authStore: SqliteAuthStore,
  options: {
    provider?: OAuthProvider;
    providerUserId?: string;
    email?: string;
    name?: string;
    origin?: string;
    host?: string;
  } = {},
): CloudTestSession {
  const provider = options.provider ?? 'github';
  const providerUserId = options.providerUserId ?? 'test-user';
  const email = options.email ?? `${providerUserId}@example.com`;
  const name = options.name ?? 'Cloud Test User';

  const { user, workspace } = authStore.upsertOAuthUser({
    provider,
    providerUserId,
    email,
    emailVerified: true,
    name,
    avatarUrl: null,
  });
  const session = authStore.createSession({
    userId: user.id,
    workspaceId: workspace.id,
  });

  const cookieHeader = `oc_session=${session.token}`;
  const headers: Record<string, string> = {
    Cookie: cookieHeader,
    'Content-Type': 'application/json',
    ...(options.origin ? { Origin: options.origin } : {}),
    ...(options.host ? { Host: options.host } : {}),
  };

  return {
    user,
    workspace,
    sessionId: session.session.id,
    sessionToken: session.token,
    cookie: {
      name: 'oc_session',
      value: session.token,
    },
    cookieHeader,
    headers,
  };
}
