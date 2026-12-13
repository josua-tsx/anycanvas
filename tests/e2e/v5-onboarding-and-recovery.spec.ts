import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';
import { suppressQuickTour } from './helpers.js';

function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-v5-onboard-'));
  server = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
  });
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('AC-5: First-time visitor O02/O03 on desktop & phone runs interactive demo -> E01, returning user skips, Help relaunches', async ({
  page,
}) => {
  // Desktop 1280x800 first visit with 0 boards
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(server.url);

  const onboarding = page.getByTestId('try-first-onboarding');
  await expect(onboarding).toBeVisible();
  await expect(page.getByTestId('onboarding-step-1')).toHaveCount(0);

  await onboarding.getByTestId('try-first-demo-btn').click();
  await expect(onboarding.getByTestId('try-first-demo-preview')).toBeVisible();

  await onboarding.getByTestId('try-first-continue-btn').click();
  await expect(onboarding).toHaveCount(0);
  await expect(page.getByTestId('empty-board-prompt-stage')).toBeVisible();

  // Phone 390x844 fresh first visit
  const phoneContext = await page
    .context()
    .browser()!
    .newContext({
      viewport: { width: 390, height: 844 },
    });
  const phonePage = await phoneContext.newPage();
  await phonePage.goto(server.url);
  await expect(phonePage.getByTestId('try-first-onboarding')).toBeVisible();
  await phonePage.getByTestId('try-first-skip-btn').click();
  await expect(phonePage.getByTestId('empty-board-prompt-stage')).toBeVisible();
  await phoneContext.close();

  // Help -> Interactive Demo relaunches O02/O03
  await page.getByTestId('dock-help-trigger').click();
  await page.getByTestId('help-interactive-demo-btn').click();
  await expect(page.getByTestId('try-first-onboarding')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('try-first-onboarding')).toHaveCount(0);

  // Returning user with an existing board skips O02 even without localStorage flag
  const board = await server.store.createBoard({ name: 'Existing Board' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
  });
  const returningContext = await page
    .context()
    .browser()!
    .newContext({
      viewport: { width: 1280, height: 800 },
    });
  const returningPage = await returningContext.newPage();
  await returningPage.goto(server.url);
  await expect(returningPage.getByTestId('try-first-onboarding')).toHaveCount(0);
  await expect(returningPage.locator('[data-testid^="artboard-frame-"]')).toHaveCount(1);
  await returningContext.close();
});

test('AC-5 & AC-6: E01 lazy Untitled board creation, Try sample, Save/Edit/Copy prompt, E03 failure recovery, and E04 WS reconnect', async ({
  page,
}) => {
  await suppressQuickTour(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Fail POST /api/boards once to verify E03 preserves draft on lazy board creation failure
  let failBoardCreate = true;
  await page.route('**/api/boards', async (route) => {
    if (route.request().method() === 'POST' && failBoardCreate) {
      failBoardCreate = false;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Board create failed' }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto(server.url);
  const stage = page.getByTestId('empty-board-prompt-stage');
  await expect(stage).toBeVisible();

  await stage.getByTestId('empty-stage-sample-btn').click();
  const textarea = stage.getByTestId('empty-stage-prompt-input');
  const sampleValue = await textarea.inputValue();
  expect(sampleValue.length).toBeGreaterThan(10);

  await stage.getByTestId('empty-stage-save-btn').click();
  await expect(stage.getByTestId('empty-stage-save-error')).toBeVisible();
  await expect(textarea).toHaveValue(sampleValue);
  await expect(stage.getByTestId('empty-stage-copy-error-btn')).toBeVisible();

  // Retry succeeds and lazily creates "Untitled board" + brief
  await stage.getByTestId('empty-stage-retry-btn').click();
  await expect(stage.getByTestId('empty-stage-saved-prompt')).toBeVisible();
  const boardsAfterSave = await server.store.listBoards();
  expect(boardsAfterSave.some((b) => b.name === 'Untitled board')).toBe(true);

  // Edit prompt persists via PATCH /api/briefs/:id
  await stage.getByTestId('empty-stage-edit-btn').click();
  await textarea.fill('Updated checkout flow with saved cards and Apple Pay.');
  await stage.getByTestId('empty-stage-save-btn').click();
  await expect(stage.getByTestId('empty-stage-saved-prompt')).toContainText(
    'Updated checkout flow with saved cards and Apple Pay.',
  );

  // Copy prompt works cleanly
  await stage.getByTestId('empty-stage-copy-btn').click();

  // E03 when brief POST/PATCH fails preserves draft
  await stage.getByTestId('empty-stage-edit-btn').click();
  await textarea.fill('Draft preserved during save error');
  await page.route('**/api/briefs/*', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Brief update failed' }),
      });
      return;
    }
    await route.continue();
  });
  await stage.getByTestId('empty-stage-save-btn').click();
  await expect(stage.getByTestId('empty-stage-save-error')).toBeVisible();
  await expect(textarea).toHaveValue('Draft preserved during save error');

  // E04/T02 WS disconnect preserves draft and provides Reconnect
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('oc:force-ws-drop'));
  });
  await expect(stage.getByTestId('empty-stage-disconnected-banner')).toBeVisible();
  await expect(textarea).toHaveValue('Draft preserved during save error');

  await stage.getByTestId('empty-stage-reconnect-btn').click();
  await expect(stage.getByTestId('empty-stage-disconnected-banner')).toHaveCount(0);

  // Add screen manually transitions from E01 to ActiveCanvas
  await stage.getByTestId('empty-stage-add-screen-btn').click();
  await expect(page.getByTestId('empty-board-prompt-stage')).toHaveCount(0);
  await expect(page.locator('[data-testid^="artboard-frame-"]')).toHaveCount(1);
});

