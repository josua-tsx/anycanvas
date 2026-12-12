import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';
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

test('cloud mode with Vision configured: Guest, Free personal, Free team non-owner, and Pro personal AccountMenu states (AC-5)', async ({
  browser,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-vision-on-'));
  const port = await reserveEphemeralPort();
  const server: CanvasServerHandle = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...CLOUD_TEST_OAUTH_ENV,
      OPEN_CANVAS_VISION_URL: 'http://127.0.0.1:4322',
      OPEN_CANVAS_VISION_TOKEN: 'e2e-vision-token',
    },
  });

  try {
    // 1. Guest session shows GuestStatusMenu with zero AccountMenu/Vision status chrome
    const guestCtx = await browser.newContext();
    const guestPage = await guestCtx.newPage();
    await blockExternalNetwork(guestPage, server.url);
    await suppressQuickTour(guestPage);
    await guestPage.goto(server.url);
    await expect(guestPage.getByTestId('guest-status-btn')).toBeVisible();
    await expect(guestPage.getByTestId('account-menu-btn')).toHaveCount(0);
    await expect(guestPage.getByTestId('account-vision-status')).toHaveCount(0);
    await guestCtx.close();

    // 2. Signed-in Free personal user sees Cloud AI Vision in upgrade notice
    const ownerSession = createCloudTestSession(server.authStore, {
      providerUserId: 'vision-owner',
      email: 'owner@example.com',
      name: 'Vision Owner',
    });
    const ownerCtx = await browser.newContext();
    await ownerCtx.addCookies([{ ...ownerSession.cookie, url: server.url }]);
    const ownerPage = await ownerCtx.newPage();
    await blockExternalNetwork(ownerPage, server.url);
    await suppressQuickTour(ownerPage);
    await ownerPage.goto(server.url);
    await expect(ownerPage.getByTestId('account-menu-btn')).toBeVisible();
    await ownerPage.getByTestId('account-menu-btn').click();
    await expect(ownerPage.getByTestId('account-plan-badge')).toHaveText('Free');
    await expect(ownerPage.getByTestId('account-vision-status')).toHaveCount(0);
    await ownerPage.getByTestId('account-upgrade-pro-btn').click();
    await expect(ownerPage.getByTestId('account-upgrade-notice')).toHaveText(
      'Pro upgrades coming soon (100 boards, 5 GB assets, Cloud AI Vision).',
    );

    // 3. Non-owner Free team member keeps owner-only upgrade message (no self-serve CTA)
    const teamOwnerSession = createCloudTestSession(server.authStore, {
      providerUserId: 'vision-team-owner',
      email: 'teamowner@example.com',
      name: 'Team Owner',
    });
    server.authStore.reconcileOwnerWorkspacePlans(
      teamOwnerSession.user.id,
      new Set(['teamowner@example.com']),
    );
    const team = server.authStore.createTeamWorkspace({
      userId: teamOwnerSession.user.id,
      sessionId: teamOwnerSession.sessionId,
      name: 'Free Studio',
      maxTeams: 5,
    });
    server.authStore.reconcileOwnerWorkspacePlans(teamOwnerSession.user.id, new Set());
    const memberSession = createCloudTestSession(server.authStore, {
      providerUserId: 'vision-member',
      email: 'member@example.com',
      name: 'Team Member',
    });
    server.authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: memberSession.user.id,
      role: 'editor',
    });
    server.authStore.switchSessionWorkspace({
      sessionId: memberSession.sessionId,
      userId: memberSession.user.id,
      workspaceId: team.workspace.id,
    });

    const memberCtx = await browser.newContext();
    await memberCtx.addCookies([{ ...memberSession.cookie, url: server.url }]);
    const memberPage = await memberCtx.newPage();
    await blockExternalNetwork(memberPage, server.url);
    await suppressQuickTour(memberPage);
    await memberPage.goto(server.url);
    await expect(memberPage.getByTestId('account-menu-btn')).toBeVisible();
    await memberPage.getByTestId('account-menu-btn').click();
    await expect(memberPage.getByTestId('account-plan-badge')).toHaveText('Free');
    await expect(memberPage.getByTestId('account-upgrade-owner-only')).toBeVisible();
    await expect(memberPage.getByTestId('account-upgrade-pro-btn')).toHaveCount(0);
    await expect(memberPage.getByTestId('account-vision-status')).toHaveCount(0);
    await memberCtx.close();

    // 4. Pro personal user sees Cloud AI Vision Enabled in AccountMenu
    server.authStore.reconcileOwnerWorkspacePlans(
      ownerSession.user.id,
      new Set(['owner@example.com']),
    );
    await ownerPage.reload();
    await expect(ownerPage.getByTestId('account-menu-btn')).toBeVisible();
    await ownerPage.getByTestId('account-menu-btn').click();
    await expect(ownerPage.getByTestId('account-plan-badge')).toHaveText('Pro');
    await expect(ownerPage.getByTestId('account-vision-status')).toBeVisible();
    await expect(ownerPage.getByTestId('account-vision-status')).toContainText('Cloud AI Vision');
    await expect(ownerPage.getByTestId('account-vision-status')).toContainText('Enabled');
    await expect(ownerPage.getByTestId('account-upgrade-pro-btn')).toHaveCount(0);
    await ownerCtx.close();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('cloud mode without Vision configured: Free and Pro AccountMenu omit Cloud AI Vision copy (AC-5)', async ({
  browser,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-vision-off-'));
  const port = await reserveEphemeralPort();
  const server: CanvasServerHandle = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...CLOUD_TEST_OAUTH_ENV,
    },
  });

  try {
    const userSession = createCloudTestSession(server.authStore, {
      providerUserId: 'no-vision-user',
      email: 'novision@example.com',
      name: 'No Vision User',
    });
    const ctx = await browser.newContext();
    await ctx.addCookies([{ ...userSession.cookie, url: server.url }]);
    const page = await ctx.newPage();
    await blockExternalNetwork(page, server.url);
    await suppressQuickTour(page);
    await page.goto(server.url);
    await page.getByTestId('account-menu-btn').click();
    await expect(page.getByTestId('account-plan-badge')).toHaveText('Free');
    await page.getByTestId('account-upgrade-pro-btn').click();
    await expect(page.getByTestId('account-upgrade-notice')).toHaveText(
      'Pro upgrades coming soon (100 boards, 5 GB assets).',
    );

    server.authStore.reconcileOwnerWorkspacePlans(
      userSession.user.id,
      new Set(['novision@example.com']),
    );
    await page.reload();
    await page.getByTestId('account-menu-btn').click();
    await expect(page.getByTestId('account-plan-badge')).toHaveText('Pro');
    await expect(page.getByTestId('account-vision-status')).toHaveCount(0);
    await ctx.close();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('local mode hides AccountMenu and adds zero vision chrome (AC-5)', async ({ page }) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-vision-local-'));
  const local = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'local.db'),
  });
  try {
    await suppressQuickTour(page);
    await page.goto(local.url);
    await expect(page.getByTestId('canvas-top-bar')).toBeVisible();
    await expect(page.getByTestId('account-menu-btn')).toHaveCount(0);
    await expect(page.getByTestId('guest-status-btn')).toHaveCount(0);
    await expect(page.getByTestId('account-vision-status')).toHaveCount(0);
  } finally {
    await local.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
