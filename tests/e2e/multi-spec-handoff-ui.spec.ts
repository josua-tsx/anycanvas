import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import type { Artboard, Board } from '../../src/shared/types.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanupServer: () => Promise<void>;

test.beforeEach(async ({ page, context }) => {
  const handle = await startTestCanvasServer('open-canvas-handoff-ui-e2e-');
  server = handle.server;
  cleanupServer = handle.cleanup;

  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanupServer();
});

test('AC-7: Handoff split button copies Board/Selection Implement Prompt, Feedback & .zip, and SelectionActionBar Handoff copies Selection scope', async ({
  page,
}) => {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Multi Spec Studio' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  const createArtboard = async (payload: {
    title: string;
    x: number;
    y: number;
    status: 'draft' | 'decided';
  }) => {
    const res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
      headers: { Origin: server.url },
      data: {
        title: payload.title,
        x: payload.x,
        y: payload.y,
        width: 390,
        height: 700,
        viewport: 'mobile',
        html: `<main><h1>${payload.title}</h1></main>`,
        status: payload.status,
      },
    });
    return ((await res.json()) as { artboard: Artboard }).artboard;
  };

  const a1 = await createArtboard({ title: 'Login', x: 60, y: 60, status: 'decided' });
  await createArtboard({ title: 'Feed', x: 520, y: 60, status: 'decided' });
  await createArtboard({ title: 'Settings', x: 980, y: 60, status: 'decided' });
  await createArtboard({ title: 'Feed Alt', x: 1440, y: 60, status: 'draft' });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Multi Spec Studio');

  // 1. Primary Handoff click copies Board scope (3 Decided) directly without opening a modal
  await page.getByTestId('handoff-primary-cta').click();
  await expect(page.getByTestId('canvas-toast')).toContainText('3 Decided');
  let clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain(
    `export_handoff({ boardId: "${board.id}", includePreviews: true })`,
  );
  expect(clipboardText).toContain('3 Decided');
  expect(clipboardText).not.toContain('Feed Alt');

  // 2. Selecting an artboard: SelectionActionBar Handoff copies Selection scope, dropdown supports Feedback & .zip
  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  await expect(page.getByTestId('selection-action-bar')).toBeVisible();
  await expect(page.getByTestId('selection-prompt-btn')).toHaveCount(0);
  await page.getByTestId('selection-more-btn').click();
  await page.getByTestId('more-action-handoff').click();
  clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain(`artboardIds: ["${a1.id}"]`);

  await page.getByTestId('handoff-dropdown-trigger').click();
  const menu = page.getByTestId('handoff-dropdown-menu');
  await expect(menu.getByTestId('handoff-scope-section-btn')).toHaveCount(0);
  await menu.getByTestId('handoff-copy-feedback-btn').click();
  clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain('board_feedback');
  expect(clipboardText).toContain(`artboardId: "${a1.id}"`);

  await page.getByTestId('handoff-dropdown-trigger').click();
  const downloadPromise = page.waitForEvent('download');
  await menu.getByTestId('handoff-export-zip-btn').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('handoff.zip');
});

test('Smart Handoff: empty board hides CTA and empty scope disables export without overwriting clipboard', async ({
  page,
}) => {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Empty Studio' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Empty Studio');
  await expect(page.getByTestId('handoff-primary-cta')).toHaveCount(0);

  // Seed one screen + one empty section far from it to verify empty-scope clipboard preservation
  const artRes = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      title: 'Home',
      x: 60,
      y: 60,
      width: 390,
      height: 700,
      viewport: 'mobile',
      html: '<main><h1>Home</h1></main>',
      status: 'draft',
    },
  });
  expect(artRes.status()).toBe(201);
  const secRes = await page.request.post(`${server.url}/api/boards/${board.id}/sections`, {
    headers: { Origin: server.url },
    data: { title: 'Empty Section', x: 1200, y: 60, width: 400, height: 400 },
  });
  expect(secRes.status()).toBe(201);

  await expect(page.getByTestId('handoff-primary-cta')).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText('PRESERVED_CLIPBOARD'));
  await page.getByTestId('handoff-dropdown-trigger').click();
  const menu = page.getByTestId('handoff-dropdown-menu');
  await expect(menu).toBeVisible();
  await menu.getByTestId('handoff-scope-section-btn').click();
  await expect(menu.getByTestId('handoff-empty-scope-status')).toBeVisible();
  await expect(menu.getByTestId('handoff-copy-implement-btn')).toBeDisabled();
  await expect(menu.getByTestId('handoff-export-zip-btn')).toBeDisabled();
  const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toBe('PRESERVED_CLIPBOARD');
});
