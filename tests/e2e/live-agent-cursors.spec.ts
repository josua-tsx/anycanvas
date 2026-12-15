import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-live-cursors-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('shows edit/build cursors during in-flight MCP calls, clears immediately on completion, and respects Reduce motion vs Cloud motion (AC-1)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Live Cursors Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing',
    html: '<main><h1>Landing</h1></main>',
    x: 0,
    y: 0,
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // 1. In-flight update_artboard shows A10 edit cursors and clears immediately on finish (no 3.5s burst-grace delay)
  let resolveEdit!: () => void;
  const editPromise = server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      agentName: 'Antigravity',
    },
    () =>
      new Promise<void>((resolve) => {
        resolveEdit = resolve;
      }),
  );

  const editOverlay = page.getByTestId('agent-edit-cursor-overlay');
  await expect(editOverlay).toBeVisible();
  await expect(editOverlay).toHaveAttribute('data-motion-mode', 'animated');
  await expect(editOverlay).toContainText('Copy');
  await expect(editOverlay).toContainText('Style');

  resolveEdit();
  await editPromise;
  await expect(editOverlay).toBeHidden({ timeout: 3500 });

  // 2. In-flight create_artboards shows A11 drafting card with Layout/Copy/Style and clears after flourish
  let resolveBuild!: () => void;
  const buildPromise = server.agentActivity.track(
    {
      toolName: 'create_artboards',
      boardId: board.id,
      agentName: 'Builder',
    },
    () =>
      new Promise<void>((resolve) => {
        resolveBuild = resolve;
      }),
  );

  const buildCard = page.getByTestId('agent-build-draft-card');
  await expect(buildCard).toBeVisible();
  await expect(buildCard).toContainText('Layout');
  await expect(buildCard).toContainText('Art');
  await expect(buildCard).toContainText('Copy');

  resolveBuild();
  await buildPromise;
  await expect(buildCard).toBeHidden({ timeout: 3500 });

  // 3. Disabling Cloud motion alone does NOT hide live cursors
  await page.evaluate(() => {
    const raw = window.localStorage.getItem('open-canvas:ui-prefs');
    const prefs = raw ? JSON.parse(raw) : {};
    window.localStorage.setItem(
      'open-canvas:ui-prefs',
      JSON.stringify({ ...prefs, cloudMotion: false, reduceMotion: false }),
    );
  });
  await page.reload();
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  let resolveCloudOff!: () => void;
  const cloudOffPromise = server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      agentName: 'Antigravity',
    },
    () =>
      new Promise<void>((resolve) => {
        resolveCloudOff = resolve;
      }),
  );

  await expect(editOverlay).toBeVisible();
  await expect(editOverlay).toHaveAttribute('data-motion-mode', 'animated');
  resolveCloudOff();
  await cloudOffPromise;
  await expect(editOverlay).toBeHidden({ timeout: 3500 });

  // 4. Enabling Reduce motion switches live cursors to static status outline/pill
  await page.evaluate(() => {
    const raw = window.localStorage.getItem('open-canvas:ui-prefs');
    const prefs = raw ? JSON.parse(raw) : {};
    window.localStorage.setItem(
      'open-canvas:ui-prefs',
      JSON.stringify({ ...prefs, cloudMotion: true, reduceMotion: true }),
    );
  });
  await page.reload();
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  let resolveReduced!: () => void;
  const reducedPromise = server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      agentName: 'Antigravity',
    },
    () =>
      new Promise<void>((resolve) => {
        resolveReduced = resolve;
      }),
  );

  await expect(editOverlay).toBeVisible();
  await expect(editOverlay).toHaveAttribute('data-motion-mode', 'static');
  await expect(editOverlay).toContainText('Antigravity editing');
  resolveReduced();
  await reducedPromise;
});
