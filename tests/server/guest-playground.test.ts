import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, AuthMeResponse, Board, Comment, Flow } from '../../src/shared/types.js';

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
      id: 2001,
      login: 'guest-upgrader',
      name: 'Guest Upgrader',
      email: 'upgrader@example.com',
      avatar_url: 'https://avatars.example.com/upgrader.png',
    },
    githubEmails: [{ email: 'upgrader@example.com', primary: true, verified: true }],
    googleUser: {
      sub: 'g-2001',
      email: 'upgrader@example.com',
      email_verified: true,
      name: 'Guest Upgrader Google',
      picture: 'https://lh3.example.com/upgrader.png',
    },
    issuedCodes: new Map(),
  };

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/github/token') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const code = params.get('code') ?? '';
        const codeVerifier = params.get('code_verifier') ?? '';
        const issued = state.issuedCodes.get(code);
        if (
          issued?.provider !== 'github' ||
          computePkceChallenge(codeVerifier) !== issued.codeChallenge
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: `gh-access-${code}`, token_type: 'bearer' }));
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/github/user') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.githubProfile));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/github/emails') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.githubEmails));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/google/token') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const code = params.get('code') ?? '';
        const codeVerifier = params.get('code_verifier') ?? '';
        const issued = state.issuedCodes.get(code);
        if (
          issued?.provider !== 'google' ||
          computePkceChallenge(codeVerifier) !== issued.codeChallenge
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: `google-access-${code}`, token_type: 'Bearer' }));
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/google/userinfo') {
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
    state,
    endpoints: {
      github: {
        authorizeUrl: `${baseUrl}/github/authorize`,
        tokenUrl: `${baseUrl}/github/token`,
        userUrl: `${baseUrl}/github/user`,
        emailsUrl: `${baseUrl}/github/emails`,
      },
      google: {
        authorizeUrl: `${baseUrl}/google/authorize`,
        tokenUrl: `${baseUrl}/google/token`,
        userinfoUrl: `${baseUrl}/google/userinfo`,
      },
    },
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

async function runOAuthFlow(
  port: number,
  idp: Awaited<ReturnType<typeof startMockOAuthIdp>>,
  provider: 'github' | 'google',
  existingCookie?: string,
): Promise<RawResponse> {
  const startRes = await rawRequest(port, {
    method: 'GET',
    path: `/auth/${provider}`,
    headers: { Host: 'app.example.com' },
  });
  expect(startRes.status).toBe(302);
  const location = new URL(String(startRes.headers.location));
  const oauthState = location.searchParams.get('state') ?? '';
  const codeChallenge = location.searchParams.get('code_challenge') ?? '';
  const redirectUri = location.searchParams.get('redirect_uri') ?? '';
  const nonceCookie = extractCookieValue(getSetCookies(startRes.headers), 'oc_oauth_state') ?? '';
  const code = `code-${Math.random().toString(36).slice(2)}`;
  idp.state.issuedCodes.set(code, { provider, codeChallenge, redirectUri });

  const cookieParts = [`oc_oauth_state=${nonceCookie}`];
  if (existingCookie) {
    cookieParts.push(existingCookie);
  }

  return rawRequest(port, {
    method: 'GET',
    path: `/auth/${provider}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(oauthState)}`,
    headers: {
      Host: 'app.example.com',
      Cookie: cookieParts.join('; '),
    },
  });
}

let tempDir = '';
let handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-guest-server-'));
  handles = [];
});

