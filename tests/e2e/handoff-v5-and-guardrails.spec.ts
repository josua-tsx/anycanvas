import { expect, test } from '@playwright/test';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: Awaited<ReturnType<typeof startTestCanvasServer>>['server'];
let cleanup: () => Promise<void>;

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const started = await startTestCanvasServer('open-canvas-handoff-v5-');
  server = started.server;
  cleanup = started.cleanup;
});

test.afterEach(async () => {
  await cleanup();
});

test('AC-11 & AC-12: Scoped Handoff 2-scope controls, disabled empty scopes, duplicate-control absence, and Desktop/Tablet/Phone zero horizontal overflow', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Scoped Overflow Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Overview',
    html: '<main><h1>Overview</h1></main>',
    x: 0,
    y: 0,
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Scoped Overflow Board');

  // Open Handoff dropdown with 0 selected screens (Board | Selection only; no Section or Dev Inspect)
  await page.getByTestId('handoff-dropdown-trigger').click();
  const menu = page.getByTestId('handoff-dropdown-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('handoff-scope-board-btn')).toBeVisible();
  await expect(menu.getByTestId('handoff-scope-section-btn')).toHaveCount(0);
  await expect(menu.getByTestId('handoff-dev-inspect-btn')).toHaveCount(0);
  await expect(menu.getByTestId('handoff-scope-selection-btn')).toBeDisabled();

  // Check overflow across Desktop (1280x800), Tablet (768x1024), Phone (390x844)
  for (const vp of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.keyboard.press('Escape');

  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  await page.getByTestId('selection-more-btn').click();
  await expect(page.getByTestId('more-action-handoff')).toBeVisible();
  await expect(page.getByTestId('selection-prompt-btn')).toHaveCount(0);
});
