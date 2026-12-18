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

test('AC-8 & AC-9: Bottom-right AgentActivityToast holds waiting state >3.5s, swaps in place, morphs on hover, suppresses duplicate top-center toast, fades after 4s, and handles errors by event.id', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Toast Lifecycle Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Home — Landing with a very descriptive screen name for hover morph',
    html: '<main><h1>Home</h1></main>',
    x: 0,
    y: 0,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // 1. Read call -> enters 45s waiting hold ("Waiting for screens…") and stays calm past 3.5s
  await server.agentActivity.track(
    { toolName: 'boards', action: 'get', boardId: board.id, agentName: 'Antigravity' },
    async () => ({ ok: true }),
  );
  const toast = page.getByTestId('agent-activity-toast');
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute('data-toast-state', 'waiting');
  await expect(toast).toContainText('Waiting for screens…');
  await expect(toast).not.toContainText('Antigravity');
  await expect(toast).not.toContainText('·');

  await page.waitForTimeout(3800);
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute('data-toast-state', 'waiting');

  // 2. Write call -> updates in place, no duplicate top-center canvas-toast, hover morph expands width
  let resolveUpdate!: () => void;
  const updatePromise = server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      screenTitles: [a1.title],
      agentName: 'Antigravity',
    },
    () =>
      new Promise<void>((resolve) => {
        resolveUpdate = resolve;
      }),
  );
  await expect(toast).toHaveAttribute('data-toast-state', 'active');
  await expect(toast).toContainText(`Updating ${a1.title}`);
  resolveUpdate();
  await updatePromise;

  await expect(toast).toHaveAttribute('data-toast-state', 'done');
  await expect(toast).toContainText(`Updated ${a1.title}`);
  await expect(page.getByTestId('canvas-toast')).toHaveCount(0);

  const restingBox = await toast.boundingBox();
  expect(restingBox).not.toBeNull();
  expect(restingBox!.width).toBeLessThanOrEqual(262);
  await toast.hover();
  await page.waitForTimeout(400);
  const expandedBox = await toast.boundingBox();
  expect(expandedBox).not.toBeNull();
  expect(expandedBox!.width).toBeGreaterThan(restingBox!.width);

  // Auto-fades ~4s after completion
  await expect(toast).toBeHidden({ timeout: 6000 });

  // 3. Error persists until dismissed by event.id, and a retry error resurfaces
  await server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      screenTitles: [a1.title],
    },
    async () => ({
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: 'HTML validation failed' }) }],
    }),
  );
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute('data-toast-state', 'error');
  await expect(toast).toContainText('HTML validation failed');
  await page.getByTestId('agent-activity-toast-dismiss').click();
  await expect(toast).toHaveCount(0);

  await server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      screenTitles: [a1.title],
    },
    async () => ({
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: 'Retry validation failed' }) }],
    }),
  );
  await expect(toast).toBeVisible();
  await expect(toast).toContainText('Retry validation failed');
});
