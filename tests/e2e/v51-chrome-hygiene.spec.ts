import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async () => {
  const started = await startTestCanvasServer('oc-v51-track-a-');
  server = started.server;
  cleanup = started.cleanup;
});

test.afterEach(async () => {
  await cleanup();
});

test('AC-1 & AC-2: single active floating menu + Escape & outside-click dismissal without canvas pan', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Chrome Hygiene' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
    x: 0,
    y: 0,
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Chrome Hygiene');

  // Opening topbar-more then handoff-dropdown closes topbar-more
  await page.getByTestId('topbar-more-btn').click();
  await expect(page.getByTestId('topbar-more-menu')).toBeVisible();
  await page.getByTestId('handoff-dropdown-trigger').click();
  await expect(page.getByTestId('topbar-more-menu')).toHaveCount(0);
  await expect(page.getByTestId('handoff-dropdown-menu')).toBeVisible();

  // Escape closes the open floating menu
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('handoff-dropdown-menu')).toHaveCount(0);

  // Outside pointerdown on canvas-viewport dismisses menu without panning/selecting
  await page.getByTestId('dock-zoom-trigger').click();
  await expect(page.getByTestId('dock-zoom-popover')).toBeVisible();
  const vpBox = await page.getByTestId('canvas-viewport').boundingBox();
  expect(vpBox).toBeTruthy();
  await page.mouse.click(vpBox!.x + vpBox!.width - 40, vpBox!.y + 120);
  await expect(page.getByTestId('dock-zoom-popover')).toHaveCount(0);
  await expect(page.getByTestId('selection-action-bar')).toHaveCount(0);
});

test('AC-3 & AC-5: load-error screen recovers cleanly on Retry without ghost artboards', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Recovery Board' });
  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Recovered Screen',
    html: '<main><h1>Recovered</h1></main>',
  });

  let failOnce = true;
  await page.route(`**/api/boards/${board.id}/artboards`, async (route) => {
    if (route.request().method() === 'GET' && failOnce) {
      failOnce = false;
      await route.fulfill({ status: 500, body: 'Internal Server Error' });
      return;
    }
    await route.continue();
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);

  const errorScreen = page.getByTestId('empty-stage-load-error');
  await expect(errorScreen).toBeVisible();
  await expect(page.locator(`[data-testid="artboard-frame-${art.id}"]`)).toHaveCount(0);

  await page.getByTestId('retry-board-load-btn').click();
  await expect(errorScreen).toHaveCount(0);
  await expect(page.getByTestId('active-board-title')).toHaveText('Recovery Board');
  await expect(page.getByTestId(`artboard-frame-${art.id}`)).toBeVisible();
});

test('AC-4: 3-Up Fit fits 3 screens without horizontal overflow', async ({ page }) => {
  const board = await server.store.createBoard({ name: '3-Up Fit Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen One Very Long Title That Truncates',
    html: '<main><h1>One</h1></main>',
    width: 1280,
    height: 800,
    x: 0,
    y: 0,
  });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen Two',
    html: '<main><h1>Two</h1></main>',
    width: 1280,
    height: 800,
    x: 1400,
    y: 0,
  });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen Three',
    html: '<main><h1>Three</h1></main>',
    width: 1280,
    height: 800,
    x: 2800,
    y: 0,
  });

  await suppressQuickTour(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`outline-artboard-${a1.id}`)).toBeVisible();

  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  await page.getByTestId('selection-view-btn').click();
  const modal = page.getByTestId('single-view-modal');
  await expect(modal).toBeVisible();

  await modal.getByTestId('single-view-mode-three-up').click();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});