test('AC-10: Removing an active team member closes WS 4403, notifies user, and switches back to Personal', async ({
  page,
}) => {
  const cloudTemp = mkdtempSync(join(tmpdir(), 'oc-e2e-v5-ws4403-'));
  const port = await reserveEphemeralPort();
  const cloudServer = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(cloudTemp, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_PRO_EMAILS: 'owner@example.com',
      ...CLOUD_TEST_OAUTH_ENV,
    },
  });

  try {
    const owner = createCloudTestSession(cloudServer.authStore, {
      providerUserId: 'v5-owner',
      email: 'owner@example.com',
      name: 'Owner',
    });
    cloudServer.authStore.reconcileWorkspacePlan(
      owner.workspace.id,
      new Set(['owner@example.com']),
    );
    const member = createCloudTestSession(cloudServer.authStore, {
      providerUserId: 'v5-member',
      email: 'member@example.com',
      name: 'Member',
    });

    const teamRes = await page.request.post(`${cloudServer.url}/api/workspaces`, {
      headers: { Cookie: `oc_session=${owner.sessionToken}`, Origin: cloudServer.url },
      data: { name: 'Acme Design' },
    });
    expect(teamRes.status()).toBe(201);
    const { workspace: team } = (await teamRes.json()) as { workspace: { id: string } };

    const inviteRes = await page.request.post(
      `${cloudServer.url}/api/workspaces/${team.id}/invites`,
      {
        headers: { Cookie: `oc_session=${owner.sessionToken}`, Origin: cloudServer.url },
        data: { role: 'editor', singleUse: true },
      },
    );
    expect(inviteRes.status()).toBe(201);
    const { invite } = (await inviteRes.json()) as { invite: { token: string } };

    const acceptRes = await page.request.post(
      `${cloudServer.url}/api/invites/${invite.token}/accept`,
      {
        headers: { Cookie: `oc_session=${member.sessionToken}`, Origin: cloudServer.url },
      },
    );
    expect(acceptRes.status()).toBe(200);

    await suppressQuickTour(page);
    await page.context().addCookies([
      {
        name: 'oc_session',
        value: member.sessionToken,
        domain: '127.0.0.1',
        path: '/',
      },
    ]);
    const wsReady = new Promise<void>((resolve) => {
      page.on('websocket', (ws) => {
        if (ws.url().endsWith('/ws')) {
          resolve();
        }
      });
    });
    await page.goto(cloudServer.url);
    await expect(page.getByTestId('workspace-switcher')).toContainText('Acme Design');
    await expect(page.getByTestId('empty-board-prompt-stage')).toBeVisible();
    await wsReady;
    await page.waitForTimeout(150);

    // Remove the active member from the team workspace via owner API
    const removeRes = await page.request.delete(
      `${cloudServer.url}/api/workspaces/${team.id}/members/${member.user.id}`,
      {
        headers: {
          Cookie: `oc_session=${owner.sessionToken}`,
          Origin: cloudServer.url,
        },
      },
    );
    expect(removeRes.status()).toBe(200);

    // Member receives 4403 notification, sees R09 recovery screen, and returns to Personal workspace
    await expect(page.getByTestId('access-recovery-screen')).toBeVisible();
    await expect(page.getByTestId('access-recovery-screen')).toHaveAttribute(
      'data-recovery-reason',
      'revoked',
    );
    await expect(page.getByTestId('access-recovery-screen')).toContainText('Acme Design');
    await page.getByTestId('recovery-home-btn').click();
    await expect(page.getByTestId('workspace-switcher')).not.toContainText('Acme Design');
  } finally {
    await cloudServer.close();
    rmSync(cloudTemp, { recursive: true, force: true });
  }
});
