import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async () => {
  const started = await startTestCanvasServer('oc-v51-track-c-');
  server = started.server;
  cleanup = started.cleanup;
});

test.afterEach(async () => {
  await cleanup();
});

test('AC-1 & AC-2: /boards/:id routing, /boards gallery, Back/Forward, and live BoardPreviewThumbnail', async ({
  page,
}) => {
  const b1 = await server.store.createBoard({
    name: 'Alpha Studio',
    tokensCss: ':root { --bg: #ffffff; }',
  });
  await server.store.createArtboard({
    boardId: b1.id,
    title: 'Landing',
    html: '<main style="padding:32px"><h1>Alpha Landing</h1></main>',
  });
  const b2 = await server.store.createBoard({ name: 'Beta Studio' });
  await server.store.createArtboard({
    boardId: b2.id,
    title: 'Dashboard',
    html: '<main style="padding:32px"><h1>Beta Dash</h1></main>',
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${b1.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Alpha Studio');
  expect(new URL(page.url()).pathname).toBe(`/boards/${b1.id}`);

  // Navigate to Workspace Home (/boards)
  await page.getByTestId('open-workspace-home-btn').click();
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/boards');

  // Gallery cards mount 0 iframes and render cached/warmed <img> thumbnails
  const card2 = page.getByTestId(`gallery-board-card-${b2.id}`);
  await expect(card2).toBeVisible();
  await expect(card2.locator('iframe')).toHaveCount(0);
  await expect(page.getByTestId(`board-preview-img-${b2.id}`)).toBeVisible();

  // Open Beta Studio -> updates URL to /boards/:b2
  await page.getByTestId(`gallery-open-board-${b2.id}`).click();
  await expect(page.getByTestId('workspace-home-overlay')).toHaveCount(0);
  await expect(page.getByTestId('active-board-title')).toHaveText('Beta Studio');
  expect(new URL(page.url()).pathname).toBe(`/boards/${b2.id}`);

  // Browser Back returns to /boards, Forward returns to /boards/:b2
  await page.goBack();
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
  await page.goForward();
  await expect(page.getByTestId('workspace-home-overlay')).toHaveCount(0);
  await expect(page.getByTestId('active-board-title')).toHaveText('Beta Studio');
});

test('AC-3: unknown /boards/:missing shows Board not found toast and redirects cleanly', async ({
  page,
}) => {
  await server.store.createBoard({ name: 'Fallback Studio' });
  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/does-not-exist-999`);
  await expect(page.getByTestId('canvas-toast')).toContainText('Board not found');
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
});