afterEach(async () => {
  await Promise.all(handles.map((h) => h.close()));
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Cloud Guest Playground (AC-1, AC-4, AC-5)', () => {
  it('exposes auth.guestEnabled, enforces Origin/disabled/local/IP-cap/idempotency, seeds starter board, and rolls back partial seed failures (AC-1)', async () => {
    // 1. Local mode: guestEnabled=false and POST /api/auth/guest -> 404
    const localHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(localHandle);

    const localRuntime = await rawRequest(localHandle.port, {
      method: 'GET',
      path: '/api/runtime',
      headers: { Host: `127.0.0.1:${localHandle.port}` },
    });
    expect(JSON.parse(localRuntime.body).auth.guestEnabled).toBe(false);

    const localGuestPost = await rawRequest(localHandle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: {
        Host: `127.0.0.1:${localHandle.port}`,
        Origin: `http://127.0.0.1:${localHandle.port}`,
      },
    });
    expect(localGuestPost.status).toBe(404);

    // 2. Cloud mode with allowlist: guestEnabled=false and POST /api/auth/guest -> 404
    const allowlistHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'allowlist.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
        OPEN_CANVAS_ALLOWED_EMAILS: 'alice@example.com',
      },
    });
    handles.push(allowlistHandle);

    expect(
      JSON.parse(
        (
          await rawRequest(allowlistHandle.port, {
            method: 'GET',
            path: '/api/runtime',
            headers: { Host: 'app.example.com' },
          })
        ).body,
      ).auth.guestEnabled,
    ).toBe(false);

    expect(
      (
        await rawRequest(allowlistHandle.port, {
          method: 'POST',
          path: '/api/auth/guest',
          headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
        })
      ).status,
    ).toBe(404);

    // 3. Public cloud mode (with IP cap=2 for deterministic 429 testing)
    const cloudHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
        OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR: '2',
      },
    });
    handles.push(cloudHandle);

    // Missing or untrusted Origin -> 403
    expect(
      (
        await rawRequest(cloudHandle.port, {
          method: 'POST',
          path: '/api/auth/guest',
          headers: { Host: 'app.example.com' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await rawRequest(cloudHandle.port, {
          method: 'POST',
          path: '/api/auth/guest',
          headers: { Host: 'app.example.com', Origin: 'https://evil.example.com' },
        })
      ).status,
    ).toBe(403);

    // Valid guest creation -> 201 + 24h cookie + seeded starter board
    const createdRes = await rawRequest(cloudHandle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(createdRes.status).toBe(201);
    const setCookies = getSetCookies(createdRes.headers);
    const guestCookie = extractCookieValue(setCookies, 'oc_session');
    expect(guestCookie).toBeTruthy();
    expect(setCookies.join(';')).toContain('Max-Age=86400');

    const me = JSON.parse(createdRes.body) as AuthMeResponse;
    expect(me.workspace.kind).toBe('guest');
    expect(me.workspace.expiresAt).toBeTruthy();
    expect(me.usage).toEqual({
      boards: 1,
      maxBoards: 1,
      maxArtboards: 8,
      assetBytes: 0,
      maxAssetBytes: 0,
      activeTokens: 0,
      maxTokens: 1,
      lifetimeTokensCreated: 0,
    });

    // Verify seeded starter board contents via REST
    const boardsRes = await rawRequest(cloudHandle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(boardsRes.status).toBe(200);
    const { boards } = JSON.parse(boardsRes.body) as { boards: Board[] };
    expect(boards).toHaveLength(1);
    const starterBoard = boards[0]!;
    expect(starterBoard.designMd.length).toBeGreaterThan(20);
    expect(starterBoard.tokensCss).toContain(':root');
    expect(starterBoard.prototypeStartArtboardId).toBeNull();

    const artboardsRes = await rawRequest(cloudHandle.port, {
      method: 'GET',
      path: `/api/boards/${starterBoard.id}/artboards`,
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    const { artboards } = JSON.parse(artboardsRes.body) as { artboards: Artboard[] };
    expect(artboards).toHaveLength(0);

    const flowsRes = await rawRequest(cloudHandle.port, {
      method: 'GET',
      path: `/api/boards/${starterBoard.id}/flows`,
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    const { flows } = JSON.parse(flowsRes.body) as { flows: Flow[] };
    expect(flows).toHaveLength(0);

    const commentsRes = await rawRequest(cloudHandle.port, {
      method: 'GET',
      path: `/api/boards/${starterBoard.id}/comments`,
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    const { comments } = JSON.parse(commentsRes.body) as { comments: Comment[] };
    expect(comments).toHaveLength(0);

    // Idempotent reuse with existing cookie returns 200 and does NOT consume IP bucket
    for (let i = 0; i < 3; i++) {
      const idempotentRes = await rawRequest(cloudHandle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
        },
      });
      expect(idempotentRes.status).toBe(200);
      expect((JSON.parse(idempotentRes.body) as AuthMeResponse).workspace.id).toBe(me.workspace.id);
    }

    // 2nd cookieless creation succeeds (cap=2), 3rd returns 429 + Retry-After
    const secondCreate = await rawRequest(cloudHandle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(secondCreate.status).toBe(201);

    const cappedCreate = await rawRequest(cloudHandle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(cappedCreate.status).toBe(429);
    expect(Number(cappedCreate.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // 4. Partial-seed rollback leaves zero orphaned boards/workspaces
    const rollbackHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'rollback.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      },
      seedGuestBoard: async (store, workspaceId) => {
        await store.createBoard({ name: 'Orphan Candidate', workspaceId });
        throw new Error('simulated seed failure');
      },
    });
    handles.push(rollbackHandle);

    const failedSeed = await rawRequest(rollbackHandle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(failedSeed.status).toBe(500);
    expect(rollbackHandle.authStore.purgeExpiredGuestWorkspaces().purgedWorkspaceIds).toEqual([]);
    const orphanBoards = await rollbackHandle.store.listBoards();
    expect(orphanBoards).toEqual([]);
  });

  it('enforces hard 24h non-sliding TTL across REST, /ws (4401), and sweeper (AC-4)', async () => {
    let nowMs = Date.parse('2026-12-11T00:00:00.000Z');
    const dbPath = join(tempDir, 'ttl.db');
    const authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      },
    });
    handles.push(handle);

    // Create a personal workspace to verify sweeper never deletes it
    const personal = authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-keep',
      email: 'keep@example.com',
      emailVerified: true,
      name: 'Keep',
      avatarUrl: null,
    });
    const personalBoard = await handle.store.createBoard({
      name: 'Personal Board',
      workspaceId: personal.workspace.id,
    });

    const createRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(createRes.status).toBe(201);
    const guestCookie = extractCookieValue(getSetCookies(createRes.headers), 'oc_session')!;
    const guestMe = JSON.parse(createRes.body) as AuthMeResponse;

    // Open live WebSocket as guest
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestCookie}`,
      },
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const wsClosePromise = new Promise<{ code: number }>((resolve) => {
      ws.once('close', (code) => resolve({ code }));
    });

    // Advance 20h: still valid, NO sliding cookie refresh
    nowMs += 20 * 60 * 60 * 1000;
    const me20h = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(me20h.status).toBe(200);
    expect(getSetCookies(me20h.headers)).toEqual([]);
    expect((JSON.parse(me20h.body) as AuthMeResponse).workspace.expiresAt).toBe(
      guestMe.workspace.expiresAt,
    );

    // Advance past 24h: sweeper purges expired guest workspace, closes WS with 4401, and REST rejects with 401
    nowMs += 5 * 60 * 60 * 1000;
    const sweep = handle.guestSweeper!.runSweep();
    expect(sweep.purgedWorkspaceIds).toEqual([guestMe.workspace.id]);
    expect((await wsClosePromise).code).toBe(4401);

    const me25h = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(me25h.status).toBe(401);

    expect(await handle.store.listBoards(guestMe.workspace.id)).toEqual([]);
    expect((await handle.store.listBoards(personal.workspace.id)).map((b) => b.id)).toEqual([
      personalBoard.id,
    ]);
  });

  it('upgrades guest workspace and PAT in-place for new OAuth user, keeps returning users separate, and preserves personal sessions (AC-5)', async () => {
    const idp = await startMockOAuthIdp();
    let nowMs = Date.parse('2026-12-11T00:00:00.000Z');
    const dbPath = join(tempDir, 'oauth-upgrade.db');
    const authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    try {
      const handle = await startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath,
        authStore,
        oauthEndpoints: idp.endpoints,
        env: {
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
          OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
          OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
          OPEN_CANVAS_GOOGLE_CLIENT_ID: 'g-id',
          OPEN_CANVAS_GOOGLE_CLIENT_SECRET: 'g-secret',
        },
      });
      handles.push(handle);

      // 1. Create guest workspace + mint 1st lifetime PAT + open /ws
      const guestRes = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      expect(guestRes.status).toBe(201);
      const guestCookie = extractCookieValue(getSetCookies(guestRes.headers), 'oc_session')!;
      const guestMe = JSON.parse(guestRes.body) as AuthMeResponse;

      const patRes = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/tokens',
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ label: 'Guest MCP' }),
      });
      expect(patRes.status).toBe(201);
      const { token: guestPat } = JSON.parse(patRes.body) as { token: string };

      const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
        },
      });
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      const wsClosePromise = new Promise<{ code: number }>((resolve) => {
        ws.once('close', (code) => resolve({ code }));
      });

      // Cancelled OAuth preserves guest session
      const cancelRes = await rawRequest(handle.port, {
        method: 'GET',
        path: '/auth/github/callback?error=access_denied',
        headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
      });
      expect(cancelRes.status).toBe(302);
      expect(cancelRes.headers.location).toBe('/?authError=oauth_denied');
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
          })
        ).status,
      ).toBe(200);

      // 2. Brand-new user OAuth callback upgrades guest workspace in-place
      const upgradeRes = await runOAuthFlow(
        handle.port,
        idp,
        'github',
        `oc_session=${guestCookie}`,
      );
      expect(upgradeRes.status).toBe(302);
      expect(upgradeRes.headers.location).toBe('/');
      const personalCookie = extractCookieValue(getSetCookies(upgradeRes.headers), 'oc_session')!;
      expect(personalCookie).toBeTruthy();
      expect(personalCookie).not.toBe(guestCookie);

      // Old guest cookie is revoked & its WS closes with 4401
      expect((await wsClosePromise).code).toBe(4401);
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
          })
        ).status,
      ).toBe(401);

      // Upgraded personal session keeps same workspace ID & starter board
      const upgradedMeRes = await rawRequest(handle.port, {
        method: 'GET',
        path: '/api/auth/me',
        headers: { Host: 'app.example.com', Cookie: `oc_session=${personalCookie}` },
      });
      const upgradedMe = JSON.parse(upgradedMeRes.body) as AuthMeResponse;
      expect(upgradedMe.workspace.id).toBe(guestMe.workspace.id);
      expect(upgradedMe.workspace.kind).toBe('personal');
      expect(upgradedMe.workspace.expiresAt).toBeNull();

      // Active PAT stays alive past original 24h TTL
      nowMs += 48 * 60 * 60 * 1000;
      const verifiedPat = authStore.verifyPersonalAccessToken(guestPat);
      expect(verifiedPat?.workspaceId).toBe(guestMe.workspace.id);
      expect(verifiedPat?.workspaceKind).toBe('personal');

      // 3. Second-provider linking while holding personal session NEVER revokes personal session
      const linkRes = await runOAuthFlow(
        handle.port,
        idp,
        'google',
        `oc_session=${personalCookie}`,
      );
      expect(linkRes.status).toBe(302);
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${personalCookie}` },
          })
        ).status,
      ).toBe(200);

      // 4. Returning user with a new guest session signs into existing personal workspace without merging guest board
      const guest2Res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      const guest2Cookie = extractCookieValue(getSetCookies(guest2Res.headers), 'oc_session')!;
      const guest2Me = JSON.parse(guest2Res.body) as AuthMeResponse;

      const returningRes = await runOAuthFlow(
        handle.port,
        idp,
        'github',
        `oc_session=${guest2Cookie}`,
      );
      expect(returningRes.status).toBe(302);
      const returningCookie = extractCookieValue(
        getSetCookies(returningRes.headers),
        'oc_session',
      )!;
      const returningMe = JSON.parse(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${returningCookie}` },
          })
        ).body,
      ) as AuthMeResponse;
      expect(returningMe.workspace.id).toBe(guestMe.workspace.id);
      expect(returningMe.workspace.id).not.toBe(guest2Me.workspace.id);
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${guest2Cookie}` },
          })
        ).status,
      ).toBe(401);
    } finally {
      await idp.close();
    }
  });
});

