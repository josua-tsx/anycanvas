import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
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
          id: 9191,
          login: 'guest-e2e',
          name: 'Guest Graduate',
          email: 'graduate@example.com',
          avatar_url: null,
        }),
      );
      return;
    }

    if (method === 'GET' && url.pathname === '/github/user/emails') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ email: 'graduate@example.com', primary: true, verified: true }]));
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
  tempDir = mkdtempSync(join(tmpdir(), 'oc-guest-e2e-'));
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

test('auto-enters guest playground, supports 1-lifetime PAT, restricts binary uploads, upgrades via OAuth, and handles Sign Out / authError (AC-6)', async ({
  page,
}) => {
  await suppressQuickTour(page);
  const idp = await startMockGitHubIdp();
  closeCallbacks.push(idp.close);

  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'guest-e2e.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    },
  });
  servers.push(server);
  await blockExternalNetwork(page, server.url);

  let guestCreateCount = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/auth/guest') {
      guestCreateCount += 1;
    }
  });

  // 1. First load automatically enters seeded guest canvas without CloudSignInScreen
  await page.goto(server.url);
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  await expect(page.getByTestId('cloud-sign-in-screen')).toHaveCount(0);
  expect(guestCreateCount).toBe(1);

  // Verify guest lands directly on Connect Agent launchpad (no precomputed screens)
  await expect(page.getByTestId('empty-board-prompt-stage')).toBeVisible();
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(0);

  // 2. Agent Hub -> Setup: mint 1st lifetime guest PAT, verify reveal & revoke switches to sign-in CTA
  await page.getByTestId('guest-status-btn').click();
  await expect(page.getByTestId('guest-status-popover')).toBeVisible();
  await page.getByTestId('guest-menu-tokens-btn').click();

  await page.getByTestId('pat-label-input').fill('Guest E2E Agent');
  await page.getByTestId('pat-create-btn').click();
  await expect(page.getByTestId('pat-created-banner')).toBeVisible();
  await expect(page.getByTestId('guest-pat-signin-cta')).toBeVisible();

  const revokeBtn = page.locator('[data-testid^="pat-revoke-"]').first();
  await revokeBtn.click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('guest-pat-signin-cta')).toBeVisible();
  await page.getByTestId('workspace-tokens-close-btn').click();

  // 3. Design System -> References & Fonts tab shows guest binary upload notice & font sign-in prompt
  await page.getByTestId('sidebar-design-system-btn').click();
  await page.getByTestId('ds-tab-references').click();
  await expect(page.getByTestId('guest-binary-upload-notice')).toBeVisible();
  await page.getByTestId('ds-assets-tab-fonts').click();
  await expect(page.getByTestId('guest-font-signin-prompt')).toBeVisible();
  await page.getByTestId('ds-panel-close-btn').click();

  // 4. Click Sign in with GitHub from GuestStatusMenu popover -> upgrades in-place to AccountMenu
  await page.getByTestId('guest-status-btn').click();
  await page.getByTestId('guest-signin-github-btn').click();
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();
  await expect(page.getByTestId('empty-board-prompt-stage')).toBeVisible();

  // 5. Explicit Sign Out -> lands on CloudSignInScreen with "Continue as Guest"
  await page.getByTestId('account-menu-btn').click();
  await page.getByTestId('account-menu-logout-btn').click();
  await expect(page.getByTestId('cloud-sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();

  // 6. ?authError=oauth_denied lands on CloudSignInScreen and Continue as Guest clears it
  await page.goto(`${server.url}/?authError=oauth_denied`);
  await expect(page.getByTestId('cloud-sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('auth-error-banner')).toBeVisible();
  await page.getByTestId('continue-as-guest-btn').click();
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  expect(page.url()).not.toContain('authError');
});

test('shows inline notice on mid-session 4401 expiry and on 429 IP cap without silent guest recreation (AC-6)', async ({
  page,
  context,
}) => {
  await suppressQuickTour(page);
  let nowMs = Date.parse('2026-12-11T00:00:00.000Z');
  const dbPath = join(tempDir, 'guest-expiry-e2e.db');
  const authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath,
    authStore,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR: '1',
    },
  });
  servers.push(server);
  await blockExternalNetwork(page, server.url);

  // 1. Enter guest mode (uses the 1 allowed guest creation from this IP)
  await page.goto(server.url);
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();

  // 2. Advance past 24h and run sweeper -> WS closes 4401 -> CloudSignInScreen with expiry notice
  nowMs += 25 * 60 * 60 * 1000;
  server.guestSweeper!.runSweep();

  await expect(page.getByTestId('cloud-sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('auth-error-banner')).toContainText('expired');
  await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();

  // 3. Fresh cookieless page hitting 429 IP cap lands on CloudSignInScreen with rate-limit notice
  await context.clearCookies();
  await page.goto(server.url);
  await expect(page.getByTestId('cloud-sign-in-screen')).toBeVisible();
  await expect(page.getByTestId('auth-error-banner')).toContainText('Too many guest sessions');
});
