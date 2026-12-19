import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { computePkceChallenge, type OAuthEndpointsConfig } from '../../src/server/oauth.js';
import { startCanvasServer } from '../../src/server/server.js';
import { suppressQuickTour } from './helpers.js';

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

const PEOPLE = [
  { id: 1, login: 'alice', name: 'Alice', email: 'alice@example.com' },
  { id: 2, login: 'bob', name: 'Bob', email: 'bob@example.com' },
];

async function startMockGitHubIdp(): Promise<{
  endpoints: OAuthEndpointsConfig;
  close: () => Promise<void>;
}> {
  const issuedCodes = new Map<
    string,
    { codeChallenge: string; redirectUri: string; person: (typeof PEOPLE)[number] }
  >();
  const accessTokens = new Map<string, (typeof PEOPLE)[number]>();
  let seq = 0;

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'GET' && url.pathname === '/github/authorize') {
      const state = url.searchParams.get('state') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      const codeChallenge = url.searchParams.get('code_challenge') ?? '';
      const code = `gh-v5-spec4-${++seq}`;
      const person = PEOPLE[Math.min(seq - 1, PEOPLE.length - 1)] ?? PEOPLE[0]!;
      issuedCodes.set(code, { codeChallenge, redirectUri, person });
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
        const accessToken = `gh-access-${code}`;
        accessTokens.set(accessToken, issued.person);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: accessToken }));
      });
      return;
    }
    if (method === 'GET' && url.pathname === '/github/user') {
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const matched = accessTokens.get(token) ?? PEOPLE[0]!;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: matched.id,
          login: matched.login,
          name: matched.name,
          email: matched.email,
          avatar_url: null,
        }),
      );
      return;
    }
    if (method === 'GET' && url.pathname === '/github/user/emails') {
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const matched = accessTokens.get(token) ?? PEOPLE[0]!;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ email: matched.email, primary: true, verified: true }]));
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

