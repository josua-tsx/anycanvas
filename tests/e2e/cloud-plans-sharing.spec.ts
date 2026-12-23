import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { blockExternalNetwork, suppressQuickTour, trackPageErrors } from './helpers.js';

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
      const code = `gh-share-code-${++seq}`;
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
          id: 7777,
          login: 'share-owner',
          name: 'Share Owner',
          email: 'owner@example.com',
          avatar_url: null,
        }),
      );
      return;
    }

    if (method === 'GET' && url.pathname === '/github/emails') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ email: 'owner@example.com', primary: true, verified: true }]));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind mock IdP');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    endpoints: {
      github: {
        authorizeUrl: `${baseUrl}/github/authorize`,
        tokenUrl: `${baseUrl}/github/token`,
        userUrl: `${baseUrl}/github/user`,
        emailsUrl: `${baseUrl}/github/emails`,
      },
    },
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

let tempDir: string;
let idp: Awaited<ReturnType<typeof startMockGitHubIdp>>;
let server: CanvasServerHandle;

test.beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-plans-sharing-'));
  idp = await startMockGitHubIdp();
  const port = await reserveEphemeralPort();
  server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-e2e-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-e2e-secret',
    },
  });
});

test.afterEach(async () => {
  await server.close();
  await idp.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('Guest Share CTA, Owner AccountMenu Free badge + SharePopover, unauthenticated /s/:token dual viewer + stakeholder comment -> live owner receipt + revocation (AC-5)', async ({
  browser,
}) => {
  // 1. Guest lands on canvas and clicks Share -> sees sign-in prompt
  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();
  await blockExternalNetwork(ownerPage, server.url);
  await suppressQuickTour(ownerPage);

  await ownerPage.goto(server.url);
  await expect(ownerPage.getByTestId('guest-status-btn')).toBeVisible();
  await expect(ownerPage.getByTestId('share-popover-btn')).toHaveCount(0);

  // Sign in via top-right Sign in button -> anchored GuestSignInPopover (upgrades guest workspace)
  await ownerPage.getByTestId('guest-top-signin-btn').click();
  await expect(ownerPage.getByTestId('guest-signin-popover')).toBeVisible();
  await ownerPage.getByTestId('guest-signin-github-btn').click();
  await expect(ownerPage.getByTestId('account-menu-btn')).toBeVisible();
  await ownerPage.getByTestId('empty-stage-add-blank-btn').click();
  await expect(ownerPage.locator('iframe[data-artboard-id]')).toHaveCount(1);

  // Verify Free plan badge & upgrade CTA in AccountMenu
  await ownerPage.getByTestId('account-menu-btn').click();
  await expect(ownerPage.getByTestId('account-plan-badge')).toHaveText('Free');
  await expect(ownerPage.getByTestId('account-upgrade-pro-btn')).toHaveText('Upgrade to Team');
  await expect(ownerPage.getByTestId('account-upgrade-pro-btn')).toHaveAttribute(
    'href',
    '/upgrade',
  );
  await ownerPage.getByTestId('account-menu-btn').click();

  // Owner enables Share link -> defaults to Interactive Prototype ('app') with Allow Canvas view OFF
  await ownerPage.getByTestId('share-popover-btn').click();
  await ownerPage.getByTestId('share-enabled-toggle').check();
  await expect(ownerPage.getByTestId('share-url-input')).toBeVisible();
  await expect(ownerPage.getByTestId('share-mode-app')).toHaveAttribute('aria-pressed', 'true');
  await expect(ownerPage.getByTestId('share-allow-canvas-toggle')).not.toBeChecked();
  // Enable Allow Canvas view so reviewer can switch between Prototype and Canvas in this flow
  await ownerPage.getByTestId('share-allow-canvas-toggle').check();
  await ownerPage.getByTestId('share-comments-toggle').check();
  const shareUrl = await ownerPage.getByTestId('share-url-input').inputValue();
  expect(shareUrl).toContain('/s/');
  await ownerPage.keyboard.press('Escape');

  // 2. External stakeholder opens /s/:token in a completely unauthenticated context
  const viewerCtx = await browser.newContext();
  const viewerPage = await viewerCtx.newPage();
  await blockExternalNetwork(viewerPage, server.url);

  const guestPostCalls: string[] = [];
  const viewerErrorTracker = trackPageErrors(viewerPage);
  viewerPage.on('request', (req) => {
    if (req.url().includes('/api/auth/guest')) {
      guestPostCalls.push(req.url());
    }
  });

  // AC-4: Fresh visitor lands in Light theme immediately without mutating open-canvas:ui-prefs
  await viewerPage.goto(shareUrl);
  await expect(viewerPage.getByTestId('shared-board-viewer')).toBeVisible();
  expect(guestPostCalls).toEqual([]);
  const initialTheme = await viewerPage.evaluate(() =>
    document.documentElement.getAttribute('data-theme'),
  );
  expect(initialTheme).toBe('light');
  const studioPrefsBefore = await viewerPage.evaluate(() =>
    window.localStorage.getItem('open-canvas:ui-prefs'),
  );
  expect(studioPrefsBefore).toBeNull();

  // Toggle theme to Dark and confirm persistence in open-canvas:shared-theme only
  await viewerPage.getByTestId('shared-theme-toggle-btn').click();
  expect(await viewerPage.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(
    'dark',
  );
  expect(
    await viewerPage.evaluate(() => window.localStorage.getItem('open-canvas:shared-theme')),
  ).toBe('dark');
  expect(
    await viewerPage.evaluate(() => window.localStorage.getItem('open-canvas:ui-prefs')),
  ).toBeNull();
  // Toggle back to Light
  await viewerPage.getByTestId('shared-theme-toggle-btn').click();
  expect(await viewerPage.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(
    'light',
  );

  // Lands in Interactive Prototype (SharedAppPrototypePlayer), fills viewport edge-to-edge, supports inline comment pinning anchored to iframe
  await expect(viewerPage.getByTestId('shared-app-prototype-player')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-mode-prototype-btn')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(viewerPage.getByTestId('shared-app-width-toggle')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-app-restart-btn')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-comment-mode-btn')).toBeVisible();
  const protoBox = await viewerPage.getByTestId('prototype-iframe').boundingBox();
  const vp = viewerPage.viewportSize() ?? { width: 1280, height: 720 };
  expect(protoBox).not.toBeNull();
  expect(protoBox!.x).toBeLessThanOrEqual(1);
  expect(protoBox!.y).toBeLessThanOrEqual(1);
  expect(protoBox!.width).toBeGreaterThanOrEqual(vp.width - 2);
  expect(protoBox!.height).toBeGreaterThanOrEqual(vp.height - 2);

  // 'c' toggles comment mode on, 'Escape' closes inline popover then exits comment mode, and 'Escape' returns to Canvas when canViewCanvas
  await viewerPage.keyboard.press('c');
  await expect(viewerPage.getByTestId('shared-comment-mode-btn')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const protoFrame = viewerPage.frameLocator('[data-testid="prototype-iframe"]');
  await expect(protoFrame.locator('body')).toBeVisible();
  await protoFrame.locator('body').click({ position: { x: 80, y: 120 } });
  await expect(viewerPage.getByTestId('inline-comment-popover')).toBeVisible();
  await viewerPage.keyboard.press('Escape');
  await expect(viewerPage.getByTestId('inline-comment-popover')).toHaveCount(0);
  await viewerPage.keyboard.press('Escape');
  await expect(viewerPage.getByTestId('shared-comment-mode-btn')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await viewerPage.keyboard.press('Escape');
  await expect(viewerPage.getByTestId('shared-canvas-viewport')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-zoom-pill')).toBeVisible();

  // Verify Zoom In / Zoom Out buttons in bottom-right floating zoom pill scale smoothly
  const zoomInBtn = viewerPage.getByRole('button', { name: 'Zoom in' });
  const zoomOutBtn = viewerPage.getByRole('button', { name: 'Zoom out' });
  await zoomInBtn.click();
  const zoomedInPct = Number.parseInt(
    (await viewerPage.getByTestId('shared-zoom-percent').textContent()) ?? '0',
    10,
  );
  expect(zoomedInPct).toBeGreaterThan(10);
  expect(zoomedInPct).toBeLessThan(400);
  await zoomOutBtn.click();
  const zoomedOutPct = Number.parseInt(
    (await viewerPage.getByTestId('shared-zoom-percent').textContent()) ?? '0',
    10,
  );
  expect(zoomedOutPct).toBeLessThan(zoomedInPct);

  // AC-5: Open read-only Single View via header View button, assert no Export menu, toggle Full Screen, close back to Canvas
  const artboardId = await viewerPage
    .locator('iframe[data-artboard-id]')
    .first()
    .getAttribute('data-artboard-id');
  expect(artboardId).toBeTruthy();
  await viewerPage.getByTestId(`artboard-view-btn-${artboardId}`).click();
  await expect(viewerPage.getByTestId('single-view-modal')).toBeVisible();
  await expect(viewerPage.getByTestId('single-view-export-menu-btn')).toHaveCount(0);
  await viewerPage.getByTestId('single-view-mode-fullscreen').click();
  await expect(viewerPage.getByTestId('single-view-exit-fullscreen-btn')).toBeVisible();
  await viewerPage.keyboard.press('Escape');
  await expect(viewerPage.getByTestId('single-view-exit-fullscreen-btn')).toHaveCount(0);
  await viewerPage.getByTestId('single-view-back-btn').click();
  await expect(viewerPage.getByTestId('single-view-modal')).toHaveCount(0);

  // AC-6: Press 'c' to enter Comment mode, wheel zoom over iframe forwards oc:wheel-zoom and zooms canvas
  await viewerPage.keyboard.press('c');
  await expect(viewerPage.getByTestId('shared-comment-mode-btn')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const zoomBeforeWheel = Number.parseInt(
    (await viewerPage.getByTestId('shared-zoom-percent').textContent()) ?? '0',
    10,
  );
  const frame = viewerPage.frameLocator('iframe[data-artboard-id]').first();
  await expect(frame.locator('body')).toBeVisible();
  await frame.locator('body').dispatchEvent('wheel', {
    deltaY: -120,
    ctrlKey: true,
    clientX: 120,
    clientY: 120,
    bubbles: true,
    cancelable: true,
  });
  await expect
    .poll(async () =>
      Number.parseInt(
        (await viewerPage.getByTestId('shared-zoom-percent').textContent()) ?? '0',
        10,
      ),
    )
    .not.toBe(zoomBeforeWheel);

  // Zoom out below 95%, then tap an element in Comment mode -> smoothly zooms in (>= 95%) and opens popover
  for (let i = 0; i < 6; i += 1) {
    await zoomOutBtn.click();
  }
  const zoomBeforePick = Number.parseInt(
    (await viewerPage.getByTestId('shared-zoom-percent').textContent()) ?? '0',
    10,
  );
  expect(zoomBeforePick).toBeLessThan(95);

  // Stakeholder picks an element in Canvas mode (comment mode already active), validates required name & error preservation, and posts comment
  await frame.locator('body').click({ position: { x: 100, y: 100 } });
  await expect(viewerPage.getByTestId('inline-comment-popover')).toBeVisible();
  await expect
    .poll(async () =>
      Number.parseInt(
        (await viewerPage.getByTestId('shared-zoom-percent').textContent()) ?? '0',
        10,
      ),
    )
    .toBeGreaterThanOrEqual(95);
  await viewerPage.getByTestId('inline-comment-input').fill('Make the hero button larger');
  await viewerPage.getByTestId('inline-comment-submit').click();
  await expect(viewerPage.getByTestId('inline-comment-error')).toBeVisible();
  await expect(viewerPage.getByTestId('inline-comment-input')).toHaveValue(
    'Make the hero button larger',
  );
  await viewerPage.getByTestId('inline-comment-author-input').fill('Sarah PM');
  await viewerPage.getByTestId('inline-comment-submit').click();
  await expect(viewerPage.getByTestId('inline-comment-popover')).toHaveCount(0);

  // Mobile viewport check (390x800): floating island controls stay visible with no horizontal overflow
  await viewerPage.setViewportSize({ width: 390, height: 800 });
  await expect(viewerPage.getByTestId('shared-board-viewer')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-mode-canvas-btn')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-comment-mode-btn')).toBeVisible();
  const hasHorizontalOverflow = await viewerPage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
  viewerErrorTracker.assertNoErrors();

  // 3. Owner sees the stakeholder comment live in CommentsPanel
  await ownerPage.getByRole('button', { name: /Comments/i }).click();
  await expect(ownerPage.getByTestId('comment-stakeholder-badge')).toContainText(
    'Sarah PM (Stakeholder)',
  );

  // 4. AC-7: Owner disables Allow Canvas view -> Canvas switcher hides on /s/:token & drawer comment navigates in place
  await ownerPage.getByTestId('share-popover-btn').click();
  await ownerPage.getByTestId('share-allow-canvas-toggle').uncheck();
  await ownerPage.keyboard.press('Escape');

  await viewerPage.setViewportSize({ width: 1280, height: 800 });
  await viewerPage.goto(shareUrl);
  await expect(viewerPage.getByTestId('shared-app-prototype-player')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-mode-canvas-btn')).toHaveCount(0);
  await viewerPage.getByTestId('shared-comments-toggle-btn').click();
  await expect(viewerPage.getByTestId('shared-comments-drawer')).toBeVisible();
  await viewerPage
    .getByTestId('shared-comments-drawer')
    .getByText('Make the hero button larger')
    .click();
  await expect(viewerPage.getByTestId('shared-app-prototype-player')).toBeVisible();
  await expect(viewerPage.getByTestId('shared-canvas-viewport')).toHaveCount(0);

  // 5. Owner rotates link -> old share URL shows Share link unavailable
  await ownerPage.getByTestId('share-popover-btn').click();
  await ownerPage.getByTestId('share-rotate-btn').click();
  await expect(ownerPage.getByTestId('share-url-input')).not.toHaveValue(shareUrl);

  await viewerPage.goto(shareUrl);
  await expect(viewerPage.getByTestId('shared-board-unavailable')).toBeVisible();

  await viewerCtx.close();
  await ownerCtx.close();
});
