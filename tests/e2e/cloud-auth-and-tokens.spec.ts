import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { blockExternalNetwork, suppressQuickTour } from './helpers.js';

function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to reserve ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function startMockGitHubIdp(): Promise<{
  endpoints: OAuthEndpointsConfig;
  close: () => Promise<void>;
}> {
  const issuedCodes = new Map<string, { codeChallenge: string; redirectUri: string }>();
  let seq = 0;

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET' && url.pathname === '/github/authorize') {
      const state = url.searchParams.get('state') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      const codeChallenge = url.searchParams.get('code_challenge') ?? '';
      const code = `gh-e2e-code-${++seq}`;
      issuedCodes.set(code, { codeChallenge, redirectUri });
      const callbackUrl = new URL(redirectUri);
      callbackUrl.searchParams.set('code', code);
      callbackUrl.searchParams.set('state', state);
      res.writeHead(302, { Location: callbackUrl.toString() });
      res.end();
      return;
    }

    if (method === 'POST' && url.pathname === '/github/token') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        const code = params.get('code') ?? '';
        const verifier = params.get('code_verifier') ?? '';
        const redirectUri = params.get('redirect_uri') ?? '';
        const issued = issuedCodes.get(code);
        if (
          !issued ||
          issued.redirectUri !== redirectUri ||
          computePkceChallenge(verifier) !== issued.codeChallenge
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        issuedCodes.delete(code);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: `gh-access-${seq}` }));
      });
      return;
    }

    if (method === 'GET' && url.pathname === '/github/user') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 4242,
          login: 'studio-dev',
          name: 'Studio Dev',
          email: 'studio@example.com',
          avatar_url: null,
        }),
      );
      return;
    }

    if (method === 'GET' && url.pathname === '/github/user/emails') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ email: 'studio@example.com', primary: true, verified: true }]));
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
    endpoints: {
      github: {
        authorizeUrl: `${baseUrl}/github/authorize`,
        tokenUrl: `${baseUrl}/github/token`,
        userUrl: `${baseUrl}/github/user`,
        emailsUrl: `${baseUrl}/github/user/emails`,
      },
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

let tempDir = '';
const servers: CanvasServerHandle[] = [];
const closeCallbacks: Array<() => Promise<void>> = [];

test.beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-cloud-auth-e2e-'));
});

