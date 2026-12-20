import type { IncomingMessage } from 'node:http';
import type { Context, MiddlewareHandler } from 'hono';
import {
  LOCAL_WORKSPACE_ID,
  type RuntimeMode,
  StoreError,
  type WorkspacePlan,
  type WorkspaceRole,
} from '../shared/types.js';
import { isVerifiedAdminUser } from './admin-auth.js';
import type { SqliteAuthStore } from './auth-store.js';
import {
  buildCookieHeader,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
} from './oauth.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import type { RuntimeWorkspaceKind } from './workspace-quota.js';

export type AuthKind = 'local' | 'session' | 'pat';

export interface RequestPrincipal {
  mode: RuntimeMode;
  userId: string;
  workspaceId: string;
  workspaceKind: RuntimeWorkspaceKind;
  workspacePlan: WorkspacePlan;
  workspaceRole: WorkspaceRole;
  userName: string | null;
  avatarUrl: string | null;
  authKind: AuthKind;
  sessionId?: string;
  expiresAt?: string;
  tokenId?: string;
}

export const LOCAL_PRINCIPAL: RequestPrincipal = Object.freeze({
  mode: 'local',
  userId: LOCAL_WORKSPACE_ID,
  workspaceId: LOCAL_WORKSPACE_ID,
  workspaceKind: 'local',
  workspacePlan: 'free',
  workspaceRole: 'owner',
  userName: null,
  avatarUrl: null,
  authKind: 'local',
});

const PRINCIPAL_CONTEXT_KEY = 'openCanvasPrincipal';

export function assertWorkspaceRole(
  principal: RequestPrincipal,
  allowedRoles: readonly WorkspaceRole[],
): void {
  if (!allowedRoles.includes(principal.workspaceRole)) {
    throw new StoreError('FORBIDDEN', 'You do not have permission to change this workspace.');
  }
}

export function getRequestPrincipal(c: Context): RequestPrincipal {
  const principal = c.get(PRINCIPAL_CONTEXT_KEY) as RequestPrincipal | undefined;
  return principal ?? LOCAL_PRINCIPAL;
}

const PUBLIC_API_PATHS = new Set([
  '/api/runtime',
  '/api/health',
  '/api/auth/logout',
  '/api/auth/guest',
]);

export function createApiAuthMiddleware(
  runtimeConfig: ServerRuntimeConfig,
  authStore?: SqliteAuthStore,
): MiddlewareHandler {
  const secureCookie = runtimeConfig.publicOrigin?.startsWith('https://') ?? false;

  return async (c, next) => {
    if (runtimeConfig.mode !== 'cloud') {
      c.set(PRINCIPAL_CONTEXT_KEY, LOCAL_PRINCIPAL);
      await next();
      return;
    }

    const method = c.req.method.toUpperCase();
    const isAuthMeRead = method === 'GET' && c.req.path === '/api/auth/me';
    const isInvitePreview = method === 'GET' && /^\/api\/invites\/[^/]+$/.test(c.req.path);
    if (
      PUBLIC_API_PATHS.has(c.req.path) ||
      c.req.path.startsWith('/api/shares/') ||
      isAuthMeRead ||
      isInvitePreview
    ) {
      await next();
      return;
    }

    if (!authStore) {
      return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
    }

    const cookies = parseCookieHeader(c.req.header('cookie'));
    const sessionToken = cookies[SESSION_COOKIE_NAME] ?? '';
    const verified = authStore.verifySession(sessionToken, {
      proEmails: runtimeConfig.plans.proEmails,
    });
    if (!verified) {
      return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
    }

    if (verified.refreshed && verified.workspace.kind !== 'guest') {
      c.header(
        'Set-Cookie',
        buildCookieHeader(SESSION_COOKIE_NAME, sessionToken, {
          path: '/',
          maxAgeSec: SESSION_MAX_AGE_SEC,
          secure: secureCookie,
        }),
      );
    }

    const principal: RequestPrincipal = {
      mode: 'cloud',
      userId: verified.user.id,
      workspaceId: verified.workspace.id,
      workspaceKind: verified.workspace.kind,
      workspacePlan: verified.workspace.plan,
      workspaceRole: verified.role,
      userName: verified.user.name,
      avatarUrl: verified.user.avatarUrl,
      authKind: 'session',
      sessionId: verified.session.id,
      expiresAt: verified.session.expiresAt,
    };
    c.set(PRINCIPAL_CONTEXT_KEY, principal);
    await next();
  };
}

