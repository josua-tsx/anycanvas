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
