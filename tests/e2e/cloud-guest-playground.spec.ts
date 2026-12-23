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

test('auto-enters guest playground, supports 1-lifetime PAT, restricts binary uploads, upgrades via OAuth, lands on CloudSignInModal on Sign Out, and handles authError (AC-1, AC-2, AC-6)', async ({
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

  // 1. First load automatically enters seeded guest canvas without CloudSignInModal
  await page.goto(server.url);
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  await expect(page.getByTestId('guest-top-signin-btn')).toBeVisible();
  await expect(page.getByTestId('share-popover-btn')).toHaveCount(0);
  await expect(page.getByTestId('mode-prototype-btn')).toHaveCount(0);
  await expect(page.getByTestId('handoff-primary-cta')).toHaveCount(0);
  await expect(page.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
  expect(guestCreateCount).toBe(1);

  // AC-7: Top-right pill contained cleanly inside viewport at 1280px and 768px with zero clipping
  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 800 });
    const headerBox = await page.getByTestId('canvas-top-bar').boundingBox();
    const signInBox = await page.getByTestId('guest-top-signin-btn').boundingBox();
    expect(headerBox).not.toBeNull();
    expect(signInBox).not.toBeNull();
    expect(headerBox!.x).toBeGreaterThanOrEqual(0);
    expect(headerBox!.x + headerBox!.width).toBeLessThanOrEqual(width);
    expect(signInBox!.x + signInBox!.width).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // AC-7: Sidebar Row 2 Guest status indicator sits inside boards-sidebar above the board title
  const sidebarGuestBtn = page.getByTestId('boards-sidebar').getByTestId('guest-status-btn');
  await expect(sidebarGuestBtn).toBeVisible();
  await expect(sidebarGuestBtn).toContainText('Guest');
  await expect(sidebarGuestBtn).not.toContainText('•');
  await expect(sidebarGuestBtn).not.toContainText('·');

  // Verify guest lands directly on Connect Agent launchpad with AnimatedBoardSketch, 2-step stepper & client tabs (AC-9)
  await expect(page.getByTestId('empty-board-prompt-stage')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Replay illustration' })).toBeVisible();
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(0);
  await expect(page.getByTestId('empty-stage-stepper')).toContainText('Generate token');
  await expect(page.getByTestId('empty-stage-copy-mcp-btn')).toHaveCount(0);
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText('"serverUrl"');
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText('"anycanvas"');
  await page.getByTestId('empty-stage-tab-grok-build').click();
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText('"url"');
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText('"anycanvas"');
  await page.getByTestId('empty-stage-tab-claude').click();
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText(
    'claude mcp add --transport http anycanvas',
  );
  await page.getByTestId('empty-stage-tab-codex').click();
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText(
    '[mcp_servers.anycanvas]',
  );

  // State A -> State B: generate token flips stepper & CTA to Copy prompt + Copy TOML/JSON
  await page.getByTestId('empty-stage-create-token-btn').click();
  await expect(page.getByTestId('empty-stage-stepper')).toContainText('Token ready');
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText('oc_pat_');
  await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText(
    '[mcp_servers.anycanvas.http_headers]',
  );
  await expect(page.getByTestId('empty-stage-copy-mcp-btn')).toBeVisible();
  await expect(page.getByTestId('empty-stage-copy-prompt-btn')).toBeVisible();
  await expect(page.getByTestId('empty-stage-add-to-cursor-btn')).toHaveCount(0);
  await expect(page.getByTestId('empty-stage-create-token-btn')).toHaveCount(0);

  // State C: reloading after the 1 lifetime guest token shows the calm info callout instead of a 403 create button
  await page.reload();
  await expect(page.getByTestId('empty-stage-guest-token-used')).toBeVisible();
  await expect(page.getByTestId('empty-stage-create-token-btn')).toHaveCount(0);
  await expect(page.getByTestId('empty-stage-guest-token-signin-btn')).toBeVisible();

  // AC-9: Subtle guest note opens anchored top-right Sign-In popover (no blocking backdrop)
  await page.getByTestId('empty-stage-guest-signin-btn').click();
  await expect(page.getByTestId('guest-signin-popover')).toBeVisible();
  await expect(page.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('guest-signin-popover')).toHaveCount(0);

  // AC-8: Exclusive floating-menu dismissal & outside-click dismissal for GuestSignInPopover
  await page.getByTestId('guest-top-signin-btn').click();
  await expect(page.getByTestId('guest-signin-popover')).toBeVisible();
  await page.getByTestId('topbar-more-btn').click();
  await expect(page.getByTestId('guest-signin-popover')).toHaveCount(0);
  await expect(page.getByTestId('topbar-more-menu')).toBeVisible();
  await page.getByTestId('guest-top-signin-btn').click();
  await expect(page.getByTestId('topbar-more-menu')).toHaveCount(0);
  await expect(page.getByTestId('guest-signin-popover')).toBeVisible();
  await page.mouse.click(640, 400);
  await expect(page.getByTestId('guest-signin-popover')).toHaveCount(0);

  // 2. Access tokens modal reflects the 1/1 lifetime guest PAT & revoke keeps sign-in CTA
  await sidebarGuestBtn.click();
  await expect(page.getByTestId('guest-status-popover')).toBeVisible();
  await page.getByTestId('guest-menu-tokens-btn').click();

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

  // AC-7: Adding the first screen reveals Prototype & Handoff buttons while keeping Share omitted in Guest mode
  await page.getByTestId('empty-stage-add-blank-btn').click();
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(1);
  await expect(page.getByTestId('mode-prototype-btn')).toBeVisible();
  await expect(page.getByTestId('handoff-primary-cta')).toBeVisible();
  await expect(page.getByTestId('share-popover-btn')).toHaveCount(0);

  // 4. Click Sign in -> anchored GuestSignInPopover -> GitHub OAuth upgrades in-place to AccountMenu (AC-8)
  await page.getByTestId('guest-top-signin-btn').click();
  await expect(page.getByTestId('guest-signin-popover')).toBeVisible();
  await page.getByTestId('guest-signin-github-btn').click();
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(1);

  // 5. AC-1: Create a non-starter personal board, navigate to /boards/:id, then Sign out ->
  //    resets URL to '/', renders CloudSignInModal with Continue as guest, zero guest POSTs, no "Board not found"
  const createBoardRes = await page.request.post(`${server.url}/api/boards`, {
    data: { name: 'Personal Secret Board' },
    headers: { Origin: server.url },
  });
  expect(createBoardRes.status()).toBe(201);
  const { board: personalBoard } = (await createBoardRes.json()) as { board: { id: string } };
  await page.goto(`${server.url}/boards/${personalBoard.id}`);
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/boards/${personalBoard.id}`);

  // Record any "Board not found" toast rendered at any point during sign-out transition
  await page.evaluate(() => {
    const win = window as unknown as { __sawBoardNotFound?: boolean };
    win.__sawBoardNotFound = false;
    const observer = new MutationObserver(() => {
      const toast = document.querySelector('[data-testid="canvas-toast"]');
      if (toast?.textContent?.includes('Board not found')) {
        win.__sawBoardNotFound = true;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  });

  const guestCreatesBeforeSignOut = guestCreateCount;
  await page.getByTestId('account-menu-btn').click();
  await page.getByTestId('account-menu-logout-btn').click();

  await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  expect(guestCreateCount).toBe(guestCreatesBeforeSignOut);
  const sawBoardNotFound = await page.evaluate(
    () => (window as unknown as { __sawBoardNotFound?: boolean }).__sawBoardNotFound === true,
  );
  expect(sawBoardNotFound).toBe(false);
  await expect(page.getByTestId('canvas-toast')).toHaveCount(0);

  // AC-6: Optional Light & Dark screenshot capture of CloudSignInModal (with Continue as guest visible)
  const screenshotDir = process.env.SAVE_SIGNIN_SCREENSHOTS_DIR;
  if (screenshotDir) {
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.screenshot({ path: join(screenshotDir, 'cloud-signin-modal-dark.png') });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await page.screenshot({ path: join(screenshotDir, 'cloud-signin-modal-light.png') });
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  }

  // 5b. AC-2: Reloading in the same signed-out tab stays on CloudSignInModal with zero guest POSTs
  await page.reload();
  await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
  expect(guestCreateCount).toBe(guestCreatesBeforeSignOut);

  // 6a. AC-2: ?authError=oauth_denied while signed out shows error inside auth-error-banner on CloudSignInModal (zero guest POSTs)
  await page.goto(`${server.url}/?authError=oauth_denied`);
  await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(page.getByTestId('auth-error-banner')).toBeVisible();
  await expect(page.getByTestId('auth-error-banner')).toContainText('cancelled');
  expect(page.url()).not.toContain('authError');
  expect(guestCreateCount).toBe(guestCreatesBeforeSignOut);

  // 6b. AC-2: Clicking "Continue as guest" opens a fresh Guest Studio and clears oc:signed-out
  await page.getByTestId('continue-as-guest-btn').click();
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  await expect(page.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
  expect(guestCreateCount).toBe(guestCreatesBeforeSignOut + 1);

  // 6c. AC-2: ?authError=oauth_denied from an active guest session preserves Guest Playground + canvas-toast
  await page.goto(`${server.url}/?authError=oauth_denied`);
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  await expect(page.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
  expect(page.url()).not.toContain('authError');
  const authToast = page.getByTestId('canvas-toast');
  await expect(authToast).toBeVisible();
  await expect(authToast).toHaveAttribute('data-variant', 'error');
  await expect(authToast).toContainText('cancelled');

  // 6d. AC-2: ?authError=oauth_denied in a fresh tab (no oc:signed-out) preserves Guest Playground + canvas-toast
  const freshAuthErrorPage = await context.newPage();
  await suppressQuickTour(freshAuthErrorPage);
  await blockExternalNetwork(freshAuthErrorPage, server.url);
  await freshAuthErrorPage.goto(`${server.url}/?authError=oauth_denied`);
  await expect(freshAuthErrorPage.getByTestId('guest-status-btn')).toBeVisible();
  await expect(freshAuthErrorPage.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
  expect(freshAuthErrorPage.url()).not.toContain('authError');
  await expect(freshAuthErrorPage.getByTestId('canvas-toast')).toHaveAttribute(
    'data-variant',
    'error',
  );
  await freshAuthErrorPage.close();

  // 7. AC-6: /invite/:token (allowGuestBootstrap = false) does NOT reset pathname to '/' on ?authError
  await page.goto(`${server.url}/invite/fake-token-123?authError=oauth_denied`);
  await expect(page.getByTestId('access-recovery-screen')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/invite/fake-token-123');
});

test('recovers into fresh guest session on mid-session 4401 expiry and blocks on 429 IP cap with zero unauthenticated API/WS traffic (AC-6)', async ({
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
      OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR: '2',
    },
  });
  servers.push(server);
  await blockExternalNetwork(page, server.url);

  // 1. Enter guest mode (uses creation #1 of 2) and wait for starter board URL to settle
  await page.goto(server.url);
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]+$/);
  const initialUrl = page.url();

  // 2. Advance past 24h and run sweeper -> WS closes 4401 -> resets to '/', creates fresh guest (#2), shows expiry toast
  nowMs += 25 * 60 * 60 * 1000;
  server.guestSweeper!.runSweep();

  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  await expect(page.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
  const expiryToast = page.getByTestId('canvas-toast');
  await expect(expiryToast).toBeVisible();
  await expect(expiryToast).toContainText('expired');
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]+$/);
  expect(page.url()).not.toBe(initialUrl);

  // 3. Fresh cookieless page hitting 429 IP cap lands on CloudSignInModal with ZERO unauthenticated API/WS traffic
  await context.clearCookies();
  const forbiddenWhenBlocked: string[] = [];
  const blockedPage = await context.newPage();
  await suppressQuickTour(blockedPage);
  await blockExternalNetwork(blockedPage, server.url);
  blockedPage.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (
      pathname.startsWith('/api/boards') ||
      pathname === '/api/agent-activity' ||
      pathname === '/ws'
    ) {
      forbiddenWhenBlocked.push(pathname);
    }
  });
  blockedPage.on('websocket', (ws) => {
    forbiddenWhenBlocked.push(`ws:${ws.url()}`);
  });

  await blockedPage.goto(server.url);
  await expect(blockedPage.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(blockedPage.getByTestId('auth-error-banner')).toContainText(
    'Too many guest sessions',
  );
  await expect(blockedPage.getByTestId('sign-in-github-btn')).toBeVisible();
  await expect(blockedPage.getByTestId('continue-as-guest-btn')).toBeVisible();
  expect(forbiddenWhenBlocked).toEqual([]);

  // AC-2: Clicking "Continue as guest" while rate-limited keeps modal mounted with inline error banner and reload stays stable
  await blockedPage.getByTestId('continue-as-guest-btn').click();
  await expect(blockedPage.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(blockedPage.getByTestId('auth-error-banner')).toContainText(
    'Too many guest sessions',
  );
  await blockedPage.reload();
  await expect(blockedPage.getByTestId('cloud-sign-in-modal')).toBeVisible();
  expect(forbiddenWhenBlocked).toEqual([]);
  await blockedPage.close();
});

test('multi-tab sign-out lands both tabs on CloudSignInModal with zero guest POSTs (AC-1)', async ({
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
    dbPath: join(tempDir, 'guest-multitab-e2e.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_GUEST_CREATES_PER_IP_PER_HOUR: '5',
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

  // Sign in via GitHub on Tab 1
  await page.goto(server.url);
  await expect(page.getByTestId('guest-top-signin-btn')).toBeVisible();
  await page.getByTestId('guest-top-signin-btn').click();
  await expect(page.getByTestId('guest-signin-popover')).toBeVisible();
  await page.getByTestId('guest-signin-github-btn').click();
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();

  // Open Tab 2 on the same signed-in session
  const page2 = await context.newPage();
  await suppressQuickTour(page2);
  await blockExternalNetwork(page2, server.url);
  page2.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/auth/guest') {
      guestCreateCount += 1;
    }
  });
  await page2.goto(server.url);
  await expect(page2.getByTestId('account-menu-btn')).toBeVisible();

  const guestCreatesBeforeSignOut = guestCreateCount;

  // Sign out in Tab 1 -> both Tab 1 and Tab 2 land on CloudSignInModal with zero guest POSTs
  await page.getByTestId('account-menu-btn').click();
  await page.getByTestId('account-menu-logout-btn').click();

  await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
  await expect(page.getByTestId('continue-as-guest-btn')).toBeVisible();
  await expect(page2.getByTestId('cloud-sign-in-modal')).toBeVisible({ timeout: 5000 });
  await expect(page2.getByTestId('continue-as-guest-btn')).toBeVisible();
  expect(guestCreateCount).toBe(guestCreatesBeforeSignOut);
  await page2.close();
});

test('open guest mode unlocks /boards, multi-board creation, binary uploads, 3 active PATs, calm chrome, and OAuth upgrade (AC-5)', async ({
  page,
  context,
}) => {
  await suppressQuickTour(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const idp = await startMockGitHubIdp();
  closeCallbacks.push(idp.close);

  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'open-guest-e2e.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_GUEST_MODE: 'open',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    },
  });
  servers.push(server);
  await blockExternalNetwork(page, server.url);

  // 1. Open guest lands on starter board with NO "24h left" countdown and calm footer note
  await page.goto(server.url);
  const guestStatusBtn = page.getByTestId('boards-sidebar').getByTestId('guest-status-btn');
  await expect(guestStatusBtn).toBeVisible();
  await expect(guestStatusBtn).not.toContainText('24h left');
  await expect(page.getByTestId('guest-status-expiry')).toHaveCount(0);
  await expect(page.getByTestId('share-popover-btn')).toHaveCount(0);
  await expect(page.getByTestId('empty-stage-guest-note')).toContainText('Guest workspace.');
  await expect(page.getByTestId('empty-stage-guest-note')).not.toContainText('24h');

  // Guest status popover shows Storage in MiB and no "24h left" badge
  await guestStatusBtn.click();
  const guestPopover = page.getByTestId('guest-status-popover');
  await expect(guestPopover).toBeVisible();
  await expect(guestPopover).not.toContainText('24h left');
  await expect(page.getByTestId('guest-usage-summary')).toContainText('Storage');
  await expect(page.getByTestId('guest-usage-summary')).toContainText('50 MiB');
  await expect(page.getByTestId('guest-usage-summary')).not.toContainText('Sign in required');
  await page.keyboard.press('Escape');

  // 2. Binary image/PDF reference and custom font pickers are enabled (no lock notices)
  await page.getByTestId('sidebar-design-system-btn').click();
  await page.getByTestId('ds-tab-references').click();
  await expect(page.getByTestId('guest-binary-upload-notice')).toHaveCount(0);
  await expect(page.getByTestId('upload-reference-file')).toHaveAttribute('accept', /\.png/);
  await page.getByTestId('ds-assets-tab-fonts').click();
  await expect(page.getByTestId('guest-font-signin-prompt')).toHaveCount(0);
  await expect(page.getByTestId('upload-font-file')).toHaveAttribute('accept', /\.woff2/);
  await page.getByTestId('ds-panel-close-btn').click();

  // 3. Mint 3 active PATs -> active-limit revoke notice -> revoke 1 -> creation re-opens
  await guestStatusBtn.click();
  await page.getByTestId('guest-menu-tokens-btn').click();
  await expect(page.getByTestId('guest-pat-signin-cta')).toHaveCount(0);

  for (const label of ['Agent One', 'Agent Two', 'Agent Three']) {
    await page.getByTestId('pat-label-input').fill(label);
    await page.getByTestId('pat-create-btn').click();
    await expect(page.getByTestId('pat-list')).toContainText(label);
  }
  await expect(page.getByTestId('guest-pat-active-limit-notice')).toBeVisible();
  await expect(page.getByTestId('guest-pat-active-limit-notice')).toContainText('3/3');
  await expect(page.getByTestId('guest-pat-signin-cta')).toHaveCount(0);

  // Revoke one token -> creation input re-opens
  await page.locator('[data-testid^="pat-revoke-"]').first().click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('guest-pat-active-limit-notice')).toHaveCount(0);
  await expect(page.getByTestId('pat-label-input')).toBeVisible();
  await page.getByTestId('workspace-tokens-close-btn').click();

  // 4. Generate token on empty stage and copy agent setup prompt -> omits standard warning
  await page.getByTestId('empty-stage-create-token-btn').click();
  await expect(page.getByTestId('empty-stage-copy-prompt-btn')).toBeVisible();
  await page.getByTestId('empty-stage-copy-prompt-btn').click();
  const copiedPrompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedPrompt).toContain('AnyCanvas MCP server');
  expect(copiedPrompt).not.toContain('no binary image uploads');
  expect(copiedPrompt).not.toContain('1 board, up to 8 screens');

  // 5. Navigate to /boards via sidebar "All boards" button
  await page.getByTestId('open-workspace-home-btn').first().click();
  await expect(page).toHaveURL(/\/boards$/);
  const homeOverlay = page.getByTestId('workspace-home-overlay');
  await expect(homeOverlay).toBeVisible();
  await expect(page.getByTestId('workspace-home-guest-badge')).toContainText('Guest Workspace');
  await expect(page.getByTestId('workspace-home-guest-badge')).toContainText('Guest session');
  await expect(homeOverlay).not.toContainText('Local Workspace');
  await expect(homeOverlay).not.toContainText('Local mode');

  // Upward guest popover on WorkspaceHomeAccountMenu reuses OAuth buttons with returnTo=/boards
  await page.getByTestId('workspace-home-account-btn').click();
  const homeMenu = page.getByTestId('workspace-home-account-menu');
  await expect(homeMenu).toBeVisible();
  await expect(page.getByTestId('workspace-guest-signin-github-btn')).toHaveAttribute(
    'href',
    '/auth/github?returnTo=%2Fboards',
  );
  await expect(page.getByTestId('workspace-account-preferences-btn')).toBeVisible();
  await expect(page.getByTestId('workspace-account-tokens-btn')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(homeMenu).toHaveCount(0);

  // 6. Create a second board from /boards (multi-board support in open guest mode)
  const createBoardRes = await page.request.post(`${server.url}/api/boards`, {
    data: { name: 'Second Open Guest Board' },
    headers: { Origin: server.url },
  });
  expect(createBoardRes.status()).toBe(201);
  await page.reload();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(page.getByTestId('workspace-home-overlay')).toContainText('Second Open Guest Board');

  // 7. Upgrade in-place via GitHub OAuth from /boards -> preserves boards and returns to /boards
  await page.getByTestId('workspace-home-account-btn').click();
  await page.getByTestId('workspace-guest-signin-github-btn').click();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(page.getByTestId('workspace-home-guest-badge')).toHaveCount(0);
  await expect(page.getByTestId('workspace-home-overlay')).toContainText('Second Open Guest Board');
});

test('AC-4: aborts in-flight board fetches on sign-out and suppresses cross-workspace Board not found toasts', async ({
  page,
}) => {
  await suppressQuickTour(page);
  const idp = await startMockGitHubIdp();
  closeCallbacks.push(idp.close);

  const dbPath = join(tempDir, 'guest-ac4-e2e.db');
  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath,
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      OPEN_CANVAS_PRO_EMAILS: 'graduate@example.com',
    },
  });
  servers.push(server);
  await blockExternalNetwork(page, server.url);

  // Track any spurious error toast or load-error screen across transitions.
  await page.addInitScript(() => {
    const win = window as unknown as {
      __ac4SawBoardNotFound?: boolean;
      __ac4SawLoadError?: boolean;
    };
    win.__ac4SawBoardNotFound = false;
    win.__ac4SawLoadError = false;
    const check = () => {
      const toast = document.querySelector('[data-testid="canvas-toast"]');
      if (toast?.textContent?.includes('Board not found')) {
        win.__ac4SawBoardNotFound = true;
      }
      if (/Couldn['’]t open/.test(document.body?.textContent ?? '')) {
        win.__ac4SawLoadError = true;
      }
    };
    const observer = new MutationObserver(check);
    const start = () => {
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        check();
      }
    };
    if (document.body) {
      start();
    } else {
      window.addEventListener('DOMContentLoaded', start, { once: true });
    }
  });

  // 1. Pre-create an existing personal account + board so guest->OAuth switches workspaces
  //    (instead of upgrading the guest workspace in-place).
  const existingUser = server.authStore!.upsertOAuthUser({
    provider: 'github',
    providerUserId: '9191',
    email: 'graduate@example.com',
    emailVerified: true,
    name: 'Guest Graduate',
    avatarUrl: null,
  });
  const personalBoard = await server.store.createBoard({
    name: 'Existing Personal Board',
    workspaceId: existingUser.workspace.id,
  });

  // 2. Enter guest playground on /boards/:guestBoardId
  await page.goto(server.url);
  await expect(page.getByTestId('guest-status-btn')).toBeVisible();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]+$/);
  const guestBoardId = new URL(page.url()).pathname.replace('/boards/', '');
  expect(guestBoardId).not.toBe(personalBoard.id);

  // 3. Sign in to the EXISTING account from /boards/:guestBoardId -> no "Board not found"
  await page.getByTestId('guest-top-signin-btn').click();
  await expect(page.getByTestId('guest-signin-popover')).toBeVisible();
  await page.getByTestId('guest-signin-github-btn').click();
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();
  await expect(page.getByTestId('active-board-title')).toHaveText('Existing Personal Board');

  // Navigating directly to the previous guest board ID on initial load suppresses "Board not found"
  // and lands cleanly on Workspace Home (/boards)
  await page.goto(`${server.url}/boards/${guestBoardId}`);
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
  await expect(page.getByTestId('workspace-home-overlay')).toContainText('Existing Personal Board');
  await expect(page.getByTestId('canvas-toast')).toHaveCount(0);

  // 4. Switch to a second (Team) workspace, then press Back to a Personal board -> no "Board not found"
  const createTeamRes = await page.request.post(`${server.url}/api/workspaces`, {
    data: { name: 'AC4 Team Workspace' },
    headers: { Origin: server.url },
  });
  expect(createTeamRes.status()).toBe(201);
  const { workspace: teamWs } = (await createTeamRes.json()) as {
    workspace: { id: string; name: string };
  };
  await page.request.post(`${server.url}/api/workspaces/${personalBoard.workspaceId}/switch`, {
    headers: { Origin: server.url },
  });
  await page.goto(`${server.url}/boards/${personalBoard.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Existing Personal Board');

  // Switch to the team workspace via API then simulate in-app reload/switch & browser Back
  const teamBoard = await server.store.createBoard({
    name: 'Team Board Alpha',
    workspaceId: teamWs.id,
  });
  const switchRes = await page.request.post(`${server.url}/api/workspaces/${teamWs.id}/switch`, {
    headers: { Origin: server.url },
  });
  expect(switchRes.status()).toBe(200);
  await page.goto(`${server.url}/boards/${teamBoard.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Team Board Alpha');

  // Navigate to the personal board URL in the same tab (different workspace) via History API popstate
  await page.evaluate((boardId) => {
    window.history.pushState(null, '', `/boards/${boardId}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, personalBoard.id);
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
  await expect(page.getByTestId('workspace-home-overlay')).toContainText('Team Board Alpha');
  await expect(page.getByTestId('canvas-toast')).toHaveCount(0);

  const sawCrossWorkspaceErrors = await page.evaluate(() => {
    const win = window as unknown as {
      __ac4SawBoardNotFound?: boolean;
      __ac4SawLoadError?: boolean;
    };
    return {
      sawBoardNotFound: win.__ac4SawBoardNotFound === true,
      sawLoadError: win.__ac4SawLoadError === true,
    };
  });
  expect(sawCrossWorkspaceErrors).toEqual({ sawBoardNotFound: false, sawLoadError: false });

  // 5. Genuine invalid /boards/does-not-exist within the same active workspace STILL shows "Board not found"
  await page.goto(`${server.url}/boards/does-not-exist-ac4`);
  await expect(page.getByTestId('canvas-toast')).toContainText('Board not found');

  // 6. In-flight logout abort: hold a live background /api/boards/:id/artboards refetch open
  //    while clicking Sign out -> fetch is aborted, no "Couldn't open board" error screen appears,
  //    and the user lands cleanly on CloudSignInModal.
  await page.goto(`${server.url}/boards/${teamBoard.id}`);
  await expect(page.getByTestId('account-menu-btn')).toBeVisible();
  await expect(page.getByTestId('empty-stage-loading')).toHaveCount(0);

  const throwawayPage = await server.store.createBoardPage({
    boardId: teamBoard.id,
    name: 'Throwaway Refresh Page',
  });

  let releaseInFlight: (() => void) | null = null;
  let sawInFlightRequest = false;
  let requestAborted = false;
  page.on('requestfailed', (req) => {
    if (new URL(req.url()).pathname.endsWith('/artboards')) {
      requestAborted = true;
    }
  });
  await page.route(`**/api/boards/${teamBoard.id}/artboards`, async (route) => {
    sawInFlightRequest = true;
    await new Promise<void>((resolve) => {
      releaseInFlight = resolve;
    });
    await route.abort('aborted').catch(() => {});
  });

  // Deleting a page broadcasts WS page:deleted -> reloadBoardEntities -> in-flight GET /artboards
  await server.store.deleteBoardPage(throwawayPage.id);
  await expect.poll(() => sawInFlightRequest, { timeout: 5000 }).toBe(true);

  await page.getByTestId('account-menu-btn').click();
  await page.getByTestId('account-menu-logout-btn').click();
  await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
  if (releaseInFlight) {
    (releaseInFlight as () => void)();
  }
  await page.unroute(`**/api/boards/${teamBoard.id}/artboards`);

  const sawLogoutLoadError = await page.evaluate(() => {
    const win = window as unknown as { __ac4SawLoadError?: boolean };
    return win.__ac4SawLoadError === true;
  });
  expect(sawLogoutLoadError).toBe(false);
  expect(requestAborted).toBe(true);
});