test.afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (s) {
      await s.close();
    }
  }
  while (closeCallbacks.length > 0) {
    const fn = closeCallbacks.pop();
    if (fn) {
      await fn();
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

test('supports full cloud OAuth sign-in, PAT creation/revocation, multi-tab 4401 sign-out, and zero-auth local mode (AC-7)', async ({
  page,
  context,
}) => {
  await suppressQuickTour(page);
  const idp = await startMockGitHubIdp();
  closeCallbacks.push(idp.close);

  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'cloud.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_GUEST_ENABLED: 'false',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    },
  });
  servers.push(server);
  await blockExternalNetwork(page, server.url);

  // Track requests while signed out -> zero /api/boards, /api/agent-activity, or /ws requests
  const forbiddenWhenSignedOut: string[] = [];
  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (
      pathname.startsWith('/api/boards') ||
      pathname === '/api/agent-activity' ||
      pathname === '/ws'
    ) {
      forbiddenWhenSignedOut.push(pathname);
    }
  });
  page.on('websocket', (ws) => {
    forbiddenWhenSignedOut.push(`ws:${ws.url()}`);
  });

  await page.goto(server.url);
  await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(page.getByTestId('sign-in-github-btn')).toBeVisible();
  await expect(page.getByTestId('sign-in-google-btn')).toHaveCount(0);
  await expect(page.getByTestId('continue-as-guest-btn')).toHaveCount(0);
  expect(forbiddenWhenSignedOut).toEqual([]);

  // Click GitHub sign-in -> real PKCE redirect -> authenticated canvas
  await page.getByTestId('sign-in-github-btn').click();
  await expect(page.getByTestId('canvas-viewport')).toBeVisible();
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();

  // Inspect AccountMenu popover and jump to Agent Hub -> Setup
  await page.getByTestId('account-menu-btn').click();
  const popover = page.getByTestId('account-menu-popover');
  await expect(popover).toBeVisible();
  await expect(popover).toContainText('Studio Dev');
  await expect(popover).toContainText('studio@example.com');
  await expect(page.getByTestId('account-usage-summary')).toContainText('0 / 5');

  await page.getByTestId('account-menu-tokens-btn').click();
  await expect(page.getByTestId('workspace-access-tokens-modal')).toBeVisible();
  await expect(page.getByTestId('cloud-tokens-section')).toBeVisible();

  // Create PAT -> one-time secret + Bearer snippet populated in Agent Hub
  await page.getByTestId('pat-label-input').fill('Antigravity E2E');
  await page.getByTestId('pat-create-btn').click();
  await expect(page.getByTestId('pat-created-banner')).toBeVisible();
  const createdToken = (await page.getByTestId('pat-created-value').textContent())?.trim() ?? '';
  expect(createdToken.startsWith('oc_pat_')).toBe(true);
  await page.getByTestId('workspace-tokens-close-btn').click();

  await page.getByTestId('agent-status-pill').click();
  const agentDrawer = page.getByTestId('connect-agent-drawer');
  await expect(agentDrawer).toBeVisible();
  await agentDrawer.getByTestId('agent-hub-choose-grokBuild').click();
  await agentDrawer.locator('summary', { hasText: 'Advanced configuration' }).click();
  const snippetText = (await agentDrawer.getByTestId('connect-agent-snippet').textContent()) ?? '';
  expect(snippetText).toContain(`Authorization`);
  expect(snippetText).toContain(`Bearer ${createdToken}`);

  // Revoke PAT via F04 confirmation dialog
  await agentDrawer.getByTestId('connect-agent-manage-tokens-btn').click();
  const patList = page.getByTestId('pat-list');
  await expect(patList).toContainText('Antigravity E2E');
  await patList.getByRole('button', { name: /Revoke/i }).click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('pat-list')).toHaveCount(0);
  await page.getByTestId('workspace-tokens-close-btn').click();

  // Open second tab on same session, sign out in Tab 1 -> both tabs return to Sign-In (Tab 2 via WS 4401)
  const page2 = await context.newPage();
  await suppressQuickTour(page2);
  await page2.goto(server.url);
  await expect(page2.getByTestId('canvas-viewport')).toBeVisible();

  await page.getByTestId('account-menu-btn').click();
  await page.getByTestId('account-menu-logout-btn').click();

  await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(page.getByTestId('continue-as-guest-btn')).toHaveCount(0);
  await expect(page2.getByTestId('cloud-sign-in-modal')).toBeVisible({ timeout: 5000 });
  await expect(page2.getByTestId('continue-as-guest-btn')).toHaveCount(0);
  await page2.close();

  // /invite/:token does NOT reset URL to '/' when unauthenticated
  const invitePage = await context.newPage();
  await suppressQuickTour(invitePage);
  await invitePage.goto(`${server.url}/invite/fake-invite-token`);
  await expect(invitePage.getByTestId('access-recovery-screen')).toBeVisible();
  expect(new URL(invitePage.url()).pathname).toBe('/invite/fake-invite-token');
  await invitePage.close();

  // Local mode hides all auth UI
  const localServer = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'local.db'),
  });
  servers.push(localServer);

  const localPage = await context.newPage();
  await suppressQuickTour(localPage);
  await localPage.goto(localServer.url);
  await expect(localPage.getByTestId('canvas-viewport')).toBeVisible();
  await expect(localPage.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
  await expect(localPage.getByTestId('account-menu-btn')).toHaveCount(0);
  await localPage.close();
});

test('6x consecutive sign-in and sign-out cycles mint zero guest sessions and hit zero 429s or unauthenticated API/WS traffic (AC-1)', async ({
  page,
}) => {
  await suppressQuickTour(page);
  const idp = await startMockGitHubIdp();
  closeCallbacks.push(idp.close);

  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'cloud-6x.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_GUEST_ENABLED: 'true',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    },
  });
  servers.push(server);
  await blockExternalNetwork(page, server.url);

  let guestCreatePosts = 0;
  let rateLimitedCount = 0;
  let trackSignedOutTraffic = false;
  const forbiddenWhenSignedOut: string[] = [];

  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (req.method() === 'POST' && pathname === '/api/auth/guest') {
      guestCreatePosts += 1;
    }
    if (
      trackSignedOutTraffic &&
      (pathname.startsWith('/api/boards') ||
        pathname === '/api/agent-activity' ||
        pathname === '/ws')
    ) {
      forbiddenWhenSignedOut.push(pathname);
    }
  });
  page.on('response', (res) => {
    if (res.status() === 429) {
      rateLimitedCount += 1;
    }
  });
  page.on('websocket', (ws) => {
    if (trackSignedOutTraffic) {
      forbiddenWhenSignedOut.push(`ws:${ws.url()}`);
    }
  });

  // Start directly via OAuth so we only measure sign-in/sign-out cycles
  await page.goto(`${server.url}/auth/github`);
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();

  for (let i = 1; i <= 6; i += 1) {
    await page.getByTestId('account-menu-btn').click();
    await page.getByTestId('account-menu-logout-btn').click();

    await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
    await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');

    trackSignedOutTraffic = true;
    await page.waitForTimeout(100);
    expect(forbiddenWhenSignedOut).toEqual([]);
    trackSignedOutTraffic = false;

    if (i < 6) {
      await page.getByTestId('sign-in-github-btn').click();
      await expect(page.getByTestId('account-menu-btn')).toBeVisible();
    }
  }

  expect(guestCreatePosts).toBe(0);
  expect(rateLimitedCount).toBe(0);
});
