import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-inspect-v5-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('Inspect I01-I06: 3 tabs, camera preserved, inline DiscardGuard, board review diff, HTML/CSS switch, contrast preview fix, and phone bottom sheet (AC-4, AC-5, AC-6)', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Inspect v5 Board',
    tokensCss: ':root { --bg: #ffffff; --text: #888888; }',
  });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Low Contrast Screen',
    html: '<style>.hero { color: var(--text); background: var(--bg); padding: 24px; }</style><main class="hero"><h1>Hello</h1></main>',
    x: 0,
    y: 0,
  });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'No Hex Screen',
    html: '<main><p>Plain</p></main>',
    tokensCss: ':root { --spacing: 12px; }',
    x: 1360,
    y: 0,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Capture camera transform before opening Inspect
  const cameraBefore = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => (el as HTMLElement).style.transform);

  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();

  const panel = page.getByTestId('artboard-inspect-panel');
  await expect(panel).toBeVisible();

  // 3 tabs only (Tweaks | Code | Audit), no Versions tab
  await expect(panel.getByTestId('inspect-tab-tweaks')).toBeVisible();
  await expect(panel.getByTestId('inspect-tab-code')).toBeVisible();
  await expect(panel.getByTestId('inspect-tab-audit')).toBeVisible();
  await expect(panel.getByTestId('inspect-tab-versions')).toHaveCount(0);

  // Camera preserved
  const cameraAfter = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => (el as HTMLElement).style.transform);
  expect(cameraAfter).toBe(cameraBefore);

  // AC-6: Audit tab shows failing contrast card and 1-click Preview fix updates draft without auto-saving
  await panel.getByTestId('inspect-tab-audit').click();
  await expect(panel.getByTestId('audit-contrast-card')).toBeVisible();
  await panel.getByTestId('audit-preview-fix-btn').click();
  await expect(panel.getByTestId('audit-preview-fix-notice')).toBeVisible();

  // Switch back to Tweaks: draft survived Tweaks <-> Audit switch without DiscardGuard
  await panel.getByTestId('inspect-tab-tweaks').click();
  await expect(panel.getByTestId('inspect-discard-guard')).toHaveCount(0);

  // Closing with unsaved Tweaks triggers inline DiscardGuard (no window.confirm)
  let sawDialog = false;
  page.on('dialog', () => {
    sawDialog = true;
  });
  await panel.getByRole('button', { name: 'Close Inspector' }).click();
  await expect(panel.getByTestId('inspect-discard-guard')).toBeVisible();
  await panel.getByTestId('inspect-discard-keep').click();
  await expect(panel).toBeVisible();
  expect(sawDialog).toBe(false);

  // AC-4: Entire board scope -> Review board changes -> Apply to 2 screens
  await panel.getByTestId('tweaks-scope-board').click();
  await panel.getByTestId('tweaks-review-board-btn').click();
  await expect(panel.getByTestId('tweaks-board-review')).toBeVisible();
  await expect(panel.getByTestId('tweaks-apply-board-btn')).toContainText('Apply to 2 screens');
  await panel.getByTestId('tweaks-apply-board-btn').click();
  await expect(panel.getByTestId('tweaks-board-review')).toBeHidden();

  // AC-5: Code tab HTML <-> CSS read-only switch
  await panel.getByTestId('inspect-tab-code').click();
  await expect(panel.getByTestId('code-viewer-panel')).toBeVisible();
  await panel.getByTestId('code-viewer-tab-css').click();
  const cssViewer = panel.getByTestId('code-viewer-pre');
  await expect(cssViewer).toBeVisible();
  await expect(cssViewer).toContainText('--text:');
  await expect(cssViewer).toContainText('.hero');
  await panel.getByTestId('code-viewer-copy-btn').click();

  // Create a second board without hex color tokens to verify calm no-hex-pair notice
  const noHexBoard = await server.store.createBoard({
    name: 'No Hex Board',
    tokensCss: ':root { --spacing: 12px; }',
  });
  const b1 = await server.store.createArtboard({
    boardId: noHexBoard.id,
    title: 'Plain Screen',
    html: '<main><p>Plain</p></main>',
    x: 0,
    y: 0,
  });

  await panel.getByRole('button', { name: 'Close Inspector' }).click();
  await page.goto(`${server.url}/boards/${noHexBoard.id}`);
  await page.reload();
  await expect(page.getByTestId(`artboard-frame-${b1.id}`)).toBeVisible();
  await page.getByTestId(`artboard-drag-handle-${b1.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await panel.getByTestId('inspect-tab-audit').click();
  await expect(panel.getByTestId('audit-no-hex-pair')).toContainText(
    'No hex color token pair detected',
  );

  // AC-4 / I06: Phone (390x844) bottom sheet
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => (await panel.boundingBox())?.width ?? 0)
    .toBeGreaterThanOrEqual(380);
  const box = await panel.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThan(150);
});
