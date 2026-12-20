import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';
import { blockExternalNetwork, suppressQuickTour } from './helpers.js';

// Valid 1x1 PNG buffer
const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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

async function startCloudServer(tempDir: string, adminEmail = 'admin@example.com') {
  const port = await reserveEphemeralPort();
  const server: CanvasServerHandle = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...CLOUD_TEST_OAUTH_ENV,
      OPEN_CANVAS_ADMIN_EMAILS: adminEmail,
      OPEN_CANVAS_PRO_EMAILS: 'envpro@example.com',
    },
  });
  return server;
}

test('unauthenticated and guest visitors see sign-in gate on /upgrade and stealth 404 on /admin and unknown routes without guest bootstrap (AC-2, AC-5)', async ({
  browser,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-pro-gate-'));
  const server = await startCloudServer(tempDir);

  try {
    // /upgrade still shows sign-in gate with returnTo=/upgrade without guest bootstrap
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await blockExternalNetwork(page, server.url);
      await suppressQuickTour(page);

      const guestPostCalls: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('/api/auth/guest')) {
          guestPostCalls.push(req.url());
        }
      });

      await page.goto(`${server.url}/upgrade`);
      await expect(page.getByTestId('cloud-sign-in-modal')).toBeVisible();
      await expect(page.getByTestId('sign-in-github-btn')).toHaveAttribute(
        'href',
        '/auth/github?returnTo=%2Fupgrade',
      );
      expect(guestPostCalls).toEqual([]);
      await ctx.close();
    }

    // /admin and /does-not-exist return identical stealth 404 without guest bootstrap, auth/me, or admin chunk
    for (const targetPath of ['/admin', '/does-not-exist']) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await blockExternalNetwork(page, server.url);
      await suppressQuickTour(page);

      const guestPostCalls: string[] = [];
      const authMeCalls: string[] = [];
      const adminChunkCalls: string[] = [];
      page.on('request', (req) => {
        const url = req.url();
        if (url.includes('/api/auth/guest')) {
          guestPostCalls.push(url);
        }
        if (url.includes('/api/auth/me')) {
          authMeCalls.push(url);
        }
        if (url.includes('AdminDashboardPage')) {
          adminChunkCalls.push(url);
        }
      });

      const response = await page.goto(`${server.url}${targetPath}`);
      expect(response?.status()).toBe(404);
      expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
      expect(response?.headers()['cache-control']).toBe('private, no-store');
      await expect(page.getByTestId('not-found-page')).toBeVisible();
      await expect(page.getByTestId('not-found-home-btn')).toBeVisible();
      await expect(page.getByTestId('cloud-sign-in-modal')).toHaveCount(0);
      expect(guestPostCalls).toEqual([]);
      expect(authMeCalls).toEqual([]);
      expect(adminChunkCalls).toEqual([]);

      await page.getByTestId('not-found-home-btn').click();
      await expect(page).toHaveURL(new RegExp(`^${server.url}/`));
      await ctx.close();
    }

    // Existing Guest session visiting /upgrade sees sign-in gate; /admin & /does-not-exist return 404
    const guestCtx = await browser.newContext();
    const guestPage = await guestCtx.newPage();
    await blockExternalNetwork(guestPage, server.url);
    await suppressQuickTour(guestPage);
    await guestPage.goto(server.url);
    await expect(guestPage.getByTestId('guest-status-btn')).toBeVisible();

    await guestPage.goto(`${server.url}/upgrade`);
    await expect(guestPage.getByTestId('cloud-sign-in-modal')).toBeVisible();
    await expect(guestPage.getByTestId('sign-in-github-btn')).toHaveAttribute(
      'href',
      '/auth/github?returnTo=%2Fupgrade',
    );

    for (const targetPath of ['/admin', '/does-not-exist']) {
      const res = await guestPage.goto(`${server.url}${targetPath}`);
      expect(res?.status()).toBe(404);
      await expect(guestPage.getByTestId('not-found-page')).toBeVisible();
    }
    await guestCtx.close();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('full Maya QR Ph checkout flow: submit -> pending -> private receipt RBAC -> admin approve -> active Pro & team visibility (AC-2, AC-3, AC-5, AC-6)', async ({
  browser,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-pro-approve-'));
  const server = await startCloudServer(tempDir);

  try {
    const ownerSession = createCloudTestSession(server.authStore, {
      providerUserId: 'maya-owner',
      email: 'buyer@example.com',
      name: 'Juan Dela Cruz',
    });
    const otherSession = createCloudTestSession(server.authStore, {
      providerUserId: 'maya-other',
      email: 'other@example.com',
      name: 'Other User',
    });
    const adminSession = createCloudTestSession(server.authStore, {
      providerUserId: 'maya-admin',
      email: 'admin@example.com',
      name: 'Site Admin',
    });

    // Non-admin visiting /admin sees stealth 404 NotFoundPage (zero AdminDashboardPage chunk, zero /api/auth/me)
    const otherCtx = await browser.newContext();
    await otherCtx.addCookies([{ ...otherSession.cookie, url: server.url }]);
    const otherPage = await otherCtx.newPage();
    await blockExternalNetwork(otherPage, server.url);
    await suppressQuickTour(otherPage);
    const otherAdminChunkCalls: string[] = [];
    const otherAuthMeCalls: string[] = [];
    otherPage.on('request', (req) => {
      if (req.url().includes('AdminDashboardPage')) {
        otherAdminChunkCalls.push(req.url());
      }
      if (req.url().includes('/api/auth/me')) {
        otherAuthMeCalls.push(req.url());
      }
    });
    const otherAdminRes = await otherPage.goto(`${server.url}/admin`);
    expect(otherAdminRes?.status()).toBe(404);
    expect(otherAdminRes?.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(otherAdminRes?.headers()['cache-control']).toBe('private, no-store');
    await expect(otherPage.getByTestId('not-found-page')).toBeVisible();
    await expect(otherPage.getByTestId('not-found-home-btn')).toBeVisible();
    expect(otherAdminChunkCalls).toEqual([]);
    expect(otherAuthMeCalls).toEqual([]);

    // Buyer clicks Upgrade to Pro from Studio account menu
    const buyerCtx = await browser.newContext();
    await buyerCtx.addCookies([{ ...ownerSession.cookie, url: server.url }]);
    const buyerPage = await buyerCtx.newPage();
    await blockExternalNetwork(buyerPage, server.url);
    await suppressQuickTour(buyerPage);

    await buyerPage.goto(server.url);
    await buyerPage.getByTestId('account-menu-btn').click();
    await expect(buyerPage.getByTestId('account-plan-badge')).toHaveText('Free');
    await expect(buyerPage.getByTestId('account-upgrade-pro-btn')).toHaveText('Upgrade to Pro');
    await buyerPage.getByTestId('account-upgrade-pro-btn').click();

    await expect(buyerPage).toHaveURL(/\/upgrade$/);
    await expect(buyerPage.getByTestId('upgrade-pro-page')).toBeVisible();
    await expect(buyerPage.getByTestId('pricing-card-free')).toContainText('5 boards');
    await expect(buyerPage.getByTestId('pricing-card-free')).toContainText('30 artboards');
    await expect(buyerPage.getByTestId('pricing-card-free')).toContainText('150 MiB');
    await expect(buyerPage.getByTestId('pricing-card-pro')).toContainText('₱499');
    await expect(buyerPage.getByTestId('pricing-card-pro')).toContainText('30 days');

    // Step 2: Click Continue to payment -> Maya QR Ph & proof form
    await buyerPage.getByTestId('continue-to-pay-btn').click();
    await expect(buyerPage.getByTestId('maya-qr-image')).toBeVisible();
    await buyerPage.getByTestId('payment-sender-name-input').fill('Juan Dela Cruz');
    await buyerPage.getByTestId('payment-channel-select').selectOption('gcash');
    await buyerPage.getByTestId('payment-reference-input').fill('INSTAPAY-884129');
    await buyerPage.getByTestId('payment-note-input').fill('Paid via GCash QR Ph');
    await buyerPage.getByTestId('payment-receipt-input').setInputFiles({
      name: 'receipt.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await expect(buyerPage.getByTestId('payment-receipt-preview')).toBeVisible();
    await buyerPage.getByTestId('payment-submit-btn').click();

    // Buyer sees pending banner on /upgrade and in account popover
    await expect(buyerPage.getByTestId('upgrade-pending-banner')).toBeVisible();
    await expect(buyerPage.getByTestId('upgrade-pending-banner')).toContainText(
      'Payment under review',
    );
    await buyerPage.goto(server.url);
    await buyerPage.getByTestId('account-menu-btn').click();
    await expect(buyerPage.getByTestId('account-payment-pending-badge')).toContainText(
      'Payment under review',
    );

    // Fetch submission id via owner API and test private receipt RBAC
    const billingRes = await buyerPage.request.get(`${server.url}/api/billing/status`);
    expect(billingRes.status()).toBe(200);
    const billingBody = (await billingRes.json()) as { submissions: Array<{ id: string }> };
    const submissionId = billingBody.submissions[0]?.id ?? '';
    expect(submissionId.length).toBeGreaterThan(0);

    const ownerReceiptRes = await buyerPage.request.get(
      `${server.url}/api/billing/submissions/${submissionId}/receipt`,
    );
    expect(ownerReceiptRes.status()).toBe(200);
    const otherReceiptRes = await otherPage.request.get(
      `${server.url}/api/billing/submissions/${submissionId}/receipt`,
    );
    expect(otherReceiptRes.status()).toBe(403);
    await otherCtx.close();

    // Admin opens /admin, verifies receipt preview, and approves submission
    const adminCtx = await browser.newContext();
    await adminCtx.addCookies([{ ...adminSession.cookie, url: server.url }]);
    const adminPage = await adminCtx.newPage();
    await blockExternalNetwork(adminPage, server.url);
    await suppressQuickTour(adminPage);

    const adminReceiptRes = await adminPage.request.get(
      `${server.url}/api/billing/submissions/${submissionId}/receipt`,
    );
    expect(adminReceiptRes.status()).toBe(200);

    const adminPageRes = await adminPage.goto(`${server.url}/admin`);
    expect(adminPageRes?.status()).toBe(200);
    expect(adminPageRes?.headers()['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    expect(adminPageRes?.headers()['cache-control']).toBe('private, no-store');
    await expect(adminPage.getByTestId('admin-dashboard-page')).toBeVisible();
    await expect(adminPage.getByTestId(`admin-payment-item-${submissionId}`)).toBeVisible();
    await expect(adminPage.getByTestId('admin-receipt-preview-img')).toBeVisible();
    await expect(adminPage.getByTestId('admin-payment-detail-status')).toHaveText('Pending');
    await adminPage.getByTestId('admin-approve-payment-btn').click();
    await expect(adminPage.getByTestId('admin-payment-action-notice')).toContainText('Approved');
    await expect(adminPage.getByTestId('admin-payments-empty')).toBeVisible();
    await adminCtx.close();

    // Buyer now sees active Pro with expiry date & Renew Pro
    await buyerPage.goto(server.url);
    await buyerPage.getByTestId('account-menu-btn').click();
    await expect(buyerPage.getByTestId('account-plan-badge')).toHaveText('Pro');
    await expect(buyerPage.getByTestId('account-pro-active-summary')).toContainText(
      'Pro active until',
    );
    await expect(buyerPage.getByTestId('account-renew-pro-btn')).toHaveText('Renew Pro');

    await buyerPage.getByTestId('account-renew-pro-btn').click();
    await expect(buyerPage).toHaveURL(/\/upgrade$/);
    await expect(buyerPage.getByTestId('upgrade-pro-active-banner')).toContainText(
      'Pro active until',
    );
    await expect(buyerPage.getByTestId('continue-to-pay-btn')).toContainText('Renew Pro');

    // Non-owner team member of the Pro team does NOT see owner-only renewal UI
    const team = server.authStore.createTeamWorkspace({
      userId: ownerSession.user.id,
      sessionId: ownerSession.sessionId,
      name: 'Maya Pro Team',
      maxTeams: 5,
    });
    const memberSession = createCloudTestSession(server.authStore, {
      providerUserId: 'maya-team-member',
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
    await memberPage.getByTestId('account-menu-btn').click();
    await expect(memberPage.getByTestId('account-plan-badge')).toHaveText('Pro');
    await expect(memberPage.getByTestId('account-renew-pro-btn')).toHaveCount(0);
    await expect(memberPage.getByTestId('account-pro-active-summary')).toHaveCount(0);
    await expect(memberPage.getByTestId('account-payment-pending-badge')).toHaveCount(0);
    await memberCtx.close();

    // Dashboard (/boards) also routes Upgrade to Pro correctly for a Free user
    const dashFreeSession = createCloudTestSession(server.authStore, {
      providerUserId: 'dash-free',
      email: 'dashfree@example.com',
      name: 'Dash Free',
    });
    const dashCtx = await browser.newContext();
    await dashCtx.addCookies([{ ...dashFreeSession.cookie, url: server.url }]);
    const dashPage = await dashCtx.newPage();
    await blockExternalNetwork(dashPage, server.url);
    await suppressQuickTour(dashPage);
    await dashPage.goto(`${server.url}/boards`);
    await dashPage.getByTestId('workspace-home-account-btn').click();
    await dashPage.getByTestId('workspace-account-upgrade-btn').click();
    await expect(dashPage).toHaveURL(/\/upgrade$/);
    await expect(dashPage.getByTestId('pricing-card-pro')).toContainText('₱499');
    await dashCtx.close();

    await buyerCtx.close();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('admin reject with reason unlocks immediate resubmission, manual plan override, and feedback resolution (AC-7, AC-9)', async ({
  browser,
}) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-pro-reject-'));
  const server = await startCloudServer(tempDir);

  try {
    const userSession = createCloudTestSession(server.authStore, {
      providerUserId: 'reject-buyer',
      email: 'retry@example.com',
      name: 'Retry Buyer',
    });
    createCloudTestSession(server.authStore, {
      providerUserId: 'env-pro-user',
      email: 'envpro@example.com',
      name: 'Env Pro User',
    });
    const adminSession = createCloudTestSession(server.authStore, {
      providerUserId: 'reject-admin',
      email: 'admin@example.com',
      name: 'Site Admin',
    });

    const userCtx = await browser.newContext();
    await userCtx.addCookies([{ ...userSession.cookie, url: server.url }]);
    const userPage = await userCtx.newPage();
    await blockExternalNetwork(userPage, server.url);
    await suppressQuickTour(userPage);

    // User submits a payment proof via /upgrade?step=pay
    await userPage.goto(`${server.url}/upgrade?step=pay`);
    await userPage.getByTestId('payment-sender-name-input').fill('Retry Buyer');
    await userPage.getByTestId('payment-reference-input').fill('REF-BLURRY-001');
    await userPage.getByTestId('payment-receipt-input').setInputFiles({
      name: 'blurry.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await userPage.getByTestId('payment-submit-btn').click();
    await expect(userPage.getByTestId('upgrade-pending-banner')).toBeVisible();

    // User also submits a support feedback report
    const feedbackRes = await userPage.request.post(`${server.url}/api/support-feedback`, {
      headers: { Origin: server.url },
      data: {
        category: 'bug',
        message: 'Export button clipped on narrow tablet viewport',
      },
    });
    expect(feedbackRes.status()).toBe(201);

    // Admin rejects the pending submission with a reason
    const adminCtx = await browser.newContext();
    await adminCtx.addCookies([{ ...adminSession.cookie, url: server.url }]);
    const adminPage = await adminCtx.newPage();
    await blockExternalNetwork(adminPage, server.url);
    await suppressQuickTour(adminPage);

    await adminPage.goto(`${server.url}/admin`);
    await expect(adminPage.getByTestId('admin-reject-form')).toBeVisible();
    await adminPage
      .getByTestId('admin-reject-reason-input')
      .fill('Receipt screenshot was cropped; reference number missing.');
    await adminPage.getByTestId('admin-reject-payment-btn').click();
    await expect(adminPage.getByTestId('admin-payment-action-notice')).toContainText('Rejected');

    // User sees rejection reason and can immediately resubmit
    await userPage.goto(`${server.url}/upgrade?step=pay`);
    await expect(userPage.getByTestId('upgrade-rejected-banner')).toContainText(
      'Receipt screenshot was cropped; reference number missing.',
    );
    await userPage.getByTestId('payment-reference-input').fill('REF-CLEAR-002');
    await userPage.getByTestId('payment-receipt-input').setInputFiles({
      name: 'clear.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    });
    await userPage.getByTestId('payment-submit-btn').click();
    await expect(userPage.getByTestId('upgrade-pending-banner')).toContainText('REF-CLEAR-002');

    // Admin tests Manual Pro Plan Management: 404, ENV_PRO_LOCKED, grant_30d, revoke
    await adminPage.getByTestId('admin-manual-email-input').fill('nobody@example.com');
    await adminPage.getByTestId('admin-grant-pro-btn').click();
    await expect(adminPage.getByTestId('admin-manual-plan-error')).toContainText(
      'No verified user found',
    );

    await adminPage.getByTestId('admin-manual-email-input').fill('envpro@example.com');
    await adminPage.getByTestId('admin-revoke-pro-btn').click();
    await expect(adminPage.getByTestId('admin-manual-plan-error')).toContainText(
      'OPEN_CANVAS_PRO_EMAILS',
    );

    await adminPage.getByTestId('admin-manual-email-input').fill('retry@example.com');
    await adminPage.getByTestId('admin-grant-pro-btn').click();
    await expect(adminPage.getByTestId('admin-manual-plan-notice')).toContainText(
      'Granted 30 days of Pro',
    );

    await adminPage.getByTestId('admin-manual-email-input').fill('retry@example.com');
    await adminPage.getByTestId('admin-revoke-pro-btn').click();
    await expect(adminPage.getByTestId('admin-manual-plan-notice')).toContainText('Revoked');

    // Admin switches to Feedback tab and resolves the submitted report
    await adminPage.getByTestId('admin-tab-feedback').click();
    await expect(adminPage.getByTestId('admin-feedback-tab')).toBeVisible();
    await expect(adminPage.getByTestId('admin-feedback-tab')).toContainText(
      'Export button clipped on narrow tablet viewport',
    );
    await adminPage.getByTestId('admin-feedback-resolve-btn').click();
    await expect(adminPage.getByTestId('admin-feedback-empty')).toBeVisible();

    await adminPage.getByTestId('admin-feedback-filter-resolved').click();
    await expect(adminPage.getByTestId('admin-feedback-tab')).toContainText(
      'Export button clipped on narrow tablet viewport',
    );
    await expect(adminPage.getByTestId('admin-feedback-detail-status')).toHaveText('Resolved');

    await adminCtx.close();
    await userCtx.close();
  } finally {
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
