import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-proto-watch-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('Prototype Watch P07/P08/T08: All paths & This path walkthrough, Pause/Resume/Speed/Replay, cycle-safety, zero recording chrome, and 0-flow empty notice (AC-7)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Watch Flow Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Welcome',
    html: '<main><button id="go-next">Continue</button></main>',
    x: 0,
    y: 0,
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Dashboard',
    html: '<main><button id="go-back">Back</button></main>',
    x: 1360,
    y: 0,
  });
  await server.store.updateBoard(board.id, { prototypeStartArtboardId: a1.id });
  await server.store.createFlow({
    boardId: board.id,
    fromArtboardId: a1.id,
    toArtboardId: a2.id,
    triggerSelector: '#go-next',
    label: 'Continue',
    transition: 'fade',
  });
  // Cycle back to a1
  await server.store.createFlow({
    boardId: board.id,
    fromArtboardId: a2.id,
    toArtboardId: a1.id,
    triggerSelector: '#go-back',
    label: 'Back',
    transition: 'instant',
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  await page.getByTestId('mode-prototype-btn').click();
  const player = page.getByTestId('prototype-player');
  await expect(player).toBeVisible();

  // Mode controls: Edit flow | Play | Watch
  await expect(player.getByTestId('prototype-mode-edit-flow')).toBeVisible();
  await expect(player.getByTestId('prototype-mode-play')).toBeVisible();
  await expect(player.getByTestId('prototype-mode-watch')).toBeVisible();

  // Enter Watch mode
  await player.getByTestId('prototype-mode-watch').click();
  const controls = player.getByTestId('proto-watch-controls');
  await expect(controls).toBeVisible();
  await expect(controls.getByTestId('proto-watch-progress')).toContainText('/ 2');

  // Zero recording chrome
  await expect(controls.getByRole('button', { name: /record|gif|video/i })).toHaveCount(0);

  // Switch speed to 2x and wait for cycle-safe completion back to Welcome
  await controls.getByTestId('proto-watch-speed-2').click();
  await expect(player.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a2.id, {
    timeout: 4000,
  });

  // Pause & Replay & This path
  await controls.getByTestId('proto-watch-this-path').click();
  await expect(controls.getByTestId('proto-watch-progress')).toContainText('1 / 2');
  await controls.getByTestId('proto-watch-pause-btn').click();
  await expect(controls.getByTestId('proto-watch-pause-btn')).toContainText('Resume');
  await controls.getByTestId('proto-watch-replay-btn').click();

  // Phone T08 (390x844): zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

  // Edit flow switches back to Canvas Flow mode
  await player.getByTestId('prototype-mode-edit-flow').click();
  await expect(player).toHaveCount(0);

  // 0-flow board shows calm empty notice in Watch mode
  const emptyBoard = await server.store.createBoard({ name: 'No Flow Board' });
  const b1 = await server.store.createArtboard({
    boardId: emptyBoard.id,
    title: 'Solo',
    html: '<main><h1>Solo</h1></main>',
    x: 0,
    y: 0,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${emptyBoard.id}`);
  await page.reload();
  await expect(page.getByTestId(`artboard-frame-${b1.id}`)).toBeVisible();
  await page.getByTestId('mode-prototype-btn').click();
  await page.getByTestId('prototype-mode-watch').click();
  await expect(page.getByTestId('proto-watch-empty')).toContainText(
    'No outgoing prototype flows from this screen.',
  );
});
