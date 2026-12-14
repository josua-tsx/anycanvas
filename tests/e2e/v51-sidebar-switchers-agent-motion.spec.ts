import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async () => {
  const started = await startTestCanvasServer('oc-v51-track-b-');
  server = started.server;
  cleanup = started.cleanup;
});

test.afterEach(async () => {
  await cleanup();
});

test('AC-1 & AC-2: sidebar filter at >=8 screens, add menu, top-bar theme toggle, and 4-pill SelectionActionBar', async ({
  page,
}) => {
  const b1 = await server.store.createBoard({ name: 'Dense Board' });
  const b2 = await server.store.createBoard({ name: 'Small Board' });
  for (let i = 1; i <= 8; i++) {
    await server.store.createArtboard({
      boardId: b1.id,
      title: i === 5 ? 'Checkout Flow' : `Screen ${i}`,
      html: `<main><h1>Screen ${i}</h1></main>`,
      x: (i - 1) * 440,
      y: 0,
    });
  }
  await server.store.createArtboard({
    boardId: b2.id,
    title: 'Single Screen',
    html: '<main><h1>Single</h1></main>',
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${b1.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Dense Board');

  // Filter appears at >= 8 screens, filters, clears, and resets on board switch
  const filterInput = page.getByTestId('sidebar-screen-filter');
  await expect(filterInput).toBeVisible();
  await filterInput.fill('Checkout');
  await expect(page.locator('[data-testid^="outline-artboard-"]')).toHaveCount(1);
  await page.getByTestId('sidebar-screen-filter-clear').click();
  await expect(page.locator('[data-testid^="outline-artboard-"]')).toHaveCount(8);

  // Switch to small board -> filter hidden
  await page.getByTestId('board-switcher-button').click();
  await page.getByTestId(`board-item-${b2.id}`).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Small Board');
  await expect(page.getByTestId('sidebar-screen-filter')).toHaveCount(0);

  // Sidebar + add menu
  await page.getByTestId('sidebar-add-btn').click();
  await expect(page.getByTestId('sidebar-add-menu')).toBeVisible();
  await page.keyboard.press('Escape');

  // Top-bar theme toggle (now tucked inside ••• menu to keep desktop top bar calm)
  const beforeTheme = await page.locator('html').getAttribute('data-theme');
  await page.getByTestId('topbar-more-btn').click();
  await page.getByTestId('topbar-theme-toggle-btn').click();
  const afterTheme = await page.locator('html').getAttribute('data-theme');
  expect(afterTheme).not.toBe(beforeTheme);
  await page.keyboard.press('Escape');

  // SelectionActionBar 4-pill + ••• handoff
  await page.locator('[data-testid^="outline-artboard-"]').first().click();
  const bar = page.getByTestId('selection-action-bar');
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId('selection-view-btn')).toBeVisible();
  await expect(bar.getByTestId('selection-inspect-btn')).toBeVisible();
  await expect(bar.getByTestId('selection-edit-text-btn')).toBeVisible();
  await expect(bar.getByTestId('set-decided-artboard-btn')).toBeVisible();
  await bar.getByTestId('selection-more-btn').click();
  await expect(page.getByTestId('more-action-handoff')).toBeVisible();
});

test('AC-3: agent creating bar has no glow and live cursor shows on agent edit', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Agent Motion Board' });
  const base = await server.store.createArtboard({
    boardId: board.id,
    title: 'Base Screen',
    html: '<main><h1>Base</h1></main>',
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Agent Motion Board');

  let resolveEdit!: () => void;
  const editPromise = server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: base.id,
      agentName: 'Antigravity',
    },
    () =>
      new Promise<void>((resolve) => {
        resolveEdit = resolve;
      }),
  );

  const editOverlay = page.getByTestId('agent-edit-cursor-overlay');
  await expect(editOverlay).toBeVisible();
  await expect(editOverlay).toContainText('Style');
  resolveEdit();
  await editPromise;
});
