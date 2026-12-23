import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type {
  AuthMeResponse,
  Board,
  BoardFont,
  BoardReference,
  BoardShare,
} from '../../src/shared/types.js';
import { CLOUD_TEST_OAUTH_ENV } from '../helpers/cloud-auth.js';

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
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function extractCookieValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | null {
  for (const cookie of getSetCookies(headers)) {
    const first = cookie.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq).trim() === name) {
      return first.slice(eq + 1).trim();
    }
  }
  return null;
}

function restHeaders(cookie: string): Record<string, string> {
  return {
    Host: 'app.example.com',
    Origin: 'https://app.example.com',
    Cookie: `oc_session=${cookie}`,
    'Content-Type': 'application/json',
  };
}

// 1x1 valid PNGs (68 bytes decoded each; distinct colors avoid content-addressed dedupe)
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG_DATA_URL_2 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const TINY_PNG_DATA_URL_3 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC';

// Minimal valid WOFF2 header (16 bytes decoded, magic 'wOF2')
const TINY_WOFF2_DATA_URL = `data:font/woff2;base64,${Buffer.from('wOF2\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00').toString('base64')}`;

interface MockIdpState {
  githubProfile: {
    id: number;
    login: string;
    name: string;
    email: string | null;
    avatar_url: string | null;
  };
  githubEmails: Array<{ email: string; primary: boolean; verified: boolean }>;
  issuedCodes: Map<string, { codeChallenge: string; redirectUri: string }>;
}

async function startMockGithubIdp(): Promise<{
  endpoints: OAuthEndpointsConfig;
  state: MockIdpState;
  close: () => Promise<void>;
}> {
  const state: MockIdpState = {
    githubProfile: {
      id: 4001,
      login: 'open-guest-upgrader',
      name: 'Open Guest Upgrader',
      email: 'open-upgrader@example.com',
      avatar_url: 'https://avatars.example.com/open-upgrader.png',
    },
    githubEmails: [{ email: 'open-upgrader@example.com', primary: true, verified: true }],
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
        if (!issued || computePkceChallenge(codeVerifier) !== issued.codeChallenge) {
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
    if (req.method === 'GET' && url.pathname === '/github/user/emails') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(state.githubEmails));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind mock OAuth server');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    state,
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
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function runGithubOAuthFlow(
  port: number,
  idp: { state: MockIdpState },
  existingCookie?: string,
): Promise<RawResponse> {
  const startHeaders: Record<string, string> = { Host: 'app.example.com' };
  if (existingCookie) startHeaders.Cookie = existingCookie;
  const startRes = await rawRequest(port, {
    method: 'GET',
    path: '/auth/github',
    headers: startHeaders,
  });
  expect(startRes.status).toBe(302);
  const location = new URL(String(startRes.headers.location));
  const oauthState = location.searchParams.get('state')!;
  const codeChallenge = location.searchParams.get('code_challenge')!;
  const redirectUri = location.searchParams.get('redirect_uri')!;
  const code = `code-${Math.random().toString(36).slice(2)}`;
  idp.state.issuedCodes.set(code, { codeChallenge, redirectUri });

  const stateCookie = extractCookieValue(startRes.headers, 'oc_oauth_state')!;
  const cookies = [`oc_oauth_state=${stateCookie}`];
  if (existingCookie) cookies.push(existingCookie);
  return rawRequest(port, {
    method: 'GET',
    path: `/auth/github/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(oauthState)}`,
    headers: {
      Host: 'app.example.com',
      Cookie: cookies.join('; '),
    },
  });
}

let tempDir = '';
let handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-open-guest-rest-'));
  handles = [];
});

