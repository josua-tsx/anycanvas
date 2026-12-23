import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { AuthMeResponse, Board } from '../../src/shared/types.js';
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
    if (options.body) req.write(options.body);
    req.end();
  });
}

function extractCookieValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | null {
  const raw = headers['set-cookie'];
  if (!raw) return null;
  for (const cookie of Array.isArray(raw) ? raw : [raw]) {
    const first = cookie.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq).trim() === name) {
      return first.slice(eq + 1).trim();
    }
  }
  return null;
}

async function callMcpTool(
  port: number,
  pat: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: {
    result?: { isError?: boolean; content: Array<{ text: string }> };
    error?: { code: number; message: string };
  };
}> {
  const res = await rawRequest(port, {
    method: 'POST',
    path: '/mcp',
    headers: {
      Host: 'app.example.com',
      Authorization: `Bearer ${pat}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  return {
    status: res.status,
    headers: res.headers,
    json: JSON.parse(res.body) as {
      result?: { isError?: boolean; content: Array<{ text: string }> };
      error?: { code: number; message: string };
    },
  };
}

// 1x1 valid PNG
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function startMockGithubIdp(): Promise<{
  endpoints: OAuthEndpointsConfig;
  issuedCodes: Map<string, { codeChallenge: string; redirectUri: string }>;
  close: () => Promise<void>;
}> {
  const issuedCodes = new Map<string, { codeChallenge: string; redirectUri: string }>();
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/github/token') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const code = params.get('code') ?? '';
        const codeVerifier = params.get('code_verifier') ?? '';
        const issued = issuedCodes.get(code);
        if (!issued || computePkceChallenge(codeVerifier) !== issued.codeChallenge) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: `gh-${code}`, token_type: 'bearer' }));
      });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/github/user') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 5001,
          login: 'mcp-open-upgrader',
          name: 'MCP Open Upgrader',
          email: 'mcp-open@example.com',
          avatar_url: null,
        }),
      );
      return;
    }
    if (req.method === 'GET' && url.pathname === '/github/user/emails') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ email: 'mcp-open@example.com', primary: true, verified: true }]));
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
    issuedCodes,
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

let tempDir = '';
let handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-open-guest-mcp-'));
  handles = [];
});

afterEach(async () => {
  await Promise.all(handles.map((h) => h.close()));
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Cloud open guest mode — MCP workflows, quotas & OAuth continuity (AC-3, AC-4)', () => {
  it('supports boards create, create_artboards, board_references upload_asset, static_fallback vision block, and 240/min rate limit on /mcp', async () => {
    const dbPath = join(tempDir, 'open-mcp.db');
    const authStore = new SqliteAuthStore(dbPath);
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore,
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
    const guestMe = JSON.parse(guestRes.body) as AuthMeResponse;
    const restHeaders = {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: `oc_session=${cookie}`,
      'Content-Type': 'application/json',
    };

    const patRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: restHeaders,
      body: JSON.stringify({ label: 'Open Guest MCP Agent' }),
    });
    expect(patRes.status).toBe(201);
    const { token: pat } = JSON.parse(patRes.body) as { token: string };

    // 1. boards create works in open mode (exceeding standard 1-board limit)
    const createBoardRes = await callMcpTool(handle.port, pat, 'boards', {
      action: 'create',
      name: 'MCP Created Board',
    });
    expect(createBoardRes.status).toBe(200);
    expect(createBoardRes.json.result?.isError).toBeFalsy();
    const createdBoard = (
      JSON.parse(createBoardRes.json.result!.content[0]!.text) as { board: Board }
    ).board;
    expect(createdBoard.name).toBe('MCP Created Board');

    // 2. create_artboards works in open mode
    const createAbsRes = await callMcpTool(handle.port, pat, 'create_artboards', {
      boardId: createdBoard.id,
      screens: Array.from({ length: 10 }, (_, idx) => ({
        title: `MCP Screen ${idx + 1}`,
        html: `<div>MCP Screen ${idx + 1}</div>`,
      })),
    });
    expect(createAbsRes.status).toBe(200);
    expect(createAbsRes.json.result?.isError).toBeFalsy();

    // 3. board_references upload_asset succeeds and tracks usage.assetBytes
    const uploadRes = await callMcpTool(handle.port, pat, 'board_references', {
      action: 'upload_asset',
      dataUrl: TINY_PNG_DATA_URL,
    });
    expect(uploadRes.status).toBe(200);
    expect(uploadRes.json.result?.isError).toBeFalsy();
    expect(authStore.getWorkspaceAssetBytes(guestMe.workspace.id)).toBeGreaterThan(0);

    // 4. inspect_artboard still returns static_fallback (Cloud AI Vision remains blocked for guests)
    const listAbs = (
      JSON.parse(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: `/api/boards/${createdBoard.id}/artboards`,
            headers: restHeaders,
          })
        ).body,
      ) as { artboards: Array<{ id: string }> }
    ).artboards;
    const inspectRes = await callMcpTool(handle.port, pat, 'inspect_artboard', {
      artboardId: listAbs[0]!.id,
    });
    const inspectPayload = JSON.parse(inspectRes.json.result!.content[0]!.text) as {
      audit: { mode: string };
    };
    expect(inspectPayload.audit.mode).toBe('static_fallback');

    // 5. /mcp rate limit is 240/min in open mode (4 calls done so far -> 236 more succeed, 241st -> 429)
    for (let i = 0; i < 236; i += 4) {
      const batch = await Promise.all(
        Array.from({ length: 4 }, () =>
          callMcpTool(handle.port, pat, 'boards', { action: 'list' }),
        ),
      );
      for (const item of batch) {
        expect(item.status).toBe(200);
      }
    }
    const call241 = await callMcpTool(handle.port, pat, 'boards', { action: 'list' });
    expect(call241.status).toBe(429);
    expect(Number(call241.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('keeps guest PAT, boards, and MCP-uploaded assets live on /mcp after OAuth upgrade', async () => {
    const idp = await startMockGithubIdp();
    const dbPath = join(tempDir, 'open-mcp-oauth-upgrade.db');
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
      const restHeaders = {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guestCookie}`,
        'Content-Type': 'application/json',
      };
      const pat = (
        JSON.parse(
          (
            await rawRequest(handle.port, {
              method: 'POST',
              path: '/api/auth/tokens',
              headers: restHeaders,
              body: JSON.stringify({ label: 'Continuity Agent' }),
            })
          ).body,
        ) as { token: string }
      ).token;

      // Create board & upload asset via MCP as guest
      const createdBoardRes = await callMcpTool(handle.port, pat, 'boards', {
        action: 'create',
        name: 'Pre-Upgrade Board',
      });
      expect(createdBoardRes.json.result?.isError).toBeFalsy();
      const createdBoardId = (
        JSON.parse(createdBoardRes.json.result!.content[0]!.text) as { board: Board }
      ).board.id;

      const uploadRes = await callMcpTool(handle.port, pat, 'board_references', {
        action: 'upload_asset',
        dataUrl: TINY_PNG_DATA_URL,
      });
      expect(uploadRes.json.result?.isError).toBeFalsy();

      // Complete GitHub OAuth upgrade
      const startRes = await rawRequest(handle.port, {
        method: 'GET',
        path: '/auth/github',
        headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
      });
      const loc = new URL(String(startRes.headers.location));
      const code = `mcp-code-${Math.random().toString(36).slice(2)}`;
      idp.issuedCodes.set(code, {
        codeChallenge: loc.searchParams.get('code_challenge')!,
        redirectUri: loc.searchParams.get('redirect_uri')!,
      });
      const stateCookie = extractCookieValue(startRes.headers, 'oc_oauth_state')!;
      const cbRes = await rawRequest(handle.port, {
        method: 'GET',
        path: `/auth/github/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(loc.searchParams.get('state')!)}`,
        headers: {
          Host: 'app.example.com',
          Cookie: `oc_oauth_state=${stateCookie}; oc_session=${guestCookie}`,
        },
      });
      expect(cbRes.status).toBe(302);

      // Existing PAT still sees Pre-Upgrade Board over /mcp
      const listAfter = await callMcpTool(handle.port, pat, 'boards', { action: 'list' });
      expect(listAfter.status).toBe(200);
      expect(listAfter.json.result?.isError).toBeFalsy();
      expect(listAfter.json.result!.content[0]!.text).toContain(createdBoardId);
    } finally {
      await idp.close();
    }
  });

  it('allows unlimited pages via MCP organize_board after reaching the 100-artboard cap and blocks artboard #101 on any page', async () => {
    const dbPath = join(tempDir, 'open-mcp-pages-cap.db');
    const authStore = new SqliteAuthStore(dbPath);
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore,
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
    const patRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${cookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'Pages Cap Agent' }),
    });
    const { token: pat } = JSON.parse(patRes.body) as { token: string };

    const createBoardRes = await callMcpTool(handle.port, pat, 'boards', {
      action: 'create',
      name: 'Multi-Page Cap Board',
    });
    const boardId = (JSON.parse(createBoardRes.json.result!.content[0]!.text) as { board: Board })
      .board.id;

    // Seed 100 artboards via MCP create_artboards in batches of 10 (max batch size is 12)
    for (let batch = 0; batch < 10; batch++) {
      const res = await callMcpTool(handle.port, pat, 'create_artboards', {
        boardId,
        screens: Array.from({ length: 10 }, (_, idx) => {
          const n = batch * 10 + idx + 1;
          return { title: `Screen ${n}`, html: `<div>Screen ${n}</div>` };
        }),
      });
      expect(res.status).toBe(200);
      expect(res.json.result?.isError).toBeFalsy();
    }

    // Creating a new page succeeds even at the 100-artboard cap
    const createPageRes = await callMcpTool(handle.port, pat, 'organize_board', {
      action: 'create_page',
      boardId,
      name: 'Page 2',
    });
    expect(createPageRes.status).toBe(200);
    expect(createPageRes.json.result?.isError).toBeFalsy();
    const newPageId = (
      JSON.parse(createPageRes.json.result!.content[0]!.text) as { page: { id: string } }
    ).page.id;

    // Adding artboard #101 on Page 2 fails with QUOTA_EXCEEDED
    const blockedRes = await callMcpTool(handle.port, pat, 'create_artboards', {
      boardId,
      pageId: newPageId,
      screens: [{ title: 'Screen 101', html: '<div>Screen 101</div>' }],
    });
    expect(blockedRes.status).toBe(200);
    expect(blockedRes.json.result?.isError).toBe(true);
    expect(blockedRes.json.result!.content[0]!.text).toContain('QUOTA_EXCEEDED');
  });
});
