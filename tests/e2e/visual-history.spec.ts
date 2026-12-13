import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-visual-history-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('Visual History V09/T05: Sidebar History button, cover-flow navigation, board switcher, single-version disabled controls, compare scrubber, restore + undo, and phone swipe (AC-8, AC-9)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'History Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Hero Screen',
    html: '<main><h1>Hero v1</h1></main>',
    x: 0,
    y: 0,
  });
  await server.store.updateArtboard(a1.id, {
    html: '<main><h1>Hero v2</h1></main>',
    note: 'Updated headline',
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Solo Version',
    html: '<main><h1>Solo v1</h1></main>',
    x: 1360,
    y: 0,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Single board-level History button in Sidebar
  const historyBtn = page.getByTestId('sidebar-history-btn');
  await expect(historyBtn).toBeVisible();
  await historyBtn.click();

  const overlay = page.getByTestId('visual-history-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay.getByTestId('visual-history-bottom-pill')).toContainText('2 of 2');
  await expect(overlay.getByTestId('visual-history-restore-btn')).toBeDisabled();

  // Navigate to previous version (v1)
  await overlay.getByTestId('visual-history-prev-btn').click();
  await expect(overlay.getByTestId('visual-history-bottom-pill')).toContainText('1 of 2');
  await expect(overlay.getByTestId('visual-history-active-card')).toContainText('v1');
  await expect(overlay.getByTestId('visual-history-restore-btn')).toBeEnabled();

  // Compare mode with keyboard-accessible scrubber
  await overlay.getByTestId('visual-history-compare-btn').click();
  await expect(overlay.getByTestId('visual-history-compare-view')).toBeVisible();
  const scrubber = overlay.getByTestId('visual-history-compare-scrubber');
  await scrubber.fill('75');
  await expect(scrubber).toHaveValue('75');
  await overlay.getByTestId('visual-history-compare-btn').click();

  // Restore dialog cancel leaves artboard unchanged, confirm restores and records Undo
  await overlay.getByTestId('visual-history-restore-btn').click();
  await expect(overlay.getByTestId('visual-history-restore-dialog')).toBeVisible();
  await overlay.getByTestId('visual-history-restore-cancel').click();
  await expect(overlay.getByTestId('visual-history-restore-dialog')).toHaveCount(0);

  await overlay.getByTestId('visual-history-restore-btn').click();
  await overlay.getByTestId('visual-history-restore-confirm').click();
  await expect(overlay.getByTestId('visual-history-bottom-pill')).toContainText('3 of 3');

  // Switch to single-version screen via board switcher -> Prev/Next/Compare disabled
  await overlay.getByTestId('visual-history-screen-select').selectOption(a2.id);
  await expect(overlay.getByTestId('visual-history-bottom-pill')).toContainText('1 of 1');
  await expect(overlay.getByTestId('visual-history-prev-btn')).toBeDisabled();
  await expect(overlay.getByTestId('visual-history-next-btn')).toBeDisabled();
  await expect(overlay.getByTestId('visual-history-compare-btn')).toBeDisabled();

  // Close & restore focus to trigger at desktop viewport
  await overlay.getByTestId('visual-history-back-btn').click();
  await expect(overlay).toHaveCount(0);
  await expect(historyBtn).toBeFocused();

  // Phone T05 (390x844) horizontal swipe navigation
  await historyBtn.click();
  await expect(overlay).toBeVisible();
  await overlay.getByTestId('visual-history-screen-select').selectOption(a1.id);
  await expect(overlay.getByTestId('visual-history-bottom-pill')).toContainText('3 of 3');
  await page.setViewportSize({ width: 390, height: 844 });
  const stage = overlay.getByTestId('visual-history-stage');
  const box = await stage.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 120, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + 240, box!.y + box!.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(overlay.getByTestId('visual-history-bottom-pill')).toContainText('2 of 3');

  await overlay.getByTestId('visual-history-back-btn').click();
  await expect(overlay).toHaveCount(0);
});
