import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async () => {
  const started = await startTestCanvasServer('oc-v52-polish-');
  server = started.server;
  cleanup = started.cleanup;
});

test.afterEach(async () => {
  await cleanup();
});

test('mobile 390px canvas has zero top-bar collision and centered unclipped 6-tool dock', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Fieldnotes Mobile Check' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Hero',
    html: '<main><h1>Hello Mobile</h1></main>',
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);

  const leftPill = page.getByTestId('collapsed-sidebar-pill');
  const topBar = page.getByTestId('canvas-top-bar');
  const dock = page.getByTestId('canvas-bottom-dock');

  await expect(leftPill).toBeVisible();
  await expect(topBar).toBeVisible();
  await expect(dock).toBeVisible();

  await expect(async () => {
    const leftBox = await leftPill.boundingBox();
    const rightBox = await topBar.boundingBox();
    const dockBox = await dock.boundingBox();

    expect(leftBox).not.toBeNull();
    expect(rightBox).not.toBeNull();
    expect(dockBox).not.toBeNull();

    // Zero collision between top-left pill and top-right capsule
    expect(leftBox!.x + leftBox!.width).toBeLessThan(rightBox!.x);
    // Top-right capsule fits cleanly inside 390px viewport
    expect(rightBox!.x + rightBox!.width).toBeLessThanOrEqual(390);
    // Bottom dock stays fully inside 390px viewport and centered
    expect(dockBox!.x).toBeGreaterThanOrEqual(8);
    expect(dockBox!.x + dockBox!.width).toBeLessThanOrEqual(382);
  }).toPass({ timeout: 5000 });
});

test('detached Sidebar + menu, non-wrapping Code toolbar, and human-friendly grouped Tweaks', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Polish Check Board',
    tokensCss:
      ':root { --brand: #0284c7; --font-display: "Instrument Serif", Georgia, serif; --radius: 12px; }',
  });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Hero Screen',
    html: '<main><h1>Hero</h1></main>',
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);

  // 1) Detached Sidebar + popover sits cleanly outside sidebar right edge
  await page.getByTestId('sidebar-add-btn').click();
  const sidebarBox = await page.getByTestId('boards-sidebar').boundingBox();
  const addMenu = page.getByTestId('sidebar-add-menu');
  await expect(addMenu).toBeVisible();
  await expect(addMenu).toContainText('1280×800');
  const addMenuBox = await addMenu.boundingBox();
  expect(addMenuBox!.x).toBeGreaterThanOrEqual(sidebarBox!.x + sidebarBox!.width + 4);
  await page.keyboard.press('Escape');

  // 2) Inspect Drawer: Tweaks grouped by category with plain-English labels & font preset select
  await page.getByTestId(`outline-artboard-${artboard.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();

  const inspectPanel = page.getByTestId('artboard-inspect-panel');
  await expect(inspectPanel).toBeVisible();
  await expect(page.getByTestId('tweaks-group-typography')).toBeVisible();
  await expect(page.getByTestId('tweaks-group-colors')).toBeVisible();
  await expect(page.getByTestId('tweaks-group-spacing-radius')).toBeVisible();
  await expect(page.getByTestId('tweak-token---brand')).toContainText('Brand color');
  await expect(page.getByTestId('tweak-token---font-display')).toContainText('Heading font');
  await expect(page.getByLabel('Font family for --font-display')).toBeVisible();

  // 3) Inspect Drawer: Code tab single-row non-wrapping toolbar + footer byte counter
  await page.getByTestId('inspect-tab-code').click();
  const toolbar = page.getByTestId('code-toolbar');
  await expect(toolbar).toBeVisible();
  const toolbarBox = await toolbar.boundingBox();
  expect(toolbarBox!.height).toBeLessThanOrEqual(40);

  const byteCounter = page.getByTestId('code-byte-counter');
  await expect(byteCounter).toBeVisible();
  const editorBox = await page.getByTestId('code-editor-host').boundingBox();
  const counterBox = await byteCounter.boundingBox();
  // Byte counter lives in the footer below the editor host
  expect(counterBox!.y).toBeGreaterThanOrEqual(editorBox!.y + editorBox!.height - 4);
});
