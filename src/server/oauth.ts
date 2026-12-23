import { createHash, randomBytes } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { isSafeRelativeReturnTo } from '../shared/return-to.js';
import {
  type AuthMeResponse,
  type OAuthProvider,
  StoreError,
  type WorkspacePlan,
} from '../shared/types.js';
import { isVerifiedAdminUser } from './admin-auth.js';
import { assertWorkspaceRole, getRequestPrincipal } from './auth-middleware.js';
import type { SqliteAuthStore, VerifiedSessionResult } from './auth-store.js';
import { seedGuestStarterBoard } from './guest-starter.js';
import {
  extractClientIp,
  getRequestRemoteAddress,
  rateLimitExceededResponse,
  SlidingWindowRateLimiter,
} from './rate-limit.js';
import { handleError, readJsonBody } from './routes/context.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import type { CanvasStore } from './store/canvas-store.js';
import { getUserActiveProExpiresAt } from './team-access-store.js';
import { resolveWorkspaceLimits } from './workspace-quota.js';

export { isSafeRelativeReturnTo };

export const OAUTH_STATE_COOKIE_NAME = 'oc_oauth_state';
export const SESSION_COOKIE_NAME = 'oc_session';
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

export interface GitHubOAuthEndpoints {
  authorizeUrl: string;
  tokenUrl: string;
  userUrl: string;
  emailsUrl: string;
}

export interface GoogleOAuthEndpoints {
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
}

export interface OAuthEndpointsConfig {
  github?: GitHubOAuthEndpoints;
  google?: GoogleOAuthEndpoints;
}

const DEFAULT_GITHUB_ENDPOINTS: GitHubOAuthEndpoints = {
  authorizeUrl: 'https://github.com/login/oauth/authorize',
  tokenUrl: 'https://github.com/login/oauth/access_token',
  userUrl: 'https://api.github.com/user',
  emailsUrl: 'https://api.github.com/user/emails',
};

const DEFAULT_GOOGLE_ENDPOINTS: GoogleOAuthEndpoints = {
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  userinfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
};

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
}

export function computePkceChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url');
}

export function generatePkcePair(): PkcePair {
  // 32 random bytes -> 43 base64url chars (RFC 7636 requires 43-128 chars).
  const codeVerifier = randomBytes(32).toString('base64url');
  return {
    codeVerifier,
    codeChallenge: computePkceChallenge(codeVerifier),
    codeChallengeMethod: 'S256',
  };
}

export function hashOpaqueToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function normalizeEmail(email: string | null | undefined): string | null {
  if (typeof email !== 'string') {
    return null;
  }
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export function isNoreplyEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized?.endsWith('@users.noreply.github.com') ?? false;
}

export function isLinkableVerifiedEmail(
  email: string | null | undefined,
  emailVerified: boolean,
): boolean {
  if (!emailVerified) {
    return false;
  }
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  return !isNoreplyEmail(normalized);
}

export function isEmailAllowed(
  email: string | null | undefined,
  emailVerified: boolean,
  allowedEmails: ReadonlySet<string> | null,
): boolean {
  if (allowedEmails === null) {
    return true;
  }
  if (!emailVerified) {
    return false;
  }
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  return allowedEmails.has(normalized);
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (name.length > 0) {
      cookies[name] = value;
    }
  }
  return cookies;
}

export function buildCookieHeader(
  name: string,
  value: string,
  options: {
    path: string;
    maxAgeSec: number;
    secure: boolean;
  },
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAgeSec}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearCookieHeader(
  name: string,
  options: { path: string; secure: boolean },
): string {
  return buildCookieHeader(name, '', {
    path: options.path,
    maxAgeSec: 0,
    secure: options.secure,
  });
}

function isProviderParam(value: string): value is OAuthProvider {
  return value === 'github' || value === 'google';
}

function isHttpsPublicOrigin(runtimeConfig: ServerRuntimeConfig): boolean {
  return runtimeConfig.publicOrigin?.startsWith('https://') ?? false;
}

function buildRedirectUri(runtimeConfig: ServerRuntimeConfig, provider: OAuthProvider): string {
  return `${runtimeConfig.publicOrigin ?? ''}/auth/${provider}/callback`;
}