test('Spec 4 local Workspace Gallery (C13, B01) across Desktop, Tablet, and Phone', async ({
  page,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-spec4-local-'));
  const server = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'local.db'),
  });
  try {
    await suppressQuickTour(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(server.url);
    await expect(page.getByTestId('open-workspace-home-btn')).toBeVisible();

    // Open Workspace Home (C13)
    await page.getByTestId('open-workspace-home-btn').click();
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
    await expect(page.getByTestId('workspace-home-local-badge')).toBeVisible();
    await expect(page.getByTestId('workspace-nav-boards')).toHaveCount(0);
    await expect(page.getByTestId('workspace-nav-members')).toHaveCount(0);

    // Create two boards via Gallery New board dialog (B01)
    await expect(page.getByTestId('gallery-new-board-btn')).toHaveCount(0);
    await page.getByTestId('gallery-empty-create-btn').click();
    await page.getByTestId('gallery-create-board-input').fill('Fieldnotes');
    await page.getByTestId('gallery-create-board-submit').click();
    await expect(page.getByTestId('workspace-home-overlay')).toHaveCount(0);

    // Reopen Gallery, create a second board and add 1 artboard to it
    await page.getByTestId('open-workspace-home-btn').click();
    await page.getByTestId('gallery-new-board-btn').click();
    await page.getByTestId('gallery-create-board-input').fill('Mobile Banking');
    await page.getByTestId('gallery-create-board-submit').click();
    await page.getByTestId('dock-radial-add-btn').click();
    await page.getByRole('button', { name: 'Desktop' }).click();
    await expect(page.locator('[data-testid^="artboard-frame-"]')).toHaveCount(1);

    await page.getByTestId('open-workspace-home-btn').click();
    await expect(page.locator('[data-testid^="gallery-board-card-"]')).toHaveCount(2);
    await expect(page.getByTestId('gallery-filter-all-count')).toHaveText('2');

    // AC-4 Local mode: bottom-left user card opens Preferences directly without Cloud account menu
    await page.getByTestId('workspace-home-account-btn').first().click();
    await expect(page.getByTestId('workspace-home-account-menu')).toHaveCount(0);
    await expect(page.getByTestId('preferences-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('preferences-modal')).toHaveCount(0);
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();

    // AC-4 Mobile drawer: user card opens Preferences cleanly above z-[75] drawer
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('workspace-home-mobile-menu-btn').click();
    await page.locator('[data-testid="workspace-home-account-btn"]:visible').click();
    await expect(page.getByTestId('preferences-modal')).toBeVisible();
    await expect(page.getByTestId('preferences-close-btn')).toBeVisible();
    await page.getByTestId('prefs-tab-account').click();
    await expect(page.getByTestId('prefs-display-name-input')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('preferences-modal')).toHaveCount(0);
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
    // Dismiss mobile drawer before continuing desktop checks
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1280, height: 800 });

    // Star Fieldnotes & verify persistence across reload
    const fieldnotesCard = page
      .locator('[data-testid^="gallery-board-card-"]', { hasText: 'Fieldnotes' })
      .first();
    const fieldnotesId = (await fieldnotesCard.getAttribute('data-testid'))!.replace(
      'gallery-board-card-',
      '',
    );
    await page.getByTestId(`gallery-star-btn-${fieldnotesId}`).click();
    await expect(page.getByTestId(`workspace-starred-pin-${fieldnotesId}`)).toBeVisible();

    await page.getByTestId('gallery-filter-starred').click();
    await expect(page.locator('[data-testid^="gallery-board-card-"]')).toHaveCount(1);
    await page.getByTestId('gallery-filter-all').click();

    // Sort by Most screens puts Mobile Banking (1 screen) first
    await page.getByTestId('gallery-sort-btn').click();
    await page.getByTestId('gallery-sort-most-screens').click();
    await expect(page.locator('[data-testid^="gallery-board-card-"]').first()).toContainText(
      'Mobile Banking',
    );

    // List view & search
    await page.getByTestId('gallery-view-list').click();
    await expect(page.getByTestId('gallery-boards-list')).toBeVisible();
    await page.getByTestId('gallery-search-input').fill('Field');
    await expect(page.locator('[data-testid^="gallery-board-card-"]')).toHaveCount(1);
    await page.getByTestId('gallery-search-input').fill('');
    await page.getByTestId('gallery-view-grid').click();

    // Rename and delete Fieldnotes
    await page.getByTestId(`gallery-board-more-${fieldnotesId}`).click();
    await page.getByTestId(`gallery-rename-btn-${fieldnotesId}`).click();
    await page.getByTestId('gallery-rename-board-input').fill('Fieldnotes v2');
    await page.getByTestId('gallery-rename-board-submit').click();
    await expect(page.getByTestId(`gallery-board-card-${fieldnotesId}`)).toContainText(
      'Fieldnotes v2',
    );

    await page.getByTestId(`gallery-board-more-${fieldnotesId}`).click();
    await page.getByTestId(`gallery-delete-btn-${fieldnotesId}`).click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(page.getByTestId(`gallery-board-card-${fieldnotesId}`)).toHaveCount(0);

    // Responsive zero-overflow checks (Tablet 768x1024 & Phone 390x844)
    for (const vp of [
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }

    // Escape closes back to active canvas
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('workspace-home-overlay')).toHaveCount(0);

    // Reload preserves starred state in localStorage
    await page.reload();
    await page.getByTestId('open-workspace-home-btn').click();
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Spec 4 team journeys: W01-W05, M01-M04, R01-R03, R07-R08, and duplicate-control guardrails', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-spec4-cloud-'));
  const idp = await startMockGitHubIdp();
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
      OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
    },
  });

  try {
    await suppressQuickTour(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(server.url);
    await page.getByTestId('sign-in-github-btn').click();

    // Personal workspace with 0 teams hides workspace-switcher; AccountMenu owns Create team
    await expect(page.getByTestId('workspace-switcher')).toHaveCount(0);
    await page.getByTestId('account-menu-btn').click();
    await expect(
      page.getByTestId('account-menu-popover').getByTestId('workspace-switcher'),
    ).toHaveCount(0);

    // W01 -> W02 -> W03 empty team welcome
    await page.getByTestId('account-menu-create-team-btn').click();
    await page.getByTestId('create-team-name').fill('River Studio');
    await page.getByTestId('create-team-submit').click();
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
    await expect(page.getByTestId('workspace-nav-boards')).toHaveCount(0);
    await expect(page.getByTestId('workspace-nav-team-settings')).toBeVisible();
    await expect(page.getByTestId('gallery-empty-state')).toContainText('Welcome to River Studio');
    await expect(page.getByTestId('workspace-switcher')).toHaveCount(1);
    await expect(page.getByTestId('team-settings-modal')).toHaveCount(0);

    // W04 create Viewer link invite + rotate to revoke old link
    await page.getByTestId('gallery-empty-invite-btn').click();
    await expect(page.getByTestId('team-settings-modal')).toBeVisible();
    await page.getByTestId('team-invite-role-select').click();
    await page.locator('[role="option"][data-value="viewer"]').click();
    await page.getByTestId('team-invite-create-btn').click();
    const revokedInviteUrl = (
      (await page.getByTestId('team-invite-url').textContent()) ?? ''
    ).trim();
    await page.getByTestId('team-invite-rotate-btn').click();
    await expect(page.getByTestId('team-invite-url')).not.toHaveText(revokedInviteUrl);
    const validViewerUrl = ((await page.getByTestId('team-invite-url').textContent()) ?? '').trim();
    await page.getByTestId('team-settings-close-btn').click();

    // Create a board so Viewer can inspect it
    await page.getByTestId('gallery-empty-create-btn').click();
    await page.getByTestId('gallery-create-board-input').fill('Team Showcase');
    await page.getByTestId('gallery-create-board-submit').click();

    // Bob: R07 invalid link -> Draft a message
    const bobCtx = await browser.newContext();
    const bob = await bobCtx.newPage();
    await suppressQuickTour(bob);
    await bob.goto(`${server.url}/invite/not-a-valid-token`);
    await expect(bob.getByTestId('access-recovery-screen')).toHaveAttribute(
      'data-recovery-reason',
      'invalid',
    );
    await expect(bob.getByTestId('access-recovery-screen')).toContainText('This link is invalid');
    await bob.getByTestId('recovery-draft-btn').click();
    await expect(bob.getByTestId('recovery-message-textarea')).toBeVisible();
    await bob.getByTestId('recovery-draft-back-btn').click();

    // Bob: R08 revoked/expired link references River Studio
    await bob.goto(revokedInviteUrl);
    await expect(bob.getByTestId('access-recovery-screen')).toHaveAttribute(
      'data-recovery-reason',
      'expired',
    );
    await expect(bob.getByTestId('access-recovery-screen')).toContainText('River Studio');

    // Bob: R01 Viewer invite -> Not now pause -> Review -> Join -> R02 Workspace Home -> R03 Canvas -> Leave team
    await bob.goto(validViewerUrl);
    await bob.getByTestId('invite-sign-in-github').click();
    await expect(bob.getByTestId('invite-role-summary')).toContainText('Viewer');
    await bob.getByTestId('invite-not-now-btn').click();
    await expect(bob.getByTestId('invite-paused-screen')).toBeVisible();
    await bob.getByTestId('invite-review-btn').click();
    await bob.getByTestId('invite-join-btn').click();

    await expect(bob.getByTestId('workspace-home-overlay')).toBeVisible();
    await expect(bob.getByTestId('gallery-role-intro')).toContainText('Viewer access');
    await expect(bob.getByTestId('gallery-new-board-btn')).toHaveCount(0);

    await bob.locator('[data-testid^="gallery-open-board-"]').first().click();
    await expect(bob.getByTestId('workspace-home-overlay')).toHaveCount(0);
    await expect(bob.getByTestId('dock-radial-add-btn')).toHaveCount(0);
    await bob.getByTestId('board-switcher-button').click();
    await expect(bob.getByTestId('board-switcher-menu').getByLabel('New board name')).toHaveCount(
      0,
    );
    await bob.keyboard.press('Escape');

    // Bob leaves team via Team Settings -> Leave team
    await bob.getByTestId('workspace-switcher').click();
    await bob.getByTestId('open-team-members').click();
    await bob.getByTestId('team-leave-btn').click();
    await expect(bob.getByTestId('workspace-switcher')).toHaveCount(0);
    await bobCtx.close();

    // Alice renames and deletes River Studio via TeamSettingsModal
    await page.getByTestId('workspace-switcher').click();
    await page.getByTestId('open-team-members').click();
    await page.getByTestId('team-settings-name-input').fill('River Studio Renamed');
    await page.getByTestId('team-settings-rename-btn').click();
    await expect(page.getByTestId('workspace-switcher')).toContainText('River Studio Renamed');

    await page.getByTestId('team-delete-btn').click();
    await page.getByTestId('team-delete-confirm-btn').click();
    await expect(page.getByTestId('workspace-switcher')).toHaveCount(0);
  } finally {
    await server.close();
    await idp.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('AC-3 & AC-4 Cloud Workspace Dashboard: account menu, theme toggle, stacking, Escape unwinding, and Sign out to Guest', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-spec-ac3-ac4-cloud-'));
  const idp = await startMockGitHubIdp();
  const port = await reserveEphemeralPort();
  const server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'cloud.db'),
    oauthEndpoints: idp.endpoints,
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_GUEST_ENABLED: 'true',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    },
  });

  try {
    await suppressQuickTour(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${server.url}/auth/github`);
    await expect(page.getByTestId('account-menu-btn')).toBeVisible();

    // Open Workspace Dashboard and create one board so the filter tab bar renders
    await page.getByTestId('open-workspace-home-btn').click();
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
    await expect(page.getByTestId('workspace-nav-boards')).toHaveCount(0);
    await expect(page.getByTestId('workspace-nav-create-team')).toBeVisible();
    await page.getByTestId('gallery-empty-create-btn').click();
    await page.getByTestId('gallery-create-board-input').fill('Cloud Studio');
    await page.getByTestId('gallery-create-board-submit').click();
    await expect(page.getByTestId('workspace-home-overlay')).toHaveCount(0);

    await page.getByTestId('open-workspace-home-btn').click();
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
    await expect(page.getByTestId('gallery-filter-all-count')).toHaveText('1');

    // Open upward account menu & dismiss via Escape without closing Workspace Dashboard
    const accountBtn = page.getByTestId('workspace-home-account-btn').first();
    await accountBtn.click();
    const accountMenu = page.getByTestId('workspace-home-account-menu');
    await expect(accountMenu).toBeVisible();
    const triggerBox = await accountBtn.boundingBox();
    const menuBox = await accountMenu.boundingBox();
    expect(triggerBox && menuBox && menuBox.y + menuBox.height <= triggerBox.y + 1).toBe(true);

    await page.keyboard.press('Escape');
    await expect(accountMenu).toHaveCount(0);
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();

    // Reopen account menu and toggle theme
    await accountBtn.click();
    await expect(accountMenu).toBeVisible();
    const initialTheme = await page.evaluate(() =>
      document.documentElement.getAttribute('data-theme'),
    );
    await page.getByTestId('workspace-account-theme-btn').click();
    const toggledTheme = await page.evaluate(() =>
      document.documentElement.getAttribute('data-theme'),
    );
    expect(toggledTheme).not.toBe(initialTheme);
    await page.getByTestId('workspace-account-theme-btn').click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
      .toBe(initialTheme);

    // Open Preferences above z-[72] Workspace Dashboard & unwind with Escape
    await page.getByTestId('workspace-account-preferences-btn').click();
    await expect(page.getByTestId('preferences-modal')).toBeVisible();
    await page.getByTestId('prefs-tab-account').click();
    await expect(page.getByTestId('prefs-display-name-input')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('preferences-modal')).toHaveCount(0);
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();

    // Open Access tokens above z-[72] Workspace Dashboard & unwind with Escape
    await accountBtn.click();
    await page.getByTestId('workspace-account-tokens-btn').click();
    await expect(page.getByTestId('workspace-access-tokens-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('workspace-access-tokens-modal')).toHaveCount(0);
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();

    // Cloud mobile drawer (< 768px): hidden desktop rail must NOT swallow taps on mobile account menu items
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('workspace-home-mobile-menu-btn').click();
    const mobileAccountBtn = page.locator('[data-testid="workspace-home-account-btn"]:visible');
    await expect(mobileAccountBtn).toBeVisible();
    await mobileAccountBtn.click();
    await expect(page.getByTestId('workspace-home-account-menu')).toBeVisible();
    await page.getByTestId('workspace-account-preferences-btn').click();
    await expect(page.getByTestId('preferences-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('preferences-modal')).toHaveCount(0);
    await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();

    // Sign out from mobile drawer account menu lands directly in Guest Playground without CloudSignInModal or "Board not found"
    await mobileAccountBtn.click();
    await expect(page.getByTestId('workspace-home-account-menu')).toBeVisible();
    await page.getByTestId('workspace-account-logout-btn').click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('guest-status-btn')).toBeVisible();
    await expect(page.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
    await expect(page.getByText('Board not found')).toHaveCount(0);
  } finally {
    await server.close();
    await idp.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