describe('Cloud Open Guest Mode lifecycle & flip-back safety (AC-2, AC-4)', () => {
  it('sets 30-day Max-Age, enforces 15/IP/hr cap, slides session past 24h across REST/WS/PATs, and rejects after 30d idle (AC-2)', async () => {
    let nowMs = Date.parse('2026-12-12T00:00:00.000Z');
    const dbPath = join(tempDir, 'open-lifecycle.db');
    const authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      },
    });
    handles.push(handle);

    // /api/runtime advertises guestMode: 'open'
    const runtimeRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/runtime',
      headers: { Host: 'app.example.com' },
    });
    expect(runtimeRes.status).toBe(200);
    expect(JSON.parse(runtimeRes.body).auth).toEqual({
      required: true,
      providers: ['github'],
      guestEnabled: true,
      guestMode: 'open',
    });

    // POST /api/auth/guest creates expiresAt: null workspace + 30d Max-Age cookie
    const createRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(createRes.status).toBe(201);
    const createCookies = getSetCookies(createRes.headers);
    const guestCookie = extractCookieValue(createCookies, 'oc_session')!;
    expect(guestCookie).toBeTruthy();
    expect(createCookies.join(';')).toContain('Max-Age=2592000');

    const me = JSON.parse(createRes.body) as AuthMeResponse;
    expect(me.workspace.kind).toBe('guest');
    expect(me.workspace.expiresAt).toBeNull();
    expect(me.usage).toEqual({
      boards: 1,
      maxBoards: 20,
      maxArtboards: 100,
      assetBytes: 0,
      maxAssetBytes: 52_428_800,
      activeTokens: 0,
      maxTokens: 3,
      lifetimeTokensCreated: 0,
    });

    // Default 15/IP/hr creation cap remains enforced in open mode (1 already created above + 14 more = 15, 16th -> 429)
    for (let i = 0; i < 14; i++) {
      const extra = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      expect(extra.status).toBe(201);
    }
    const capped = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(capped.status).toBe(429);
    expect(JSON.parse(capped.body).code).toBe('RATE_LIMITED');
    expect(Number(capped.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // Mint 3 active non-expiring PATs, reject 4th, revoke 1, re-mint 4th
    const mintedIds: string[] = [];
    const mintedTokens: string[] = [];
    for (const label of ['Agent A', 'Agent B', 'Agent C']) {
      const patRes = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/tokens',
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ label }),
      });
      expect(patRes.status).toBe(201);
      const payload = JSON.parse(patRes.body) as {
        token: string;
        summary: { id: string; expiresAt: string | null };
      };
      expect(payload.summary.expiresAt).toBeNull();
      mintedIds.push(payload.summary.id);
      mintedTokens.push(payload.token);
    }

    const fourthBlocked = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestCookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'Agent D' }),
    });
    expect(fourthBlocked.status).toBe(403);
    expect(JSON.parse(fourthBlocked.body).code).toBe('QUOTA_EXCEEDED');

    const revokeRes = await rawRequest(handle.port, {
      method: 'DELETE',
      path: `/api/auth/tokens/${mintedIds[0]}`,
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestCookie}`,
      },
    });
    expect(revokeRes.status).toBe(200);

    const remintedRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestCookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'Agent D Replacement' }),
    });
    expect(remintedRes.status).toBe(201);
    const reminted = JSON.parse(remintedRes.body) as {
      token: string;
      summary: { expiresAt: string | null };
    };
    expect(reminted.summary.expiresAt).toBeNull();

    // Open live WebSocket as open guest
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestCookie}`,
      },
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const receivedEvents: string[] = [];
    ws.on('message', (data) => {
      receivedEvents.push(data.toString('utf8'));
    });
    const wsClosePromise = new Promise<{ code: number }>((resolve) => {
      ws.once('close', (code) => resolve({ code }));
    });

    // Advance 25h (> 24h): GET /api/auth/me stays 200 and slides 30-day cookie
    nowMs += 25 * 60 * 60 * 1000;
    const me25h = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(me25h.status).toBe(200);
    expect(getSetCookies(me25h.headers).join(';')).toContain('Max-Age=2592000');
    expect((JSON.parse(me25h.body) as AuthMeResponse).workspace.expiresAt).toBeNull();

    // Advance another 25h (T=50h): authenticated API middleware also slides cookie & WS stays open
    nowMs += 25 * 60 * 60 * 1000;
    const createBoard50h = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestCookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Second Open Board' }),
    });
    expect(createBoard50h.status).toBe(201);
    expect(getSetCookies(createBoard50h.headers).join(';')).toContain('Max-Age=2592000');

    // Wait briefly for WS broadcast delivery past 24h
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    expect(ws.readyState).toBe(WebSocket.OPEN);
    expect(receivedEvents.some((msg) => msg.includes('board:changed'))).toBe(true);

    // Active PATs still work past 24h
    expect(authStore.verifyPersonalAccessToken(mintedTokens[1]!)?.workspaceId).toBe(
      me.workspace.id,
    );
    expect(authStore.verifyPersonalAccessToken(reminted.token)?.workspaceId).toBe(me.workspace.id);

    // Advance 31d idle without refresh: WS closes with 4401 on next workspace event and REST returns 401
    nowMs += 31 * 24 * 60 * 60 * 1000;
    await handle.store.createBoard({
      name: 'Trigger Idle Expiry Check',
      workspaceId: me.workspace.id,
    });
    expect((await wsClosePromise).code).toBe(4401);

    const meIdleExpired = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(meIdleExpired.status).toBe(401);

    const boardsIdleExpired = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(boardsIdleExpired.status).toBe(401);
  });

  it('preserves open-mode guest workspaces across flip-back to standard mode while purging expired 24h guests (AC-2)', async () => {
    let nowMs = Date.parse('2026-12-13T00:00:00.000Z');
    const dbPath = join(tempDir, 'flip-back.db');

    // 1. Boot in open mode and create a non-expiring guest workspace with 2 boards
    const openAuthStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    const openHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore: openAuthStore,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      },
    });
    handles.push(openHandle);

    const openCreateRes = await rawRequest(openHandle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(openCreateRes.status).toBe(201);
    const openCookie = extractCookieValue(getSetCookies(openCreateRes.headers), 'oc_session')!;
    const openMe = JSON.parse(openCreateRes.body) as AuthMeResponse;
    expect(openMe.workspace.expiresAt).toBeNull();

    const secondBoardRes = await rawRequest(openHandle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${openCookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Open Second Board' }),
    });
    expect(secondBoardRes.status).toBe(201);

    await openHandle.close();
    handles.pop();

    // 2. Restart same DB in standard mode
    const stdAuthStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    const stdHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore: stdAuthStore,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_GUEST_MODE: 'standard',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      },
    });
    handles.push(stdHandle);

    // New visitor in standard mode gets a 24h workspace
    const stdCreateRes = await rawRequest(stdHandle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(stdCreateRes.status).toBe(201);
    expect(getSetCookies(stdCreateRes.headers).join(';')).toContain('Max-Age=86400');
    const stdMe = JSON.parse(stdCreateRes.body) as AuthMeResponse;
    expect(stdMe.workspace.expiresAt).not.toBeNull();

    // Advance 25h and run sweeper: purges expired 24h standard guest, keeps open guest untouched
    nowMs += 25 * 60 * 60 * 1000;
    const sweep = stdHandle.guestSweeper!.runSweep();
    expect(sweep.purgedWorkspaceIds).toEqual([stdMe.workspace.id]);

    // Prior open guest still works, keeps both boards, and now enforces standard quotas on new writes
    const openMeAfterFlip = await rawRequest(stdHandle.port, {
      method: 'GET',
      path: '/api/auth/me',
      headers: { Host: 'app.example.com', Cookie: `oc_session=${openCookie}` },
    });
    expect(openMeAfterFlip.status).toBe(200);
    const flippedMe = JSON.parse(openMeAfterFlip.body) as AuthMeResponse;
    expect(flippedMe.workspace.id).toBe(openMe.workspace.id);
    expect(flippedMe.workspace.expiresAt).toBeNull();
    expect(flippedMe.usage.boards).toBe(2);
    expect(flippedMe.usage.maxBoards).toBe(1);

    const blockedBoardCreate = await rawRequest(stdHandle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${openCookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Should Be Blocked In Standard' }),
    });
    expect(blockedBoardCreate.status).toBe(403);
    expect(JSON.parse(blockedBoardCreate.body).code).toBe('QUOTA_EXCEEDED');
  });

  it('upgrades open-mode guest workspace in-place on first-time OAuth without quota downgrade and keeps returning users separate (AC-4)', async () => {
    const idp = await startMockOAuthIdp();
    let nowMs = Date.parse('2026-12-14T00:00:00.000Z');
    const dbPath = join(tempDir, 'open-oauth-upgrade.db');
    const authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    try {
      const handle = await startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath,
        authStore,
        oauthEndpoints: idp.endpoints,
        env: {
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_GUEST_MODE: 'open',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
          OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
          OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
          OPEN_CANVAS_GOOGLE_CLIENT_ID: 'g-id',
          OPEN_CANVAS_GOOGLE_CLIENT_SECRET: 'g-secret',
        },
      });
      handles.push(handle);

      // 1. Create open guest, add 2nd board, record asset, mint 2 active PATs, open WS
      const guestRes = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      expect(guestRes.status).toBe(201);
      const guestCookie = extractCookieValue(getSetCookies(guestRes.headers), 'oc_session')!;
      const guestMe = JSON.parse(guestRes.body) as AuthMeResponse;
      expect(guestMe.workspace.expiresAt).toBeNull();

      const board2Res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/boards',
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Open Guest Board 2' }),
      });
      expect(board2Res.status).toBe(201);
      authStore.recordWorkspaceAsset(guestMe.workspace.id, 'open-upgrade-asset.png', 4096);

      const pat1Res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/tokens',
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ label: 'Open Agent 1' }),
      });
      expect(pat1Res.status).toBe(201);
      const { token: pat1 } = JSON.parse(pat1Res.body) as { token: string };

      const pat2Res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/tokens',
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ label: 'Open Agent 2' }),
      });
      expect(pat2Res.status).toBe(201);
      const { token: pat2 } = JSON.parse(pat2Res.body) as { token: string };

      const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
        headers: {
          Host: 'app.example.com',
          Origin: 'https://app.example.com',
          Cookie: `oc_session=${guestCookie}`,
        },
      });
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      const wsClosePromise = new Promise<{ code: number }>((resolve) => {
        ws.once('close', (code) => resolve({ code }));
      });

      // Advance 30h (> 24h) before upgrading: open guest is still active
      nowMs += 30 * 60 * 60 * 1000;

      // Brand-new user upgrades open guest workspace in-place
      const upgradeRes = await runOAuthFlow(
        handle.port,
        idp,
        'github',
        `oc_session=${guestCookie}`,
      );
      expect(upgradeRes.status).toBe(302);
      const personalCookie = extractCookieValue(getSetCookies(upgradeRes.headers), 'oc_session')!;
      expect(personalCookie).toBeTruthy();

      expect((await wsClosePromise).code).toBe(4401);
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
          })
        ).status,
      ).toBe(401);

      const upgradedMe = JSON.parse(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${personalCookie}` },
          })
        ).body,
      ) as AuthMeResponse;
      expect(upgradedMe.workspace.id).toBe(guestMe.workspace.id);
      expect(upgradedMe.workspace.kind).toBe('personal');
      expect(upgradedMe.workspace.plan).toBe('free');
      expect(upgradedMe.workspace.expiresAt).toBeNull();
      expect(upgradedMe.usage).toEqual({
        boards: 2,
        maxBoards: 20,
        maxArtboards: 100,
        assetBytes: 4096,
        maxAssetBytes: 157_286_400,
        activeTokens: 2,
        maxTokens: 3,
        lifetimeTokensCreated: 2,
      });

      // Both active PATs stay alive past 48h under upgraded personal workspace
      nowMs += 48 * 60 * 60 * 1000;
      expect(authStore.verifyPersonalAccessToken(pat1)?.workspaceKind).toBe('personal');
      expect(authStore.verifyPersonalAccessToken(pat2)?.workspaceKind).toBe('personal');

      // 2. Returning user with a new open-guest session signs into existing personal workspace without merging guest boards
      const guest2Res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      expect(guest2Res.status).toBe(201);
      const guest2Cookie = extractCookieValue(getSetCookies(guest2Res.headers), 'oc_session')!;
      const guest2Me = JSON.parse(guest2Res.body) as AuthMeResponse;

      const returningRes = await runOAuthFlow(
        handle.port,
        idp,
        'github',
        `oc_session=${guest2Cookie}`,
      );
      expect(returningRes.status).toBe(302);
      const returningCookie = extractCookieValue(
        getSetCookies(returningRes.headers),
        'oc_session',
      )!;
      const returningMe = JSON.parse(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${returningCookie}` },
          })
        ).body,
      ) as AuthMeResponse;
      expect(returningMe.workspace.id).toBe(guestMe.workspace.id);
      expect(returningMe.workspace.id).not.toBe(guest2Me.workspace.id);
      expect(returningMe.usage.boards).toBe(2);
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: { Host: 'app.example.com', Cookie: `oc_session=${guest2Cookie}` },
          })
        ).status,
      ).toBe(401);
    } finally {
      await idp.close();
    }
  });
});