function authErrorRedirect(
  c: Context,
  code: string,
  secureCookie: boolean,
  clearStateCookie = false,
): Response {
  if (clearStateCookie) {
    c.header(
      'Set-Cookie',
      clearCookieHeader(OAUTH_STATE_COOKIE_NAME, { path: '/auth', secure: secureCookie }),
      { append: true },
    );
  }
  return c.redirect(`/?authError=${encodeURIComponent(code)}`, 302);
}

interface NormalizedOAuthProfile {
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
}

async function exchangeOAuthCode(options: {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: options.clientId,
    client_secret: options.clientSecret,
    code: options.code,
    redirect_uri: options.redirectUri,
    code_verifier: options.codeVerifier,
  });

  const res = await fetch(options.tokenUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`OAuth token exchange failed with status ${res.status}`);
  }
  const payload = (await res.json()) as { access_token?: string; error?: string };
  if (!payload.access_token) {
    throw new Error(payload.error ?? 'Missing access_token in OAuth token response');
  }
  return payload.access_token;
}

async function fetchGitHubProfile(
  accessToken: string,
  endpoints: GitHubOAuthEndpoints,
): Promise<NormalizedOAuthProfile> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'open-canvas',
  };
  const userRes = await fetch(endpoints.userUrl, { headers });
  if (!userRes.ok) {
    throw new Error(`GitHub user fetch failed with status ${userRes.status}`);
  }
  const user = (await userRes.json()) as {
    id: number | string;
    login?: string;
    name?: string | null;
    email?: string | null;
    avatar_url?: string | null;
  };

  let email: string | null = null;
  let emailVerified = false;
  const emailsRes = await fetch(endpoints.emailsUrl, { headers });
  if (emailsRes.ok) {
    const emails = (await emailsRes.json()) as Array<{
      email?: string;
      primary?: boolean;
      verified?: boolean;
    }>;
    if (Array.isArray(emails)) {
      const primaryVerified = emails.find((e) => e.primary && e.verified && e.email);
      const anyVerified = emails.find((e) => e.verified && e.email);
      const primaryAny = emails.find((e) => e.primary && e.email);
      const chosen = primaryVerified ?? anyVerified ?? primaryAny;
      if (chosen?.email) {
        email = normalizeEmail(chosen.email);
        emailVerified = chosen.verified === true;
      }
    }
  }
  if (!email && user.email) {
    email = normalizeEmail(user.email);
  }

  return {
    providerUserId: String(user.id),
    email,
    emailVerified,
    name: (user.name ?? user.login ?? 'GitHub User').trim() || 'GitHub User',
    avatarUrl: user.avatar_url ?? null,
  };
}

