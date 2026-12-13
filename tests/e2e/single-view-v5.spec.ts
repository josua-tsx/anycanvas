import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-single-view-v5-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('Single View SV01-SV04: 3 top pills, single Export menu, bottom dock, focus restore, and mobile fit (AC-2, AC-3)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Single View v5' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Home Hero',
    html: '<main><h1>Home Hero</h1></main>',
    x: 0,
    y: 0,
    viewportPreset: 'desktop',
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Checkout',
    html: '<main><h1>Checkout</h1></main>',
    x: 1360,
    y: 0,
    viewportPreset: 'mobile',
    width: 390,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  const triggerBtn = page.getByRole('button', { name: 'Selection Single View' });
  await triggerBtn.click();

  const modal = page.getByTestId('single-view-modal');
  await expect(modal).toBeVisible();

  // 3 floating top pills: Back + Title | Single/3-Up/Live | Export menu (no second Close button)
  const topBar = modal.getByTestId('single-view-top-bar');
  await expect(topBar.getByTestId('single-view-back-btn')).toBeVisible();
  await expect(topBar).toContainText('Home Hero');
  await expect(topBar.getByRole('button', { name: 'Close Single View' })).toHaveCount(0);
  await expect(topBar.getByTestId('single-view-mode-single')).toBeVisible();
  await expect(topBar.getByTestId('single-view-mode-three-up')).toBeVisible();
  await expect(topBar.getByTestId('single-view-mode-live')).toBeVisible();
  await expect(topBar.getByTestId('single-view-export-menu-btn')).toBeVisible();

  // Export menu has PNG image and HTML file
  await topBar.getByTestId('single-view-export-menu-btn').click();
  await expect(modal.getByTestId('single-view-export-png')).toBeVisible();
  await expect(modal.getByTestId('single-view-export-html')).toBeVisible();

  // Intercept /export.png to verify server-first PNG export contract
  let pngRequested = false;
  await page.route(`**/api/artboards/${a1.id}/export.png`, async (route) => {
    pngRequested = true;
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: {
        'Content-Disposition': 'attachment; filename="home-hero.png"',
      },
      body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });
  });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    modal.getByTestId('single-view-export-png').click(),
  ]);
  expect(pngRequested).toBe(true);
  expect(download.suggestedFilename()).toBe('home-hero.png');

  // Bottom dock navigation & 3-Up hides viewport preset switcher
  const bottomDock = modal.getByTestId('single-view-bottom-dock');
  await expect(bottomDock).toContainText('1 / 2');
  await expect(bottomDock.getByRole('button', { name: /Desktop viewport/ })).toBeVisible();
  await bottomDock.getByRole('button', { name: 'Next artboard' }).click();
  await expect(topBar).toContainText('Checkout');
  await expect(bottomDock).toContainText('2 / 2');

  await topBar.getByTestId('single-view-mode-three-up').click();
  await expect(modal.getByTestId('single-view-three-up')).toBeVisible();
  await expect(bottomDock.getByRole('button', { name: /Desktop viewport/ })).toHaveCount(0);

  // Escape closes Single View and restores focus to trigger
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(triggerBtn).toBeFocused();

  // Phone SV04 (390x844): zero horizontal overflow or clipped controls
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId(`artboard-drag-handle-${a2.id}`).click();
  await page.getByRole('button', { name: 'Selection Single View' }).click();
  await expect(modal).toBeVisible();
  const mobileOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.clientWidth);
});