afterEach(async () => {
  await Promise.all(handles.map((h) => h.close()));
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Cloud open guest mode — REST quotas, uploads, Free parity, rejections & flip-back (AC-3, AC-4)', () => {
  it('enforces open-mode guest board/artboard quotas (20 boards, 100 artboards across unlimited pages), default 50 MiB ceiling, and 3 active PATs with revoke/re-mint', async () => {
    const dbPath = join(tempDir, 'open-quotas.db');
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const guestRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(guestRes.status).toBe(201);
    const cookie = extractCookieValue(guestRes.headers, 'oc_session')!;
    const headers = restHeaders(cookie);
    const guestMe = JSON.parse(guestRes.body) as AuthMeResponse;

    expect(guestMe.workspace.kind).toBe('guest');
    expect(guestMe.workspace.expiresAt).toBeNull();
    expect(guestMe.usage.maxBoards).toBe(20);
    expect(guestMe.usage.maxArtboards).toBe(100);
    expect(guestMe.usage.maxAssetBytes).toBe(52_428_800);
    expect(guestMe.usage.maxTokens).toBe(3);

    // Boards: starter board (1) + 19 more = 20 succeed; 21st rejects with 403 QUOTA_EXCEEDED
    const starterBoardsRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers,
    });
    const starterBoard = (JSON.parse(starterBoardsRes.body) as { boards: Board[] }).boards[0]!;
    for (let i = 2; i <= 20; i++) {
      const res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/boards',
        headers,
        body: JSON.stringify({ name: `Board ${i}` }),
      });
      expect(res.status).toBe(201);
    }
    const board21 = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers,
      body: JSON.stringify({ name: 'Board 21' }),
    });
    expect(board21.status).toBe(403);
    expect(JSON.parse(board21.body).code).toBe('QUOTA_EXCEEDED');

    // Artboards: 100 succeed on starter board; 101st rejects with 403 QUOTA_EXCEEDED
    const existingAbs = (
      JSON.parse(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: `/api/boards/${starterBoard.id}/artboards`,
            headers,
          })
        ).body,
      ) as { artboards: Array<{ id: string }> }
    ).artboards;
    for (let i = existingAbs.length + 1; i <= 100; i++) {
      const res = await rawRequest(handle.port, {
        method: 'POST',
        path: `/api/boards/${starterBoard.id}/artboards`,
        headers,
        body: JSON.stringify({ title: `Screen ${i}`, html: `<div>Screen ${i}</div>` }),
      });
      expect(res.status).toBe(201);
    }
    const ab101 = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/artboards`,
      headers,
      body: JSON.stringify({ title: 'Screen 101', html: '<div>Screen 101</div>' }),
    });
    expect(ab101.status).toBe(403);
    expect(JSON.parse(ab101.body).code).toBe('QUOTA_EXCEEDED');

    // Pages remain unlimited even after reaching the board's artboard cap,
    // while adding an artboard on the new page still rejects with 403 QUOTA_EXCEEDED
    const newPageRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/pages`,
      headers,
      body: JSON.stringify({ name: 'Overflow Page' }),
    });
    expect(newPageRes.status).toBe(201);
    const newPageId = (JSON.parse(newPageRes.body) as { page: { id: string } }).page.id;
    const abOnNewPage = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/artboards`,
      headers,
      body: JSON.stringify({
        title: 'Screen 101 Page 2',
        html: '<div>Screen 101 Page 2</div>',
        pageId: newPageId,
      }),
    });
    expect(abOnNewPage.status).toBe(403);
    expect(JSON.parse(abOnNewPage.body).code).toBe('QUOTA_EXCEEDED');

    // Active PATs: mint 3 non-expiring PATs, 4th rejected, revoke 1, re-mint succeeds
    const mintedIds: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/tokens',
        headers,
        body: JSON.stringify({ label: `Agent ${i}` }),
      });
      expect(res.status).toBe(201);
      const payload = JSON.parse(res.body) as {
        token: string;
        summary: { id: string; expiresAt: string | null };
      };
      expect(payload.summary.expiresAt).toBeNull();
      mintedIds.push(payload.summary.id);
    }

    const pat4 = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers,
      body: JSON.stringify({ label: 'Agent 4' }),
    });
    expect(pat4.status).toBe(403);
    expect(JSON.parse(pat4.body).code).toBe('QUOTA_EXCEEDED');

    const revokeRes = await rawRequest(handle.port, {
      method: 'DELETE',
      path: `/api/auth/tokens/${mintedIds[0]!}`,
      headers,
    });
    expect(revokeRes.status).toBe(200);

    const patRemint = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers,
      body: JSON.stringify({ label: 'Agent 4 Replacement' }),
    });
    expect(patRemint.status).toBe(201);
    const meAfter = JSON.parse(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/api/auth/me',
          headers,
        })
      ).body,
    ) as AuthMeResponse;
    expect(meAfter.usage.activeTokens).toBe(3);
    expect(meAfter.usage.lifetimeTokensCreated).toBe(4);
  });

  it('allows binary uploads across assets, references, and fonts, refunds quota on delete, and rejects overflow past maxAssetBytes', async () => {
    const dbPath = join(tempDir, 'open-uploads.db');
    const authStore = new SqliteAuthStore(dbPath);
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_GUEST_MAX_ASSET_BYTES: '160',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const guestRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(guestRes.status).toBe(201);
    const cookie = extractCookieValue(guestRes.headers, 'oc_session')!;
    const headers = restHeaders(cookie);
    const guestMe = JSON.parse(guestRes.body) as AuthMeResponse;
    expect(guestMe.usage.maxAssetBytes).toBe(160);

    const starterBoard = (
      JSON.parse(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/boards',
            headers,
          })
        ).body,
      ) as { boards: Board[] }
    ).boards[0]!;

    // 1. POST /api/assets (67 bytes PNG)
    const assetRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers,
      body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
    });
    expect(assetRes.status).toBe(201);
    const bytesAfterAsset = authStore.getWorkspaceAssetBytes(guestMe.workspace.id);
    expect(bytesAfterAsset).toBeGreaterThan(0);

    // 2. POST /api/boards/:boardId/references (distinct binary PNG)
    const refRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/references`,
      headers,
      body: JSON.stringify({
        filename: 'open-ref.png',
        dataUrl: TINY_PNG_DATA_URL_2,
        role: 'inspiration',
      }),
    });
    expect(refRes.status).toBe(201);
    const ref = JSON.parse(refRes.body) as { reference: BoardReference };
    const bytesAfterRef = authStore.getWorkspaceAssetBytes(guestMe.workspace.id);
    expect(bytesAfterRef).toBeGreaterThan(bytesAfterAsset);

    // 3. POST /api/boards/:boardId/fonts (16 bytes WOFF2)
    const fontRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/fonts`,
      headers,
      body: JSON.stringify({
        filename: 'open-font.woff2',
        family: 'OpenSansTest',
        dataUrl: TINY_WOFF2_DATA_URL,
      }),
    });
    expect(fontRes.status).toBe(201);
    const font = JSON.parse(fontRes.body) as { font: BoardFont };
    const bytesAfterFont = authStore.getWorkspaceAssetBytes(guestMe.workspace.id);
    expect(bytesAfterFont).toBeGreaterThan(bytesAfterRef);
    expect(bytesAfterFont).toBeLessThanOrEqual(160);

    // 4. Next distinct PNG upload overflows 160-byte cap -> 403 QUOTA_EXCEEDED
    const overflowRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers,
      body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL_3 }),
    });
    expect(overflowRes.status).toBe(403);
    expect(JSON.parse(overflowRes.body).code).toBe('QUOTA_EXCEEDED');

    // 5. Delete reference and font -> quota refunded immediately
    const delRefRes = await rawRequest(handle.port, {
      method: 'DELETE',
      path: `/api/references/${ref.reference.id}`,
      headers,
    });
    expect(delRefRes.status).toBe(200);
    const bytesAfterRefDel = authStore.getWorkspaceAssetBytes(guestMe.workspace.id);
    expect(bytesAfterRefDel).toBeLessThan(bytesAfterFont);

    const delFontRes = await rawRequest(handle.port, {
      method: 'DELETE',
      path: `/api/fonts/${font.font.id}`,
      headers,
    });
    expect(delFontRes.status).toBe(200);
    const bytesAfterFontDel = authStore.getWorkspaceAssetBytes(guestMe.workspace.id);
    expect(bytesAfterFontDel).toBe(bytesAfterAsset);

    // 6. After refund, another distinct PNG upload fits under 160 bytes again
    const retryAssetRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers,
      body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL_3 }),
    });
    expect(retryAssetRes.status).toBe(201);
  });

  it('allows up to 240 REST writes/min by default in open mode and returns 429 on the 241st write', async () => {
    const dbPath = join(tempDir, 'open-rate-limit.db');
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_GUEST_MODE: 'open',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const guestRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    const cookie = extractCookieValue(guestRes.headers, 'oc_session')!;
    const headers = restHeaders(cookie);
    const boardId = (
      JSON.parse(
        (await rawRequest(handle.port, { method: 'GET', path: '/api/boards', headers })).body,
      ) as { boards: Board[] }
    ).boards[0]!.id;

    // 240 writes in parallel batches to keep test fast while proving >60/min and exact 240 ceiling
    const batchSize = 40;
    for (let start = 1; start <= 240; start += batchSize) {
      const batch = Array.from({ length: batchSize }, (_, offset) =>
        rawRequest(handle.port, {
          method: 'PATCH',
          path: `/api/boards/${boardId}`,
          headers,
          body: JSON.stringify({ name: `Renamed ${start + offset}` }),
        }),
      );
      const responses = await Promise.all(batch);
      for (const res of responses) {
        expect(res.status).toBe(200);
      }
    }

    const write241 = await rawRequest(handle.port, {
      method: 'PATCH',
      path: `/api/boards/${boardId}`,
      headers,
      body: JSON.stringify({ name: 'Renamed 241' }),
    });
    expect(write241.status).toBe(429);
    expect(JSON.parse(write241.body).code).toBe('RATE_LIMITED');
    expect(Number(write241.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('rejects guest-forbidden endpoints (Share links, Teams, invite accept, profile rename) and grants signed-in Free parity + Share links', async () => {
    const idp = await startMockGithubIdp();
    const dbPath = join(tempDir, 'open-rejections-and-free.db');
    const authStore = new SqliteAuthStore(dbPath);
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
        },
      });
      handles.push(handle);

      const guestRes = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      const guestCookie = extractCookieValue(guestRes.headers, 'oc_session')!;
      const gHeaders = restHeaders(guestCookie);
      const boardId = (
        JSON.parse(
          (await rawRequest(handle.port, { method: 'GET', path: '/api/boards', headers: gHeaders }))
            .body,
        ) as { boards: Board[] }
      ).boards[0]!.id;

      // Public Share links -> 403 QUOTA_EXCEEDED on GET, PUT, POST rotate, DELETE
      for (const reqSpec of [
        { method: 'GET', path: `/api/boards/${boardId}/share` },
        {
          method: 'PUT',
          path: `/api/boards/${boardId}/share`,
          body: JSON.stringify({ enabled: true }),
        },
        { method: 'POST', path: `/api/boards/${boardId}/share/rotate` },
        { method: 'DELETE', path: `/api/boards/${boardId}/share` },
      ]) {
        const res = await rawRequest(handle.port, { ...reqSpec, headers: gHeaders });
        expect(res.status, `${reqSpec.method} ${reqSpec.path}`).toBe(403);
        expect(JSON.parse(res.body).code).toBe('QUOTA_EXCEEDED');
      }

      // Team creation -> 403 QUOTA_EXCEEDED
      const createTeam = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/workspaces',
        headers: gHeaders,
        body: JSON.stringify({ name: 'Guest Team' }),
      });
      expect(createTeam.status).toBe(403);
      expect(JSON.parse(createTeam.body).code).toBe('QUOTA_EXCEEDED');

      // Team switch -> 403 FORBIDDEN
      const switchTeam = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/workspaces/some-team-id/switch',
        headers: gHeaders,
      });
      expect(switchTeam.status).toBe(403);
      expect(JSON.parse(switchTeam.body).code).toBe('FORBIDDEN');

      // Team invite accept against a real invite -> 403 FORBIDDEN
      const teamOwner = authStore.upsertOAuthUser({
        provider: 'github',
        providerUserId: 'team-owner-open-test',
        email: 'team-owner@example.com',
        emailVerified: true,
        name: 'Team Owner',
        avatarUrl: null,
      });
      const teamOwnerSession = authStore.createSession({
        userId: teamOwner.user.id,
        workspaceId: teamOwner.workspace.id,
      });
      const teamWs = authStore.createTeamWorkspace({
        userId: teamOwner.user.id,
        sessionId: teamOwnerSession.session.id,
        name: 'Existing Team',
        maxTeams: 5,
        proEmails: new Set(['team-owner@example.com']),
      });
      const createdInvite = authStore.createWorkspaceInvite({
        workspaceId: teamWs.workspace.id,
        userId: teamOwner.user.id,
        role: 'editor',
        email: null,
        expiresInDays: 7,
        emailCap: null,
      });
      const acceptInvite = await rawRequest(handle.port, {
        method: 'POST',
        path: `/api/invites/${createdInvite.token}/accept`,
        headers: gHeaders,
      });
      expect(acceptInvite.status).toBe(403);
      expect(JSON.parse(acceptInvite.body).code).toBe('FORBIDDEN');

      // Profile rename -> 403 FORBIDDEN
      const renameMe = await rawRequest(handle.port, {
        method: 'PATCH',
        path: '/api/auth/me',
        headers: gHeaders,
        body: JSON.stringify({ displayName: 'Blocked Rename' }),
      });
      expect(renameMe.status).toBe(403);
      expect(JSON.parse(renameMe.body).code).toBe('FORBIDDEN');

      // Sign in as brand-new Free user (no guest cookie) -> Free parity + Share links unlocked
      const oauthRes = await runGithubOAuthFlow(handle.port, idp);
      expect(oauthRes.status).toBe(302);
      const freeCookie = extractCookieValue(oauthRes.headers, 'oc_session')!;
      const fHeaders = restHeaders(freeCookie);

      const freeMe = JSON.parse(
        (await rawRequest(handle.port, { method: 'GET', path: '/api/auth/me', headers: fHeaders }))
          .body,
      ) as AuthMeResponse;
      expect(freeMe.workspace.kind).toBe('personal');
      expect(freeMe.workspace.plan).toBe('free');
      expect(freeMe.usage.maxBoards).toBe(20);
      expect(freeMe.usage.maxArtboards).toBe(100);
      expect(freeMe.usage.maxAssetBytes).toBe(157_286_400);
      expect(freeMe.usage.maxTokens).toBe(3);

      const createFreeBoard = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/boards',
        headers: fHeaders,
        body: JSON.stringify({ name: 'Free User Board' }),
      });
      expect(createFreeBoard.status).toBe(201);
      const freeBoardId = (JSON.parse(createFreeBoard.body) as { board: Board }).board.id;

      // Free user can create, read, rotate, and delete public Share links
      const putShare = await rawRequest(handle.port, {
        method: 'PUT',
        path: `/api/boards/${freeBoardId}/share`,
        headers: fHeaders,
        body: JSON.stringify({ enabled: true, defaultMode: 'canvas', allowComments: true }),
      });
      expect(putShare.status).toBe(200);
      const createdShare = (JSON.parse(putShare.body) as { share: BoardShare }).share;
      expect(createdShare.enabled).toBe(true);

      const getShare = await rawRequest(handle.port, {
        method: 'GET',
        path: `/api/boards/${freeBoardId}/share`,
        headers: fHeaders,
      });
      expect(getShare.status).toBe(200);

      const rotateShare = await rawRequest(handle.port, {
        method: 'POST',
        path: `/api/boards/${freeBoardId}/share/rotate`,
        headers: fHeaders,
      });
      expect(rotateShare.status).toBe(200);

      const delShare = await rawRequest(handle.port, {
        method: 'DELETE',
        path: `/api/boards/${freeBoardId}/share`,
        headers: fHeaders,
      });
      expect(delShare.status).toBe(200);
    } finally {
      await idp.close();
    }
  });

  it('preserves real uploaded assets, boards, and active PATs across OAuth upgrade (unlocking 150 MiB + Share links) and enforces standard quotas on flip-back without purging', async () => {
    const idp = await startMockGithubIdp();
    const dbPath = join(tempDir, 'open-upgrade-and-flipback.db');
    let nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    const authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    try {
      const openHandle = await startCanvasServer({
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
        },
      });
      handles.push(openHandle);

      // Guest A: create 2 boards, upload a real PNG asset, mint 2 PATs -> upgrade via OAuth
      const guestARes = await rawRequest(openHandle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      const cookieA = extractCookieValue(guestARes.headers, 'oc_session')!;
      const headersA = restHeaders(cookieA);
      const guestAMe = JSON.parse(guestARes.body) as AuthMeResponse;

      const board2A = await rawRequest(openHandle.port, {
        method: 'POST',
        path: '/api/boards',
        headers: headersA,
        body: JSON.stringify({ name: 'Open Guest Board 2' }),
      });
      expect(board2A.status).toBe(201);
      const board2AId = (JSON.parse(board2A.body) as { board: Board }).board.id;

      const uploadA = await rawRequest(openHandle.port, {
        method: 'POST',
        path: '/api/assets',
        headers: headersA,
        body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
      });
      expect(uploadA.status).toBe(201);
      const assetUrl = (JSON.parse(uploadA.body) as { url: string }).url;
      const uploadedBytes = authStore.getWorkspaceAssetBytes(guestAMe.workspace.id);
      expect(uploadedBytes).toBeGreaterThan(0);

      const patA = (
        JSON.parse(
          (
            await rawRequest(openHandle.port, {
              method: 'POST',
              path: '/api/auth/tokens',
              headers: headersA,
              body: JSON.stringify({ label: 'Upgrade Continuity PAT' }),
            })
          ).body,
        ) as { token: string }
      ).token;

      // Upgrade Guest A via GitHub OAuth
      const upgradeRes = await runGithubOAuthFlow(openHandle.port, idp, `oc_session=${cookieA}`);
      expect(upgradeRes.status).toBe(302);
      const personalCookie = extractCookieValue(upgradeRes.headers, 'oc_session')!;
      const pHeaders = restHeaders(personalCookie);

      const upgradedMe = JSON.parse(
        (
          await rawRequest(openHandle.port, {
            method: 'GET',
            path: '/api/auth/me',
            headers: pHeaders,
          })
        ).body,
      ) as AuthMeResponse;
      expect(upgradedMe.workspace.id).toBe(guestAMe.workspace.id);
      expect(upgradedMe.workspace.kind).toBe('personal');
      expect(upgradedMe.workspace.plan).toBe('free');
      expect(upgradedMe.usage.boards).toBe(2);
      expect(upgradedMe.usage.maxBoards).toBe(20);
      expect(upgradedMe.usage.maxArtboards).toBe(100);
      expect(upgradedMe.usage.assetBytes).toBe(uploadedBytes);
      expect(upgradedMe.usage.maxAssetBytes).toBe(157_286_400);
      expect(authStore.verifyPersonalAccessToken(patA)?.workspaceId).toBe(guestAMe.workspace.id);

      // Asset URL still serves 200 after upgrade
      const fetchAsset = await rawRequest(openHandle.port, {
        method: 'GET',
        path: assetUrl,
        headers: { Host: 'app.example.com' },
      });
      expect(fetchAsset.status).toBe(200);

      // Public Share links now unlocked on the upgraded board
      const shareAfter = await rawRequest(openHandle.port, {
        method: 'PUT',
        path: `/api/boards/${board2AId}/share`,
        headers: pHeaders,
        body: JSON.stringify({ enabled: true }),
      });
      expect(shareAfter.status).toBe(200);

      // Guest B: stays un-upgraded in open mode, then operator flips env back to standard
      const guestBRes = await rawRequest(openHandle.port, {
        method: 'POST',
        path: '/api/auth/guest',
        headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
      });
      const cookieB = extractCookieValue(guestBRes.headers, 'oc_session')!;
      const headersB = restHeaders(cookieB);
      const guestBMe = JSON.parse(guestBRes.body) as AuthMeResponse;
      expect(
        (
          await rawRequest(openHandle.port, {
            method: 'POST',
            path: '/api/boards',
            headers: headersB,
            body: JSON.stringify({ name: 'Guest B Board 2' }),
          })
        ).status,
      ).toBe(201);

      await openHandle.close();
      handles.pop();

      const stdHandle = await startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath,
        authStore,
        env: {
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_GUEST_MODE: 'standard',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
          ...CLOUD_TEST_OAUTH_ENV,
        },
      });
      handles.push(stdHandle);

      // Advance 25h and run sweeper: Guest B (expires_at = NULL) is NOT purged
      nowMs += 25 * 60 * 60 * 1000;
      const sweep = stdHandle.guestSweeper!.runSweep();
      expect(sweep.purgedWorkspaceIds).not.toContain(guestBMe.workspace.id);

      // Subsequent board/upload/PAT writes on Guest B enforce standard quotas
      const blockedBoard = await rawRequest(stdHandle.port, {
        method: 'POST',
        path: '/api/boards',
        headers: headersB,
        body: JSON.stringify({ name: 'Blocked In Standard' }),
      });
      expect(blockedBoard.status).toBe(403);
      expect(JSON.parse(blockedBoard.body).code).toBe('QUOTA_EXCEEDED');

      const blockedUpload = await rawRequest(stdHandle.port, {
        method: 'POST',
        path: '/api/assets',
        headers: headersB,
        body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
      });
      expect(blockedUpload.status).toBe(403);
      expect(JSON.parse(blockedUpload.body).code).toBe('QUOTA_EXCEEDED');
    } finally {
      await idp.close();
    }
  });
});
