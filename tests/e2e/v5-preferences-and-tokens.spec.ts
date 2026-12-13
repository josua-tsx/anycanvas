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
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-v5-prefs-'));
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

test('AC-2 & AC-3: Preferences centralizes Appearance/Motion/Account, persists across reload, restores focus, and removes Help theme picker', async ({
  page,
}) => {
  await suppressQuickTour(page);
  const board = await server.store.createBoard({ name: 'Prefs Board' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
  });

  await page.goto(server.url);

  // Help (?) keeps only Quick Tour and Keyboard Shortcuts; legacy theme picker is absent
  await page.getByTestId('dock-help-trigger').click();
  const helpPopover = page.getByTestId('dock-help-popover');
  await expect(helpPopover).toBeVisible();
  await expect(helpPopover.getByTestId('help-interactive-demo-btn')).toBeVisible();
  await expect(helpPopover.getByTestId('help-shortcuts-btn')).toBeVisible();
  await expect(helpPopover.locator('[data-testid^="theme-option-"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Zoom popover owns Play/Pause Animations and Show/Hide Flow Arrows
  await page.getByTestId('dock-zoom-trigger').click();
  const zoomPopover = page.getByTestId('dock-zoom-popover');
  await expect(zoomPopover).toBeVisible();
  await expect(zoomPopover.getByTestId('toggle-flow-arrows-btn')).toBeVisible();
  await page.keyboard.press('Escape');

  // Open Preferences via local top-right orb -> Appearance & Motion
  const prefsTrigger = page.getByTestId('local-preferences-trigger');
  await prefsTrigger.click();
  const modal = page.getByTestId('preferences-modal');
  await expect(modal).toBeVisible();

  await modal.getByTestId('theme-option-light').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const cloudMotion = modal.getByTestId('pref-cloud-motion');
  const reduceMotion = modal.getByTestId('pref-reduce-motion');
  await expect(cloudMotion).toBeEnabled();
  await reduceMotion.check();
  await expect(cloudMotion).toBeDisabled();
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');

  // Account tab: edit local display name
  await modal.getByTestId('prefs-tab-account').click();
  await expect(modal.getByTestId('account-initial-badge')).toBeVisible();
  await modal.getByTestId('prefs-display-name-input').fill('Ada Lovelace');
  await modal.getByTestId('prefs-save-name-btn').click();
  await expect(modal.getByTestId('prefs-save-name-btn')).toContainText('Saved');

  // Escape closes and restores focus to trigger
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(prefsTrigger).toBeFocused();

  // Reload persists theme, motion, and local display name
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
  await page.getByTestId('local-preferences-trigger').click();
  await page.getByTestId('prefs-tab-account').click();
  await expect(page.getByTestId('prefs-display-name-input')).toHaveValue('Ada Lovelace');
});

test('AC-3 & AC-4: Cloud Account display name persists via PATCH /api/auth/me and F04 owns PAT lifecycle', async ({
  page,
}) => {
  const cloudTemp = mkdtempSync(join(tmpdir(), 'oc-e2e-v5-cloud-'));
  const port = await reserveEphemeralPort();
  const cloudServer = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(cloudTemp, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...CLOUD_TEST_OAUTH_ENV,
    },
  });

  try {
    const session = createCloudTestSession(cloudServer.authStore, {
      providerUserId: 'v5-cloud-user',
      email: 'ada@example.com',
      name: 'Ada Original',
    });
    const board = await cloudServer.store.createBoard({
      name: 'Cloud Board',
      workspaceId: session.workspace.id,
    });
    await cloudServer.store.createArtboard({
      boardId: board.id,
      title: 'Cloud Screen',
      html: '<main><h1>Cloud</h1></main>',
    });

    await suppressQuickTour(page);
    await page.context().addCookies([
      {
        name: 'oc_session',
        value: session.sessionToken,
        domain: '127.0.0.1',
        path: '/',
      },
    ]);
    await page.goto(cloudServer.url);

    // Open Preferences -> Account via AccountMenu
    await page.getByTestId('account-menu-btn').click();
    await page.getByTestId('account-menu-preferences-btn').click();
    const modal = page.getByTestId('preferences-modal');
    await modal.getByTestId('prefs-tab-account').click();
    await modal.getByTestId('prefs-display-name-input').fill('Ada Custom');
    await modal.getByTestId('prefs-save-name-btn').click();
    await expect(modal.getByTestId('prefs-save-name-btn')).toContainText('Saved');
    await page.keyboard.press('Escape');

    await page.reload();
    await expect(page.getByTestId('account-menu-btn')).toContainText('Ada Custom');

    // ConnectAgentDrawer links to F04 instead of rendering inline CloudTokensSection
    await page.getByTestId('agent-status-pill').click();
    const hub = page.getByTestId('connect-agent-drawer');
    await expect(hub.getByTestId('cloud-tokens-section')).toHaveCount(0);
    await hub.getByTestId('agent-hub-choose-cursor').click();
    await hub.getByTestId('connect-agent-manage-tokens-btn').click();

    const tokensModal = page.getByTestId('workspace-access-tokens-modal');
    await expect(tokensModal).toBeVisible();
    await tokensModal.getByTestId('pat-label-input').fill('V5 Agent');
    await tokensModal.getByTestId('pat-create-btn').click();
    await expect(tokensModal.getByTestId('pat-created-banner')).toBeVisible();

    await tokensModal.locator('[data-testid^="pat-revoke-"]').first().click();
    await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(tokensModal.getByTestId('pat-list')).toHaveCount(0);
  } finally {
    await cloudServer.close();
    rmSync(cloudTemp, { recursive: true, force: true });
  }
});
