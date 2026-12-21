import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { ConfigError } from '../../src/server/runtime-config.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function rawRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<RawResponse> {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path,
        method: options.method,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolvePromise({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

function getSetCookies(headers: Record<string, string | string[] | undefined>): string[] {
  const raw = headers['set-cookie'];
  if (!raw) {
    return [];
  }
  return Array.isArray(raw) ? raw : [raw];
}

function extractCookieValue(setCookies: string[], name: string): string | null {
  for (const cookie of setCookies) {
    const firstSegment = cookie.split(';')[0] ?? '';
    const eqIndex = firstSegment.indexOf('=');
    if (eqIndex > 0 && firstSegment.slice(0, eqIndex).trim() === name) {
      return firstSegment.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

interface MockIdpState {
  githubProfile: {
    id: number;
    login: string;
    name: string;
    email: string | null;
    avatar_url: string | null;
  };
  githubEmails: Array<{ email: string; primary: boolean; verified: boolean }>;
  googleUser: {
    sub: string;
    email: string | null;
    email_verified: boolean;
    name: string;
    picture: string | null;
  };
  issuedCodes: Map<
    string,
    { provider: 'github' | 'google'; codeChallenge: string; redirectUri: string }
  >;
}

async function startMockOAuthIdp(): Promise<{
  baseUrl: string;
  endpoints: OAuthEndpointsConfig;
  state: MockIdpState;
  close: () => Promise<void>;
}> {
  const state: MockIdpState = {
    githubProfile: {
      id: 1001,
      login: 'alice-gh',
      name: 'Alice Dev',
      email: 'alice@example.com',
      avatar_url: 'https://avatars.example.com/alice.png',
    },
    githubEmails: [{ email: 'alice@example.com', primary: true, verified: true }],
    googleUser: {
      sub: 'google-sub-1001',
      email: 'alice@example.com',
      email_verified: true,
      name: 'Alice Google',
      picture: 'https://lh3.example.com/alice.png',
    },
    issuedCodes: new Map(),
  };

  let codeSeq = 0;

  const server: Server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();

    if (
      method === 'POST' &&
      (reqUrl.pathname === '/github/token' || reqUrl.pathname === '/google/token')
    ) {
      const provider = reqUrl.pathname.startsWith('/github') ? 'github' : 'google';
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const grantType = params.get('grant_type') ?? '';
        const code = params.get('code') ?? '';
        const verifier = params.get('code_verifier') ?? '';
        const redirectUri = params.get('redirect_uri') ?? '';
        const clientId = params.get('client_id') ?? '';
        const clientSecret = params.get('client_secret') ?? '';

        const expectedId = provider === 'github' ? 'gh-client-id' : 'google-client-id';
        const expectedSecret = provider === 'github' ? 'gh-client-secret' : 'google-client-secret';
        const issued = state.issuedCodes.get(code);

        if (provider === 'google' && grantType !== 'authorization_code') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unsupported_grant_type' }));
          return;
        }

        if (
          !issued ||
          issued.provider !== provider ||
          clientId !== expectedId ||
          clientSecret !== expectedSecret ||
          issued.redirectUri !== redirectUri ||
          computePkceChallenge(verifier) !== issued.codeChallenge
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }

        state.issuedCodes.delete(code);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: `${provider}-token-${++codeSeq}` }));
      });
      return;
    }

    if (method === 'GET' && reqUrl.pathname === '/github/user') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.githubProfile));
      return;
    }

    if (method === 'GET' && reqUrl.pathname === '/github/user/emails') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.githubEmails));
      return;
    }

    if (method === 'GET' && reqUrl.pathname === '/google/userinfo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.googleUser));
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    endpoints: {
      github: {
        authorizeUrl: `${baseUrl}/github/authorize`,
        tokenUrl: `${baseUrl}/github/token`,
        userUrl: `${baseUrl}/github/user`,
        emailsUrl: `${baseUrl}/github/user/emails`,
      },
      google: {
        authorizeUrl: `${baseUrl}/google/authorize`,
        tokenUrl: `${baseUrl}/google/token`,
        userinfoUrl: `${baseUrl}/google/userinfo`,
      },
    },
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

let tempDir = '';
const handles: CanvasServerHandle[] = [];
const cleanups: Array<() => Promise<void>> = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-oauth-int-'));
});

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) {
      await h.close();
    }
  }
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) {
      await fn();
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

async function completeOAuthLogin(options: {
  appPort: number;
  hostHeader: string;
  provider: 'github' | 'google';
  idp: Awaited<ReturnType<typeof startMockOAuthIdp>>;
  startPath?: string;
}): Promise<RawResponse> {
  const startRes = await rawRequest(options.appPort, {
    method: 'GET',
    path: options.startPath ?? `/auth/${options.provider}`,
    headers: { Host: options.hostHeader },
  });
  expect(startRes.status).toBe(302);

  const location = new URL(String(startRes.headers.location));
  const stateParam = location.searchParams.get('state') ?? '';
  const codeChallenge = location.searchParams.get('code_challenge') ?? '';
  const redirectUri = location.searchParams.get('redirect_uri') ?? '';
  const stateCookie = extractCookieValue(getSetCookies(startRes.headers), 'oc_oauth_state');
  expect(stateCookie).toBeTruthy();

  const code = `code-${options.provider}-${Date.now()}-${Math.random()}`;
  options.idp.state.issuedCodes.set(code, {
    provider: options.provider,
    codeChallenge,
    redirectUri,
  });

  return rawRequest(options.appPort, {
    method: 'GET',
    path: `/auth/${options.provider}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(stateParam)}`,
    headers: {
      Host: options.hostHeader,
      Cookie: `oc_oauth_state=${stateCookie}`,
      'Sec-Fetch-Site': 'cross-site',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Dest': 'document',
    },
  });
}

describe('OAuth PKCE & Session HTTP Integration (AC-1, AC-2)', () => {
  it('returns 404 on /auth/* and /api/auth/* in local mode', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(handle);

    const host = `127.0.0.1:${handle.port}`;
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/auth/github',
          headers: { Host: host },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/auth/unknown',
          headers: { Host: host },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/api/auth/me',
          headers: { Host: host },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: '/api/auth/logout',
          headers: { Host: host, Origin: `http://${host}` },
        })
      ).status,
    ).toBe(404);
  });

  it('rejects cloud startup with zero OAuth providers or half-configured pairs', async () => {
    await expect(
      startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath: join(tempDir, 'no-oauth.db'),
        env: {
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        },
      }),
    ).rejects.toBeInstanceOf(ConfigError);

    await expect(
      startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath: join(tempDir, 'half-oauth.db'),
        env: {
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
          OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-only',
        },
      }),
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it('completes GitHub & Google PKCE flows, sets Secure cookies on https, links verified emails, and revokes on logout', async () => {
    const idp = await startMockOAuthIdp();
    cleanups.push(idp.close);

    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      oauthEndpoints: idp.endpoints,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-client-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-client-secret',
        OPEN_CANVAS_GOOGLE_CLIENT_ID: 'google-client-id',
        OPEN_CANVAS_GOOGLE_CLIENT_SECRET: 'google-client-secret',
      },
    });
    handles.push(handle);

    const runtimeRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/runtime',
      headers: { Host: 'app.example.com' },
    });
    expect(runtimeRes.status).toBe(200);
    expect(JSON.parse(runtimeRes.body).auth).toEqual({
      required: true,
      providers: ['github', 'google'],
      guestEnabled: true,
      guestMode: 'standard',
    });

    // Unauthenticated /api/auth/me returns 401
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/api/auth/me',
          headers: { Host: 'app.example.com' },
        })
      ).status,
    ).toBe(401);

    // Unknown /auth/* returns 404 (not 200 index.html)
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/auth/unknown',
          headers: { Host: 'app.example.com' },
        })
      ).status,
    ).toBe(404);

    // Start GitHub PKCE
    const startGh = await rawRequest(handle.port, {
      method: 'GET',
      path: '/auth/github',
      headers: { Host: 'app.example.com' },
    });
    expect(startGh.status).toBe(302);
    const ghAuthUrl = new URL(String(startGh.headers.location));
    expect(ghAuthUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(ghAuthUrl.searchParams.get('redirect_uri')).toBe(
      'https://app.example.com/auth/github/callback',
    );
    const startSetCookies = getSetCookies(startGh.headers);
    expect(
      startSetCookies.some(
        (c) => c.includes('oc_oauth_state=') && c.includes('Secure') && c.includes('HttpOnly'),
      ),
    ).toBe(true);

    // Complete GitHub callback with cross-site headers
    const ghCallback = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
    });
    expect(ghCallback.status).toBe(302);
    expect(ghCallback.headers.location).toBe('/');
    const cbCookies = getSetCookies(ghCallback.headers);
    const sessionToken = extractCookieValue(cbCookies, 'oc_session');
    expect(sessionToken).toBeTruthy();
    expect(
      cbCookies.some(
        (c) => c.includes('oc_session=') && c.includes('Secure') && c.includes('HttpOnly'),
      ),
    ).toBe(true);
    expect(cbCookies.some((c) => c.includes('oc_oauth_state=;') || c.includes('Max-Age=0'))).toBe(
      true,
    );

    // /api/auth/me succeeds
    const meGh = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: {
        Host: 'app.example.com',
        Cookie: `oc_session=${sessionToken}`,
      },
    });
    expect(meGh.status).toBe(200);
    const meGhJson = JSON.parse(meGh.body);
    expect(meGhJson.user.email).toBe('alice@example.com');

    // Second provider (Google) with matching verified email links to same user & workspace
    const googleCallback = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'google',
      idp,
    });
    expect(googleCallback.status).toBe(302);
    const googleSession = extractCookieValue(getSetCookies(googleCallback.headers), 'oc_session');
    const meGoogle = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: {
        Host: 'app.example.com',
        Cookie: `oc_session=${googleSession}`,
      },
    });
    const meGoogleJson = JSON.parse(meGoogle.body);
    expect(meGoogleJson.user.id).toBe(meGhJson.user.id);
    expect(meGoogleJson.workspace.id).toBe(meGhJson.workspace.id);

    // Google with unverified email does NOT merge
    idp.state.googleUser = {
      sub: 'google-sub-unverified',
      email: 'alice@example.com',
      email_verified: false,
      name: 'Unverified Alice',
      picture: null,
    };
    const unverifiedCb = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'google',
      idp,
    });
    const unverifiedSession = extractCookieValue(getSetCookies(unverifiedCb.headers), 'oc_session');
    const meUnverified = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: {
        Host: 'app.example.com',
        Cookie: `oc_session=${unverifiedSession}`,
      },
    });
    expect(JSON.parse(meUnverified.body).user.id).not.toBe(meGhJson.user.id);

    // Logout revokes session & clears cookie
    const logoutRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${sessionToken}`,
      },
    });
    expect(logoutRes.status).toBe(200);
    expect(
      getSetCookies(logoutRes.headers).some(
        (c) => c.includes('oc_session=') && c.includes('Max-Age=0'),
      ),
    ).toBe(true);

    const meAfterLogout = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: {
        Host: 'app.example.com',
        Cookie: `oc_session=${sessionToken}`,
      },
    });
    expect(meAfterLogout.status).toBe(401);
  });

  it('omits Secure cookie flag when publicOrigin is http://', async () => {
    const idp = await startMockOAuthIdp();
    cleanups.push(idp.close);

    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'http-cloud.db'),
      oauthEndpoints: idp.endpoints,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'http://app.local:4321',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-client-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-client-secret',
      },
    });
    handles.push(handle);

    const startRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/auth/github',
      headers: { Host: 'app.local:4321' },
    });
    expect(startRes.status).toBe(302);
    expect(getSetCookies(startRes.headers).some((c) => c.includes('Secure'))).toBe(false);

    const cbRes = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.local:4321',
      provider: 'github',
      idp,
    });
    expect(cbRes.status).toBe(302);
    expect(getSetCookies(cbRes.headers).some((c) => c.includes('Secure'))).toBe(false);
  });

  it('rejects replayed, tampered, and non-allowlisted callbacks cleanly without creating rows', async () => {
    const idp = await startMockOAuthIdp();
    cleanups.push(idp.close);

    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'allowlist.db'),
      oauthEndpoints: idp.endpoints,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-client-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-client-secret',
        OPEN_CANVAS_ALLOWED_EMAILS: 'allowed@example.com',
      },
    });
    handles.push(handle);

    // Start OAuth and capture state + cookie
    const startRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/auth/github',
      headers: { Host: 'app.example.com' },
    });
    const authUrl = new URL(String(startRes.headers.location));
    const stateParam = authUrl.searchParams.get('state') ?? '';
    const stateCookie = extractCookieValue(getSetCookies(startRes.headers), 'oc_oauth_state') ?? '';

    // Tampered state
    const tampered = await rawRequest(handle.port, {
      method: 'GET',
      path: `/auth/github/callback?code=abc&state=tampered-state`,
      headers: {
        Host: 'app.example.com',
        Cookie: `oc_oauth_state=${stateCookie}`,
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      },
    });
    expect(tampered.status).toBe(302);
    expect(tampered.headers.location).toContain('/?authError=');

    // Mismatched nonce cookie consumes state and rejects
    const badCookie = await rawRequest(handle.port, {
      method: 'GET',
      path: `/auth/github/callback?code=abc&state=${encodeURIComponent(stateParam)}`,
      headers: {
        Host: 'app.example.com',
        Cookie: `oc_oauth_state=wrong-nonce`,
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      },
    });
    expect(badCookie.status).toBe(302);
    expect(badCookie.headers.location).toContain('/?authError=');

    // Replay of consumed state rejects
    const replay = await rawRequest(handle.port, {
      method: 'GET',
      path: `/auth/github/callback?code=abc&state=${encodeURIComponent(stateParam)}`,
      headers: {
        Host: 'app.example.com',
        Cookie: `oc_oauth_state=${stateCookie}`,
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      },
    });
    expect(replay.status).toBe(302);
    expect(replay.headers.location).toContain('/?authError=');

    // Non-allowlisted email rejects
    idp.state.githubEmails = [{ email: 'intruder@example.com', primary: true, verified: true }];
    const disallowed = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
    });
    expect(disallowed.status).toBe(302);
    expect(disallowed.headers.location).toBe('/?authError=email_not_allowed');
    expect(extractCookieValue(getSetCookies(disallowed.headers), 'oc_session')).toBeNull();

    // Allowlisted but unverified email rejects
    idp.state.githubEmails = [{ email: 'allowed@example.com', primary: true, verified: false }];
    const unverifiedAllowlisted = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
    });
    expect(unverifiedAllowlisted.status).toBe(302);
    expect(unverifiedAllowlisted.headers.location).toBe('/?authError=email_not_allowed');

    // Allowlisted & verified succeeds
    idp.state.githubEmails = [{ email: 'allowed@example.com', primary: true, verified: true }];
    const allowedCb = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
    });
    expect(allowedCb.status).toBe(302);
    expect(allowedCb.headers.location).toBe('/');
    expect(extractCookieValue(getSetCookies(allowedCb.headers), 'oc_session')).toBeTruthy();
  });

  it('returns OAuth visitors only to a safe relative returnTo path', async () => {
    const idp = await startMockOAuthIdp();
    cleanups.push(idp.close);
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'return-to.db'),
      oauthEndpoints: idp.endpoints,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-client-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-client-secret',
      },
    });
    handles.push(handle);

    const safe = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
      startPath: `/auth/github?returnTo=${encodeURIComponent('/invite/tok-1')}`,
    });
    expect(safe.status).toBe(302);
    expect(safe.headers.location).toBe('/invite/tok-1');

    idp.state.githubProfile = {
      ...idp.state.githubProfile,
      id: 99,
      login: 'other',
      email: 'other@example.com',
    };
    const unsafe = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
      startPath: `/auth/github?returnTo=${encodeURIComponent('//evil.com')}`,
    });
    expect(unsafe.status).toBe(302);
    expect(unsafe.headers.location).toBe('/');
  });

  it('updates display name via PATCH /api/auth/me, validates inputs, rejects guests/local, and preserves across OAuth re-login (AC-3)', async () => {
    // Local mode -> 404
    const localHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local-patch-me.db'),
    });
    handles.push(localHandle);
    const localRes = await rawRequest(localHandle.port, {
      method: 'PATCH',
      path: '/api/auth/me',
      headers: {
        Host: `127.0.0.1:${localHandle.port}`,
        Origin: `http://127.0.0.1:${localHandle.port}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Local User' }),
    });
    expect(localRes.status).toBe(404);

    // Cloud mode
    const idp = await startMockOAuthIdp();
    cleanups.push(idp.close);
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud-patch-me.db'),
      oauthEndpoints: idp.endpoints,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-client-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-client-secret',
      },
    });
    handles.push(handle);

    // Unauthenticated -> 401
    const unauth = await rawRequest(handle.port, {
      method: 'PATCH',
      path: '/api/auth/me',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Anon' }),
    });
    expect(unauth.status).toBe(401);

    // Guest -> 403
    const guestRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        'Content-Type': 'application/json',
      },
    });
    expect(guestRes.status).toBe(201);
    const guestToken = extractCookieValue(getSetCookies(guestRes.headers), 'oc_session') ?? '';
    const guestPatch = await rawRequest(handle.port, {
      method: 'PATCH',
      path: '/api/auth/me',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Guest Rename' }),
    });
    expect(guestPatch.status).toBe(403);

    // Signed-in user via OAuth
    const loginRes = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
    });
    expect(loginRes.status).toBe(302);
    const sessionToken = extractCookieValue(getSetCookies(loginRes.headers), 'oc_session') ?? '';
    const authHeaders = {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: `oc_session=${sessionToken}`,
      'Content-Type': 'application/json',
    };

    // Validation failures -> 400
    const badJson = await rawRequest(handle.port, {
      method: 'PATCH',
      path: '/api/auth/me',
      headers: authHeaders,
      body: '{bad',
    });
    expect(badJson.status).toBe(400);

    for (const payload of [
      { name: 123 },
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(29) },
      { name: 'Bad\nName' },
    ]) {
      const bad = await rawRequest(handle.port, {
        method: 'PATCH',
        path: '/api/auth/me',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      expect(bad.status).toBe(400);
    }

    // Valid update -> 200 { user }
    const updated = await rawRequest(handle.port, {
      method: 'PATCH',
      path: '/api/auth/me',
      headers: authHeaders,
      body: JSON.stringify({ name: '  Ada Lovelace  ' }),
    });
    expect(updated.status).toBe(200);
    expect(JSON.parse(updated.body).user.name).toBe('Ada Lovelace');

    const me = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${sessionToken}` },
    });
    expect(me.status).toBe(200);
    expect(JSON.parse(me.body).user.name).toBe('Ada Lovelace');

    // Subsequent OAuth re-login with different provider profile name preserves 'Ada Lovelace'
    idp.state.githubProfile = {
      ...idp.state.githubProfile,
      name: 'GitHub Override',
    };
    const relogin = await completeOAuthLogin({
      appPort: handle.port,
      hostHeader: 'app.example.com',
      provider: 'github',
      idp,
    });
    expect(relogin.status).toBe(302);
    const newSessionToken = extractCookieValue(getSetCookies(relogin.headers), 'oc_session') ?? '';
    const meAfterRelogin = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${newSessionToken}` },
    });
    expect(meAfterRelogin.status).toBe(200);
    expect(JSON.parse(meAfterRelogin.body).user.name).toBe('Ada Lovelace');
  });
});
