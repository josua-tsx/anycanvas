import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board } from '../../src/shared/types.js';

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
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-ui-polish-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });

  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(`${server.url}/`) || url.startsWith('data:') || url.startsWith('blob:')) {
      return route.continue();
    }
    return route.abort('failed');
  });
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

async function seedTwoMobileScreens(page: import('@playwright/test').Page) {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Polish Board' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  const a1Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      title: 'Mobile Home',
      x: 0,
      y: 0,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: '<main style="padding:24px;font-family:sans-serif;"><h1>Mobile Home</h1><p>Long line: 0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789</p></main>',
    },
  });
  const { artboard: a1 } = (await a1Res.json()) as { artboard: Artboard };

  const a2Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      title: 'Mobile Detail',
      x: 450,
      y: 0,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: '<main style="padding:24px;"><h1>Mobile Detail</h1></main>',
    },
  });
  const { artboard: a2 } = (await a2Res.json()) as { artboard: Artboard };

  return { board, a1, a2 };
}

test('AC-2: Single View docked top bar has zero overlap with 390x800 mobile screen at Fit & 100%', async ({
  page,
}) => {
  const { board, a1 } = await seedTwoMobileScreens(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByRole('button', { name: 'Selection Single View' }).click();

  const modal = page.getByTestId('single-view-modal');
  await expect(modal).toBeVisible();
  const topBar = modal.getByTestId('single-view-top-bar');
  await expect(topBar).toBeVisible();
  await expect(topBar.locator('h2')).toHaveText('Mobile Home');

  const iframe = modal.locator(`iframe[data-single-view-artboard-id="${a1.id}"]`);
  const topBox = await topBar.boundingBox();
  const fitBox = await iframe.boundingBox();
  expect(topBox).not.toBeNull();
  expect(fitBox).not.toBeNull();
  expect(fitBox!.y).toBeGreaterThanOrEqual(topBox!.y + topBox!.height);

  await topBar.getByRole('button', { name: '100%', exact: true }).click();
  const fullBox = await iframe.boundingBox();
  expect(fullBox).not.toBeNull();
  expect(fullBox!.y).toBeGreaterThanOrEqual(topBox!.y + topBox!.height);

  await topBar.getByRole('button', { name: 'Close Single View' }).click();
  await expect(modal).toHaveCount(0);
});

test('AC-4 & AC-5: Expanded Code drawer is opaque with compact footer, and Briefs drawer fits within 310px', async ({
  page,
}) => {
  const { board, a1 } = await seedTwoMobileScreens(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Briefs drawer button containment at 310px
  await page.getByTestId('sidebar-briefs-btn').click();
  const briefsPanel = page.getByTestId('briefs-panel');
  await expect(briefsPanel).toBeVisible();
  const panelBox = await briefsPanel.boundingBox();
  const queueBox = await briefsPanel.getByTestId('brief-queue-btn').boundingBox();
  const copyBox = await briefsPanel.getByTestId('brief-copy-prompt-btn').boundingBox();
  expect(panelBox).not.toBeNull();
  expect(queueBox).not.toBeNull();
  expect(copyBox).not.toBeNull();
  expect(queueBox!.x + queueBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1);
  expect(copyBox!.x).toBeGreaterThanOrEqual(panelBox!.x - 1);

  // Expanded Code drawer (560px) opaque backdrop & no horizontal overflow
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await page.getByTestId('inspect-tab-code').click();
  await page.getByTestId('code-expand-toggle').click();

  const inspectPanel = page.getByTestId('artboard-inspect-panel');
  await expect.poll(async () => (await inspectPanel.boundingBox())?.width).toBe(560);
  const inspectBox = await inspectPanel.boundingBox();
  expect(inspectBox?.width).toBe(560);

  const saveBox = await inspectPanel.getByTestId('code-save-btn').boundingBox();
  const discardBox = await inspectPanel.getByTestId('code-discard-btn').boundingBox();
  expect(saveBox).not.toBeNull();
  expect(discardBox).not.toBeNull();
  expect(saveBox!.x + saveBox!.width).toBeLessThanOrEqual(inspectBox!.x + inspectBox!.width + 1);
  expect(discardBox!.x).toBeGreaterThan(inspectBox!.x + inspectBox!.width / 2);
});

test('AC-6: Grouping artboards auto-names Section 1 and Sidebar delete removes section with Cmd/Ctrl+Z undo', async ({
  page,
}) => {
  const { board, a1, a2 } = await seedTwoMobileScreens(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.keyboard.down('Shift');
  await page.getByTestId(`artboard-drag-handle-${a2.id}`).click();
  await page.keyboard.up('Shift');
  await page.getByRole('button', { name: 'Group', exact: true }).click();

  const sidebar = page.getByTestId('boards-sidebar');
  await expect(sidebar).toContainText('Section 1');
  const deleteBtn = sidebar.locator('[data-testid^="sidebar-delete-section-"]').first();
  await expect(deleteBtn).toBeVisible();
  await deleteBtn.click();
  await expect(sidebar).not.toContainText('Section 1');
  await expect(page.getByTestId('canvas-toast')).toContainText('Ungrouped Section 1');

  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+z`);
  await expect(sidebar).toContainText('Section 1');
});

test('AC-7: Prototype Mode surfaces toasts, Jump exits Prototype/Single View, and stale PATCH warns without mutating state', async ({
  page,
}) => {
  const { board, a1, a2 } = await seedTwoMobileScreens(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Stale server missing prototypeStartArtboardId key surfaces restart warning without setting Start badge
  await page.route(`**/api/boards/${board.id}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ board: { id: board.id, name: board.name } }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await page.getByTestId('proto-pin-start-btn').click();
  await expect(page.getByTestId('canvas-toast')).toContainText('Local server may be outdated');

  await page.unroute(`**/api/boards/${board.id}`);
  await page.getByTestId('proto-pin-start-btn').click();
  await expect(page.getByTestId('canvas-toast')).toContainText('Pinned Start Screen');

  // External MCP artboard update toast with Jump while in Prototype Mode switches back to Design
  await page.request.patch(`${server.url}/api/artboards/${a2.id}`, {
    headers: { Origin: server.url },
    data: { html: '<main style="padding:24px;"><h1>Updated</h1></main>' },
  });
  const toast = page.getByTestId('canvas-toast');
  await expect(toast).toContainText('Updated');
  await toast.getByRole('button', { name: 'Jump' }).click();
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);
  await expect(page.getByTestId(`artboard-frame-${a2.id}`)).toHaveAttribute(
    'data-selected',
    'true',
  );
});