async function fetchGoogleProfile(
  accessToken: string,
  endpoints: GoogleOAuthEndpoints,
): Promise<NormalizedOAuthProfile> {
  const res = await fetch(endpoints.userinfoUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Google userinfo fetch failed with status ${res.status}`);
  }
  const user = (await res.json()) as {
    sub: string;
    email?: string | null;
    email_verified?: boolean;
    name?: string | null;
    picture?: string | null;
  };
  return {
    providerUserId: String(user.sub),
    email: normalizeEmail(user.email),
    emailVerified: user.email_verified === true,
    name: (user.name ?? user.email ?? 'Google User').trim() || 'Google User',
    avatarUrl: user.picture ?? null,
  };
}

export interface MountAuthRoutesDeps {
  runtimeConfig: ServerRuntimeConfig;
  authStore?: SqliteAuthStore;
  store?: CanvasStore;
  guestIpLimiter?: SlidingWindowRateLimiter;
  seedGuestBoard?: (store: CanvasStore, workspaceId: string) => Promise<unknown>;
  oauthEndpoints?: OAuthEndpointsConfig;
  onSessionRevoked?: (sessionId: string) => void;
}

function authMePayload(
  authStore: SqliteAuthStore,
  runtimeConfig: ServerRuntimeConfig,
  verified: VerifiedSessionResult,
): AuthMeResponse {
  const limits = resolveWorkspaceLimits(
    runtimeConfig,
    verified.workspace.kind,
    verified.workspace.plan,
  );
  const usage = authStore.getWorkspaceUsage(verified.user.id, verified.workspace.id, {
    maxBoards: limits.maxBoards,
    maxArtboards: limits.maxArtboards,
    maxAssetBytes: limits.maxAssetBytes,
    maxTokens: limits.maxPats,
  });
  let personalPlan: WorkspacePlan = 'free';
  if (verified.workspace.kind === 'personal') {
    personalPlan = verified.workspace.plan;
  } else if (verified.workspace.kind === 'team') {
    const personal = authStore.getUserPersonalWorkspace(verified.user.id);
    if (personal) {
      personalPlan = authStore.reconcileWorkspacePlan(personal.id, runtimeConfig.plans.proEmails);
    }
  }
  return {
    user: verified.user,
    workspace: verified.workspace,
    usage,
    role: verified.role,
    workspaces: authStore.listUserWorkspaces(verified.user.id),
    isAdmin:
      verified.workspace.kind !== 'guest' &&
      isVerifiedAdminUser(authStore, verified.user.id, runtimeConfig.adminEmails),
    proExpiresAt:
      verified.workspace.kind !== 'guest'
        ? getUserActiveProExpiresAt(authStore, verified.user.id, runtimeConfig.plans.proEmails)
        : null,
    personalPlan,
  };
}

export function mountAuthRoutes(app: Hono, deps: MountAuthRoutesDeps): void {
  const { runtimeConfig, authStore, store, oauthEndpoints, onSessionRevoked } = deps;
  const guestIpLimiter =
    deps.guestIpLimiter ?? new SlidingWindowRateLimiter({ windowMs: 3_600_000 });
  const seedGuestBoard = deps.seedGuestBoard ?? seedGuestStarterBoard;

  if (runtimeConfig.mode !== 'cloud' || !authStore) {
    const notFound = (c: Context) => c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
    app.all('/auth', notFound);
    app.all('/auth/*', notFound);
    app.all('/api/auth', notFound);
    app.all('/api/auth/*', notFound);
    return;
  }

  const secureCookie = isHttpsPublicOrigin(runtimeConfig);
  const githubEndpoints = oauthEndpoints?.github ?? DEFAULT_GITHUB_ENDPOINTS;
  const googleEndpoints = oauthEndpoints?.google ?? DEFAULT_GOOGLE_ENDPOINTS;

  app.get('/auth/:provider', (c) => {
    const rawProvider = c.req.param('provider');
    if (!isProviderParam(rawProvider)) {
      return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
    }
    const creds =
      rawProvider === 'github' ? runtimeConfig.oauth.github : runtimeConfig.oauth.google;
    if (!creds) {
      return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');

    const returnToQuery = c.req.query('returnTo') ?? '';
    authStore.createOAuthState({
      state,
      provider: rawProvider,
      codeVerifier,
      nonce,
      ttlMs: OAUTH_STATE_TTL_MS,
      returnTo: isSafeRelativeReturnTo(returnToQuery) ? returnToQuery : null,
    });

    const redirectUri = buildRedirectUri(runtimeConfig, rawProvider);
    const authorizeUrl = new URL(
      rawProvider === 'github' ? githubEndpoints.authorizeUrl : googleEndpoints.authorizeUrl,
    );
    authorizeUrl.searchParams.set('client_id', creds.clientId);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('state', state);
    authorizeUrl.searchParams.set('code_challenge', codeChallenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set(
      'scope',
      rawProvider === 'github' ? 'read:user user:email' : 'openid email profile',
    );

    c.header(
      'Set-Cookie',
      buildCookieHeader(OAUTH_STATE_COOKIE_NAME, nonce, {
        path: '/auth',
        maxAgeSec: Math.floor(OAUTH_STATE_TTL_MS / 1000),
        secure: secureCookie,
      }),
    );
    return c.redirect(authorizeUrl.toString(), 302);
  });

  app.get('/auth/:provider/callback', async (c) => {
    const rawProvider = c.req.param('provider');
    if (!isProviderParam(rawProvider)) {
      return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
    }
    const creds =
      rawProvider === 'github' ? runtimeConfig.oauth.github : runtimeConfig.oauth.google;
    if (!creds) {
      return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
    }

    const oauthError = c.req.query('error');
    if (oauthError) {
      return authErrorRedirect(c, 'oauth_denied', secureCookie, true);
    }

    const code = c.req.query('code') ?? '';
    const state = c.req.query('state') ?? '';
    const cookies = parseCookieHeader(c.req.header('cookie'));
    const nonce = cookies[OAUTH_STATE_COOKIE_NAME] ?? '';

    if (!code || !state || !nonce) {
      return authErrorRedirect(c, 'invalid_oauth_state', secureCookie, true);
    }

    const consumed = authStore.consumeOAuthState({
      state,
      provider: rawProvider,
      nonce,
    });
    if (!consumed) {
      return authErrorRedirect(c, 'invalid_oauth_state', secureCookie, true);
    }

    try {
      const redirectUri = buildRedirectUri(runtimeConfig, rawProvider);
      const tokenUrl =
        rawProvider === 'github' ? githubEndpoints.tokenUrl : googleEndpoints.tokenUrl;
      const accessToken = await exchangeOAuthCode({
        tokenUrl,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        code,
        redirectUri,
        codeVerifier: consumed.codeVerifier,
      });

      const profile =
        rawProvider === 'github'
          ? await fetchGitHubProfile(accessToken, githubEndpoints)
          : await fetchGoogleProfile(accessToken, googleEndpoints);

      if (
        !isEmailAllowed(profile.email, profile.emailVerified, runtimeConfig.oauth.allowedEmails)
      ) {
        return authErrorRedirect(c, 'email_not_allowed', secureCookie, true);
      }

      const { user, workspace, replacedGuestSessionId } = authStore.upsertOAuthUser({
        provider: rawProvider,
        providerUserId: profile.providerUserId,
        email: profile.email,
        emailVerified: profile.emailVerified,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        guestSessionToken: cookies[SESSION_COOKIE_NAME] || undefined,
      });

      if (replacedGuestSessionId && onSessionRevoked) {
        onSessionRevoked(replacedGuestSessionId);
      }

      authStore.reconcileOwnerWorkspacePlans(user.id, runtimeConfig.plans.proEmails);

      const { token } = authStore.createSession({
        userId: user.id,
        workspaceId: workspace.id,
      });

      c.header(
        'Set-Cookie',
        clearCookieHeader(OAUTH_STATE_COOKIE_NAME, { path: '/auth', secure: secureCookie }),
        { append: true },
      );
      c.header(
        'Set-Cookie',
        buildCookieHeader(SESSION_COOKIE_NAME, token, {
          path: '/',
          maxAgeSec: SESSION_MAX_AGE_SEC,
          secure: secureCookie,
        }),
        { append: true },
      );
      const returnTo =
        consumed.returnTo && isSafeRelativeReturnTo(consumed.returnTo) ? consumed.returnTo : '/';
      return c.redirect(returnTo, 302);
    } catch (err) {
      console.error(
        `[oauth] ${rawProvider} callback failed:`,
        err instanceof Error ? err.message : String(err),
      );
      return authErrorRedirect(c, 'oauth_failed', secureCookie, true);
    }
  });

  app.post('/api/auth/guest', async (c) => {
    if (!runtimeConfig.guest.enabled || !store) {
      return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
    }

    const cookies = parseCookieHeader(c.req.header('cookie'));
    const existingToken = cookies[SESSION_COOKIE_NAME] ?? '';
    const existingVerified = authStore.verifySession(existingToken, {
      proEmails: runtimeConfig.plans.proEmails,
    });
    if (existingVerified) {
      if (existingVerified.refreshed) {
        c.header(
          'Set-Cookie',
          buildCookieHeader(SESSION_COOKIE_NAME, existingToken, {
            path: '/',
            maxAgeSec: SESSION_MAX_AGE_SEC,
            secure: secureCookie,
          }),
        );
      }
      return c.json(authMePayload(authStore, runtimeConfig, existingVerified), 200);
    }

    const clientIp = extractClientIp(getRequestRemoteAddress(c), c.req.header('x-forwarded-for'));
    const rate = guestIpLimiter.consume(
      `guest-create:${clientIp}`,
      runtimeConfig.guest.createsPerIpPerHour,
    );
    if (!rate.allowed) {
      return rateLimitExceededResponse(c, rate.retryAfterSec);
    }

    const guestTtlHours = runtimeConfig.guest.ttlHours;
    const created = authStore.createGuestWorkspace({ ttlHours: guestTtlHours });
    try {
      await seedGuestBoard(store, created.workspace.id);
    } catch {
      authStore.deleteGuestWorkspace(created.workspace.id);
      return c.json({ error: 'Failed to initialize guest workspace', code: 'INTERNAL_ERROR' }, 500);
    }

    c.header(
      'Set-Cookie',
      buildCookieHeader(SESSION_COOKIE_NAME, created.sessionToken, {
        path: '/',
        maxAgeSec: guestTtlHours === null ? SESSION_MAX_AGE_SEC : guestTtlHours * 3600,
        secure: secureCookie,
      }),
    );

    const verified = authStore.verifySession(created.sessionToken, {
      proEmails: runtimeConfig.plans.proEmails,
    });
    if (!verified) {
      return c.json({ error: 'Failed to initialize guest workspace', code: 'INTERNAL_ERROR' }, 500);
    }
    return c.json(authMePayload(authStore, runtimeConfig, verified), 201);
  });

  app.get('/api/auth/me', (c) => {
    const cookies = parseCookieHeader(c.req.header('cookie'));
    const token = cookies[SESSION_COOKIE_NAME] ?? '';
    const verified = authStore.verifySession(token, {
      proEmails: runtimeConfig.plans.proEmails,
    });
    if (!verified) {
      return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
    }
    if (verified.refreshed) {
      c.header(
        'Set-Cookie',
        buildCookieHeader(SESSION_COOKIE_NAME, token, {
          path: '/',
          maxAgeSec: SESSION_MAX_AGE_SEC,
          secure: secureCookie,
        }),
      );
    }
    return c.json(authMePayload(authStore, runtimeConfig, verified));
  });

  app.patch('/api/auth/me', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      if (principal.workspaceKind === 'guest') {
        return c.json({ error: 'Guests cannot update account profile.', code: 'FORBIDDEN' }, 403);
      }
      const body = await readJsonBody<{ name?: unknown }>(c);
      if (typeof body.name !== 'string') {
        throw new StoreError('VALIDATION_ERROR', 'Display name must be a string.');
      }
      const user = authStore.updateUserName(principal.userId, body.name);
      return c.json({ user }, 200);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/auth/logout', (c) => {
    const cookies = parseCookieHeader(c.req.header('cookie'));
    const token = cookies[SESSION_COOKIE_NAME] ?? '';
    const revokedSessionId = authStore.revokeSessionByTokenReturningId(token);
    if (revokedSessionId && onSessionRevoked) {
      onSessionRevoked(revokedSessionId);
    }
    c.header(
      'Set-Cookie',
      clearCookieHeader(SESSION_COOKIE_NAME, { path: '/', secure: secureCookie }),
    );
    return c.json({ ok: true });
  });

  app.get('/api/auth/tokens', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const allMembers = principal.workspaceKind === 'team' && principal.workspaceRole === 'owner';
      return c.json({
        tokens: authStore.listPersonalAccessTokens({
          workspaceId: principal.workspaceId,
          userId: principal.userId,
          allMembers,
        }),
      });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/auth/tokens', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      let body: { label?: unknown };
      try {
        const parsed = (await c.req.json()) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return c.json({ error: 'Invalid JSON body', code: 'VALIDATION_ERROR' }, 400);
        }
        body = parsed as { label?: unknown };
      } catch {
        return c.json({ error: 'Invalid JSON body', code: 'VALIDATION_ERROR' }, 400);
      }

      if (typeof body.label !== 'string') {
        return c.json({ error: 'label must be a non-empty string', code: 'VALIDATION_ERROR' }, 400);
      }

      const { maxPats } = resolveWorkspaceLimits(
        runtimeConfig,
        principal.workspaceKind,
        principal.workspacePlan,
      );
      const created = authStore.createPersonalAccessToken({
        userId: principal.userId,
        workspaceId: principal.workspaceId,
        label: body.label,
        maxTokens: maxPats,
        countMode:
          principal.workspaceKind === 'guest' ? runtimeConfig.guest.patCountMode : 'active',
      });
      return c.json(created, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/auth/tokens/:tokenId', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      assertWorkspaceRole(principal, ['owner', 'editor']);
      const tokenId = c.req.param('tokenId');
      const anyMember = principal.workspaceKind === 'team' && principal.workspaceRole === 'owner';
      const revoked = authStore.revokePersonalAccessToken({
        workspaceId: principal.workspaceId,
        tokenId,
        userId: principal.userId,
        anyMember,
      });
      if (!revoked) {
        return c.json({ error: 'Token not found', code: 'NOT_FOUND' }, 404);
      }
      return c.json({ revoked: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  const authNotFound = (c: Context) => c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
  app.all('/auth', authNotFound);
  app.all('/auth/*', authNotFound);
}