export function isAuthorizedAdminPrincipal(
  runtimeConfig: ServerRuntimeConfig,
  authStore: SqliteAuthStore | undefined,
  principal: RequestPrincipal,
): boolean {
  return (
    runtimeConfig.mode === 'cloud' &&
    Boolean(authStore) &&
    principal.workspaceKind !== 'guest' &&
    isVerifiedAdminUser(authStore!, principal.userId, runtimeConfig.adminEmails)
  );
}

export function createAdminApiMiddleware(
  runtimeConfig: ServerRuntimeConfig,
  authStore?: SqliteAuthStore,
): MiddlewareHandler {
  return async (c, next) => {
    if (!isAuthorizedAdminPrincipal(runtimeConfig, authStore, getRequestPrincipal(c))) {
      return c.text('404 Not Found', 404);
    }
    await next();
  };
}

export type WsAuthResult =
  | { ok: true; principal: RequestPrincipal }
  | { ok: false; status: number; message: string };

export function authenticateWsUpgrade(
  req: IncomingMessage,
  runtimeConfig: ServerRuntimeConfig,
  authStore?: SqliteAuthStore,
): WsAuthResult {
  if (runtimeConfig.mode !== 'cloud') {
    return { ok: true, principal: LOCAL_PRINCIPAL };
  }
  if (!authStore) {
    return { ok: false, status: 401, message: 'Unauthorized' };
  }
  const rawCookie = typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined;
  const cookies = parseCookieHeader(rawCookie);
  const sessionToken = cookies[SESSION_COOKIE_NAME] ?? '';
  const verified = authStore.verifySession(sessionToken, {
    proEmails: runtimeConfig.plans.proEmails,
  });
  if (!verified) {
    return { ok: false, status: 401, message: 'Unauthorized' };
  }
  return {
    ok: true,
    principal: {
      mode: 'cloud',
      userId: verified.user.id,
      workspaceId: verified.workspace.id,
      workspaceKind: verified.workspace.kind,
      workspacePlan: verified.workspace.plan,
      workspaceRole: verified.role,
      userName: verified.user.name,
      avatarUrl: verified.user.avatarUrl,
      authKind: 'session',
      sessionId: verified.session.id,
      expiresAt: verified.session.expiresAt,
    },
  };
}

export type McpAuthResult =
  | { ok: true; principal: RequestPrincipal }
  | { ok: false; status: 401; message: string };

export function authenticateMcpRequest(
  req: Request,
  runtimeConfig: ServerRuntimeConfig,
  authStore?: SqliteAuthStore,
): McpAuthResult {
  if (runtimeConfig.mode !== 'cloud') {
    return { ok: true, principal: LOCAL_PRINCIPAL };
  }
  if (!authStore) {
    return { ok: false, status: 401, message: 'Unauthorized' };
  }
  const authHeader = req.headers.get('authorization')?.trim() ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
  if (!match?.[1]) {
    return { ok: false, status: 401, message: 'Bearer token required' };
  }
  const verified = authStore.verifyPersonalAccessToken(match[1], {
    proEmails: runtimeConfig.plans.proEmails,
  });
  if (!verified) {
    return { ok: false, status: 401, message: 'Invalid or revoked token' };
  }
  return {
    ok: true,
    principal: {
      mode: 'cloud',
      userId: verified.userId,
      workspaceId: verified.workspaceId,
      workspaceKind: verified.workspaceKind,
      workspacePlan: verified.workspacePlan,
      // Source the role from live membership: a PAT minted by an `editor` must not present
      // as `owner` to any future role check reachable from an MCP tool.
      workspaceRole:
        verified.workspaceKind === 'team'
          ? (authStore.getWorkspaceRole(verified.workspaceId, verified.userId) ?? 'viewer')
          : 'owner',
      userName: null,
      avatarUrl: null,
      authKind: 'pat',
      tokenId: verified.tokenId,
    },
  };
}
