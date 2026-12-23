import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';
import { blockExternalNetwork, suppressQuickTour } from './helpers.js';

const SCREENSHOT_DIR = 'tests/e2e/__screenshots__/team-admin-access';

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

test('admin Team Access tab: env-allowlist lock, grant, revoke, filter pills, and Light/Dark screenshots (AC-4)', async ({
  browser,
}) => {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-team-admin-'));
  const port = await reserveEphemeralPort();
  const server: CanvasServerHandle = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...CLOUD_TEST_OAUTH_ENV,
      OPEN_CANVAS_ADMIN_EMAILS: 'admin@anycanvas.cloud',
      OPEN_CANVAS_PRO_EMAILS: 'josua@anycanvas.cloud',
    },
  });

  try {
    const admin = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-admin-e2e',
      email: 'admin@anycanvas.cloud',
      name: 'Admin User',
    });
    createCloudTestSession(server.authStore, {
      providerUserId: 'gh-env-e2e',
      email: 'josua@anycanvas.cloud',
      name: 'Josua Gono',
    });
    createCloudTestSession(server.authStore, {
      providerUserId: 'gh-maya-e2e',
      email: 'maya@studio.dev',
      name: 'Maya Santos',
    });
    const legacy = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-alex-e2e',
      email: 'alex@product.io',
      name: 'Alex Rivera',
    });
    server.authStore
      .getDatabase()
      .prepare('UPDATE users SET pro_source = ?, pro_expires_at = ? WHERE id = ?')
      .run('manual_payment', '2027-01-15T00:00:00.000Z', legacy.user.id);

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies([{ ...admin.cookie, url: server.url }]);
    const page = await ctx.newPage();
    await blockExternalNetwork(page, server.url);
    await suppressQuickTour(page);

    await page.goto(`${server.url}/admin`);
    await expect(page.getByTestId('admin-dashboard-page')).toBeVisible();
    await expect(page.getByTestId('admin-tab-team')).toBeVisible();
    await expect(page.getByTestId('admin-team-access-tab')).toBeVisible();

    // Env-allowlisted row shows tag with no inline Revoke button
    const envRow = page.getByTestId('admin-team-row-josua@anycanvas.cloud');
    await expect(envRow).toBeVisible();
    await expect(envRow).toContainText('Env allowlist');
    await expect(envRow).toContainText('Managed by env');
    await expect(page.getByTestId('admin-team-revoke-josua@anycanvas.cloud')).toHaveCount(0);

    // Legacy timed row shows expiry and Revoke button
    const legacyRow = page.getByTestId('admin-team-row-alex@product.io');
    await expect(legacyRow).toBeVisible();
    await expect(legacyRow).toContainText('Legacy timed');
    await expect(legacyRow).toContainText('Until Jan 15, 2027');

    // Grant permanent Team access to Maya
    await page.getByTestId('admin-team-email-input').fill('maya@studio.dev');
    await page.getByTestId('admin-grant-team-btn').click();
    await expect(page.getByTestId('admin-team-action-notice')).toContainText(
      'Granted permanent Team access to maya@studio.dev.',
    );

    const mayaRow = page.getByTestId('admin-team-row-maya@studio.dev');
    await expect(mayaRow).toBeVisible();
    await expect(mayaRow).toContainText('Admin grant');
    await expect(mayaRow).toContainText('Permanent');
    await expect(page.getByTestId('admin-team-total-count')).toHaveText('3');

    // Clear notice so visual screenshots match clean resting state
    await page.reload();
    await expect(page.getByTestId('admin-team-row-maya@studio.dev')).toBeVisible();

    // Capture Dark theme screenshot
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await page.waitForTimeout(300);
    await page.screenshot({
      path: join(SCREENSHOT_DIR, 'admin-team-access-dark.png'),
      fullPage: true,
    });

    // Capture Light theme screenshot
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await page.waitForTimeout(300);
    await page.screenshot({
      path: join(SCREENSHOT_DIR, 'admin-team-access-light.png'),
      fullPage: true,
    });

    // Test filter pills
    await page.getByTestId('admin-team-filter-admin_grant').click();
    await expect(page.getByTestId('admin-team-row-maya@studio.dev')).toBeVisible();
    await expect(page.getByTestId('admin-team-row-josua@anycanvas.cloud')).toHaveCount(0);

    await page.getByTestId('admin-team-filter-env_allowlist').click();
    await expect(page.getByTestId('admin-team-row-josua@anycanvas.cloud')).toBeVisible();
    await expect(page.getByTestId('admin-team-row-maya@studio.dev')).toHaveCount(0);

    await page.getByTestId('admin-team-filter-all').click();
    await expect(page.getByTestId('admin-team-total-count')).toHaveText('3');

    // Test inline revoke on Maya
    await page.getByTestId('admin-team-revoke-maya@studio.dev').click();
    await expect(page.getByTestId('admin-team-action-notice')).toContainText(
      'Revoked Team access for maya@studio.dev.',
    );
    await expect(page.getByTestId('admin-team-row-maya@studio.dev')).toHaveCount(0);
    await expect(page.getByTestId('admin-team-total-count')).toHaveText('2');

    // Test revoking env-allowlisted user shows error
    await page.getByTestId('admin-team-email-input').fill('josua@anycanvas.cloud');
    await page.getByTestId('admin-revoke-team-btn').click();
    await expect(page.getByTestId('admin-team-action-error')).toContainText(
      'OPEN_CANVAS_PRO_EMAILS',
    );

    await ctx.close();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('/upgrade page: Free owner, Free user in teammate Team workspace, active Team owner, mailto + copy email, and Light/Dark screenshots (AC-2, AC-5)', async ({
  browser,
}) => {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-upgrade-team-'));
  const port = await reserveEphemeralPort();
  const server: CanvasServerHandle = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...CLOUD_TEST_OAUTH_ENV,
      OPEN_CANVAS_SUPPORT_EMAIL: 'hello@anycanvas.cloud',
      OPEN_CANVAS_PRO_EMAILS: 'owner@anycanvas.cloud',
    },
  });

  try {
    const freeOwner = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-free-upgrade',
      email: 'free@studio.dev',
      name: 'Josua',
    });
    const teamOwner = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-team-owner-upgrade',
      email: 'owner@anycanvas.cloud',
      name: 'Team Owner',
    });
    server.authStore.reconcileOwnerWorkspacePlans(
      teamOwner.user.id,
      new Set(['owner@anycanvas.cloud']),
    );
    const team = server.authStore.createTeamWorkspace({
      userId: teamOwner.user.id,
      sessionId: teamOwner.sessionId,
      name: 'AnyCanvas Team',
      maxTeams: 5,
    });
    const freeMemberInTeam = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-free-member-upgrade',
      email: 'member@studio.dev',
      name: 'Free Member',
    });
    server.authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: freeMemberInTeam.user.id,
      role: 'editor',
    });
    server.authStore.switchSessionWorkspace({
      sessionId: freeMemberInTeam.sessionId,
      userId: freeMemberInTeam.user.id,
      workspaceId: team.workspace.id,
    });

    // 1. Free owner sees Free vs Team comparison with updated limits, mailto, no price/Maya QR
    const freeCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await freeCtx.addCookies([{ ...freeOwner.cookie, url: server.url }]);
    const freePage = await freeCtx.newPage();
    await blockExternalNetwork(freePage, server.url);
    await suppressQuickTour(freePage);
    await freePage.goto(`${server.url}/upgrade`);
    await expect(freePage.getByTestId('upgrade-team-page')).toBeVisible();
    await expect(freePage.getByTestId('pricing-card-free')).toContainText('20 boards');
    await expect(freePage.getByTestId('pricing-card-free')).toContainText('100 artboards');
    await expect(freePage.getByTestId('pricing-card-team')).toContainText('100 boards');
    await expect(freePage.getByTestId('pricing-card-team')).toContainText('250 artboards');
    await expect(freePage.getByTestId('pricing-card-team')).toContainText('Cloud AI Vision');
    await expect(freePage.getByTestId('contact-upgrade-btn')).toHaveAttribute(
      'href',
      /^mailto:hello@anycanvas\.cloud\?subject=/,
    );
    await expect(freePage.getByTestId('upgrade-support-email')).toHaveText('hello@anycanvas.cloud');
    const bodyText = await freePage.locator('body').textContent();
    expect(bodyText).not.toMatch(/₱499|Maya|Payment under review|Renew Pro/i);

    // Capture Dark & Light screenshots of /upgrade
    await freePage.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
    });
    await freePage.waitForTimeout(300);
    await freePage.screenshot({
      path: join(SCREENSHOT_DIR, 'upgrade-team-dark.png'),
      fullPage: true,
    });

    await freePage.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await freePage.waitForTimeout(300);
    await freePage.screenshot({
      path: join(SCREENSHOT_DIR, 'upgrade-team-light.png'),
      fullPage: true,
    });
    await freeCtx.close();

    // 2. Free user viewing teammate's Team workspace still sees Contact to upgrade (personalPlan='free')
    const memberCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await memberCtx.addCookies([{ ...freeMemberInTeam.cookie, url: server.url }]);
    const memberPage = await memberCtx.newPage();
    await blockExternalNetwork(memberPage, server.url);
    await suppressQuickTour(memberPage);
    await memberPage.goto(`${server.url}/upgrade`);
    await expect(memberPage.getByTestId('contact-upgrade-btn')).toBeVisible();
    await expect(memberPage.getByTestId('team-plan-active-banner')).toHaveCount(0);
    await memberCtx.close();

    // 3. Active Team owner sees "Team plan active" with no payment/renewal UI
    const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ownerCtx.addCookies([{ ...teamOwner.cookie, url: server.url }]);
    const ownerPage = await ownerCtx.newPage();
    await blockExternalNetwork(ownerPage, server.url);
    await suppressQuickTour(ownerPage);
    await ownerPage.goto(`${server.url}/upgrade`);
    await expect(ownerPage.getByTestId('team-plan-active-banner')).toContainText(
      'Team plan active',
    );
    await expect(ownerPage.getByTestId('contact-upgrade-btn')).toHaveCount(0);
    await ownerCtx.close();

    // 4. Guest visitor sees sign-in modal with Team copy
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guestPage = await guestCtx.newPage();
    await blockExternalNetwork(guestPage, server.url);
    await suppressQuickTour(guestPage);
    await guestPage.goto(`${server.url}/upgrade`);
    await expect(guestPage.locator('body')).toContainText('upgrade your workspace to Team');
    await guestCtx.close();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('/upgrade fallback without supportEmail opens Help & Feedback modal; Local mode returns 404 (AC-2)', async ({
  browser,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-upgrade-nosupport-'));
  const cloudPort = await reserveEphemeralPort();
  const cloudServer: CanvasServerHandle = await startCanvasServer({
    port: cloudPort,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'cloud.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${cloudPort}`,
      ...CLOUD_TEST_OAUTH_ENV,
    },
  });

  const localPort = await reserveEphemeralPort();
  const localServer: CanvasServerHandle = await startCanvasServer({
    port: localPort,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'local.db'),
    env: {
      OPEN_CANVAS_MODE: 'local',
    },
  });

  try {
    const user = createCloudTestSession(cloudServer.authStore, {
      providerUserId: 'gh-nosupport-user',
      email: 'nosupport@studio.dev',
      name: 'No Support User',
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies([{ ...user.cookie, url: cloudServer.url }]);
    const page = await ctx.newPage();
    await blockExternalNetwork(page, cloudServer.url);
    await suppressQuickTour(page);
    await page.goto(`${cloudServer.url}/upgrade`);
    await page.getByTestId('contact-upgrade-btn').click();
    await expect(page.getByTestId('help-feedback-modal')).toBeVisible();
    await ctx.close();

    // Local mode returns 404 + NotFoundPage
    const localCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const localPage = await localCtx.newPage();
    await blockExternalNetwork(localPage, localServer.url);
    const res = await localPage.goto(`${localServer.url}/upgrade`);
    expect(res?.status()).toBe(404);
    await expect(localPage.getByTestId('not-found-page')).toBeVisible();
    await localCtx.close();
  } finally {
    await cloudServer.close();
    await localServer.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
