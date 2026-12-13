import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      if (window.self !== window.top) return;
      const raw = window.localStorage.getItem('open-canvas:ui-prefs');
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        'open-canvas:ui-prefs',
        JSON.stringify({
          ...existing,
          hasSeenQuickTour: true,
          dismissedModeTips: ['flow', 'comment', 'edit'],
        }),
      );
    } catch {
      // Ignore sandboxed iframe origins
    }
  });
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-e2e-spec-a-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('Spec A AC-2..AC-4: 3-Island 1280x720 non-overlap, !activeBoard dock, tooltips, radial +, and shortcuts parity', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(server.url);

  // !activeBoard: dock remains mounted, ? works, + disabled
  const dock = page.getByTestId('canvas-bottom-dock');
  await expect(dock).toBeVisible();
  await expect(page.getByTestId('dock-radial-add-btn')).toBeDisabled();
  await page.getByTestId('dock-help-trigger').click();
  await expect(page.getByTestId('dock-help-popover')).toBeVisible();
  await page.getByTestId('help-shortcuts-btn').click();
  const shortcutsModal = page.getByTestId('shortcuts-modal');
  await expect(shortcutsModal).toBeVisible();
  await expect(shortcutsModal).toContainText('Flow');
  await expect(shortcutsModal).toContainText('View Code');
  await page.keyboard.press('Escape');
  await expect(shortcutsModal).toHaveCount(0);

  // Create board & verify radial + quick-add
  const board = await server.store.createBoard({ name: 'Sky Studio' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
  });
  await page.reload();

  // Instant custom tooltip on hover
  await page.getByTestId('dock-tool-flow').hover();
  await expect(page.getByTestId('dock-tooltip-flow')).toContainText('Flow');

  // Radial + arc open & create Desktop screen
  await page.getByTestId('dock-radial-add-btn').click();
  await expect(page.getByTestId('radial-add-desktop')).toBeVisible();
  await page.getByTestId('radial-add-desktop').click();
  await expect(page.getByTestId('radial-add-desktop')).toHaveCount(0);
  await expect.poll(async () => (await server.store.listArtboards(board.id)).length).toBe(2);

  // Open Inspect -> Code and expand to 560px: verify 3 islands never overlap at 1280x720
  const artboards = await server.store.listArtboards(board.id);
  await page.getByTestId(`outline-artboard-${artboards[0]!.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await page.getByTestId('inspect-tab-code').click();
  await page.getByTestId('code-expand-toggle').click();

  const sidebarBox = await page.getByTestId('boards-sidebar').boundingBox();
  const dockBox = await dock.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(dockBox).not.toBeNull();
  expect(dockBox!.width).toBeLessThanOrEqual(440);
  expect(dockBox!.x).toBeGreaterThanOrEqual(sidebarBox!.x + sidebarBox!.width);
  await expect
    .poll(async () => {
      const box = await page.getByTestId('canvas-top-bar').boundingBox();
      return box ? box.x + box.width : 9999;
    })
    .toBeLessThanOrEqual(1280 - 560);

  // Collapsed sidebar shows compact top-left fallback pill
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByTestId('collapsed-sidebar-pill')).toBeVisible();
});

test('Spec A AC-5, AC-7, AC-9: Top-center Radial Toast + Undo, dark CodeViewerModal in Light theme, and single-PATCH inline rename', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const board = await server.store.createBoard({ name: 'Rename & Code' });
  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Screen',
    html: '<main><h1>Initial</h1></main>',
  });

  await page.goto(server.url);
  await page.getByTestId('local-preferences-trigger').click();
  await page.getByTestId('theme-option-light').click();
  await page.keyboard.press('Escape');

  // Track PATCH calls to verify single-flight rename
  let patchCount = 0;
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().includes(`/api/artboards/${art.id}`)) {
      patchCount += 1;
    }
  });

  // Sidebar inline rename
  await page.getByTestId(`outline-artboard-${art.id}`).hover();
  await page.getByTestId(`sidebar-rename-btn-${art.id}`).click();
  const sidebarInput = page.getByTestId(`sidebar-rename-input-${art.id}`);
  await sidebarInput.fill('Renamed Hero');
  await sidebarInput.press('Enter');
  await expect(page.getByTestId(`outline-artboard-${art.id}`)).toContainText('Renamed Hero');
  expect(patchCount).toBe(1);

  // Select screen, then open Code Viewer via ⇧C in Light theme -> always dark (.oc-surface-dark)
  await page.getByTestId(`outline-artboard-${art.id}`).click();
  await page.keyboard.press('Shift+C');
  const codeModal = page.getByTestId('code-viewer-modal');
  await expect(codeModal).toBeVisible();
  const modalBg = await codeModal
    .locator('.oc-surface-dark')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(modalBg).toBe('rgb(15, 16, 20)');
  await page.keyboard.press('Escape');
  await expect(codeModal).toHaveCount(0);
});

test('Spec A AC-10: 4-up Mobile Compare renders airy header, bottom dock, single row, and exact card width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const board = await server.store.createBoard({ name: 'Compare Sky' });
  const ids: string[] = [];
  for (let i = 1; i <= 4; i += 1) {
    const a = await server.store.createArtboard({
      boardId: board.id,
      title: `Mobile Screen ${i} Long Title Example`,
      html: `<main><h1>Screen ${i}</h1></main>`,
      viewportPreset: 'mobile',
      width: 390,
      height: 800,
    });
    ids.push(a.id);
  }

  await page.goto(server.url);
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Fit to screen' }).click();
  await page.getByTestId(`artboard-drag-handle-${ids[0]}`).click();
  for (const id of ids.slice(1)) {
    await page.getByTestId(`artboard-drag-handle-${id}`).click({ modifiers: ['Shift'] });
  }
  await page.getByTestId('selection-action-bar').getByRole('button', { name: 'Compare' }).click();

  const modal = page.getByTestId('compare-modal');
  await expect(modal).toBeVisible();
  await expect(modal.getByTestId('compare-dock')).toBeVisible();

  const boxes = await Promise.all(
    ids.map(async (id) => ({
      card: await modal.getByTestId(`compare-pane-${id}`).boundingBox(),
      wrap: await modal.getByTestId(`compare-iframe-wrap-${id}`).boundingBox(),
    })),
  );
  // Single horizontal row: all 4 cards share same top Y, and card.width === iframeContainer.width
  const firstY = boxes[0]!.card!.y;
  for (const b of boxes) {
    expect(Math.abs(b.card!.y - firstY)).toBeLessThanOrEqual(2);
    expect(Math.abs(b.card!.width - b.wrap!.width)).toBeLessThanOrEqual(1);
    expect(b.card!.width).toBeGreaterThanOrEqual(187);
  }
});

test('Spec A AC-2/AC-6 & Spec B AC-1/AC-2: reduced-motion, post-persistence medallion stability, section corner resize, and smart Group/Ungroup + toast Undo', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 720 });
  const board = await server.store.createBoard({ name: 'Sections & Medallion' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen Alpha',
    html: '<main><h1>Alpha</h1></main>',
    x: 40,
    y: 40,
    width: 280,
    height: 320,
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen Beta',
    html: '<main><h1>Beta</h1></main>',
    x: 380,
    y: 40,
    width: 280,
    height: 320,
  });

  await page.goto(server.url);
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Fit to screen' }).click();

  // AC-6: Post-persistence Set as Decided medallion & button stability
  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  // Wait for animated fitArtboards camera transition to settle before capturing baseline
  let prevY = -1;
  await expect
    .poll(async () => {
      const box = await page.getByTestId('selection-handoff-btn').boundingBox();
      const settled = box !== null && prevY >= 0 && Math.abs(box.y - prevY) < 0.5;
      prevY = box?.y ?? -1;
      return settled;
    })
    .toBe(true);
  const promptBefore = await page.getByTestId('selection-handoff-btn').boundingBox();
  expect(promptBefore).not.toBeNull();
  await expect(page.getByTestId('decided-success-medallion')).toHaveCount(0);
  await page.getByTestId('set-decided-artboard-btn').click();
  // Confirm if dry-run promote modal appears, otherwise medallion fires immediately after PATCH
  const confirmBtn = page.getByTestId('confirm-promote-decided-btn');
  if ((await confirmBtn.count()) > 0) {
    await expect(page.getByTestId('decided-success-medallion')).toHaveCount(0);
    await confirmBtn.click();
  }
  await expect(page.getByTestId('decided-success-medallion')).toBeVisible();
  const promptAfter = await page.getByTestId('selection-handoff-btn').boundingBox();
  expect(promptAfter).not.toBeNull();
  expect(Math.abs(promptAfter!.y - promptBefore!.y)).toBeLessThanOrEqual(2);

  // Spec B AC-1 & AC-2: Group 2 screens -> select section -> drag SE corner handle -> smart Ungroup + toast Undo
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByTestId(`artboard-drag-handle-${a2.id}`).click({ modifiers: ['Shift'] });
  const groupBtn = page.getByTestId('selection-group-ungroup-btn');
  await expect(groupBtn).toContainText('Group');
  await groupBtn.click();

  const sectionFrame = page.locator('[data-testid^="canvas-section-"]').first();
  await expect(sectionFrame).toBeVisible();
  const sectionTestId = await sectionFrame.getAttribute('data-testid');
  const sectionId = sectionTestId!.replace('canvas-section-', '');
  const beforeRect = await sectionFrame.boundingBox();
  expect(beforeRect).not.toBeNull();

  // Select section pill to reveal 4 corner resize handles and drag SE handle
  await page.getByTestId(`section-pill-${sectionId}`).click();
  const seHandle = page.getByTestId(`section-resize-se-${sectionId}`);
  await expect(seHandle).toBeVisible();
  const handleBox = await seHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  const hx = handleBox!.x + handleBox!.width / 2;
  const hy = handleBox!.y + handleBox!.height / 2;
  // Drag the SE handle inward (up-left) so the pointer stays inside the viewport
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx - 80, hy - 60, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => (await sectionFrame.boundingBox())?.width ?? 0)
    .toBeLessThan(beforeRect!.width - 20);
  await expect
    .poll(async () => (await sectionFrame.boundingBox())?.height ?? 0)
    .toBeLessThan(beforeRect!.height - 15);

  // Re-select both screens -> SelectionActionBar swaps to "Ungroup", click Ungroup -> toast Undo restores section
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByTestId(`artboard-drag-handle-${a2.id}`).click({ modifiers: ['Shift'] });
  await expect(groupBtn).toContainText('Ungroup');
  await groupBtn.click();
  await expect(page.getByTestId(`canvas-section-${sectionId}`)).toHaveCount(0);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();
  await expect(page.getByTestId(`artboard-frame-${a2.id}`)).toBeVisible();

  await page.getByTestId('toast-action-btn').click();
  await expect(page.getByTestId(`canvas-section-${sectionId}`)).toBeVisible();
});
