import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board, Flow } from '../../src/shared/types.js';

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
          tourCompleted:
            typeof existing.tourCompleted === 'boolean' ? existing.tourCompleted : true,
          hasSeenQuickTour: true,
          dismissedModeTips: ['flow', 'comment', 'edit'],
        }),
      );
    } catch {
      // Ignore sandboxed iframe origins
    }
  });
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-flows-e2e-'));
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

async function seedBoardWithScreens(count = 2) {
  const bRes = await fetch(`${server.url}/api/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ name: 'Flow Design Board' }),
  });
  const { board } = (await bRes.json()) as { board: Board };

  const artboards: Artboard[] = [];
  for (let i = 0; i < count; i += 1) {
    const res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({
        title: `Screen ${i + 1}`,
        x: i * 460,
        y: 0,
        width: 390,
        height: 800,
        viewportPreset: 'mobile',
        html: `<div id="bg-${i + 1}" style="padding:24px;height:400px"><button data-flow="cta-${i + 1}">Go ${i + 1}</button><button data-flow="alt-${i + 1}">Alt ${i + 1}</button></div>`,
      }),
    });
    const { artboard } = (await res.json()) as { artboard: Artboard };
    artboards.push(artboard);
  }
  return { board, artboards };
}

test('AC-1 & AC-2: Outer + port drag-to-connect, cancel, inner-button rubber-band wire & non-interactive hint', async ({
  page,
}) => {
  const { board, artboards } = await seedBoardWithScreens(2);
  const [a1, a2] = artboards as [Artboard, Artboard];

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Entering Flow (F) reveals + edge ports on all 4 edges
  await page.keyboard.press('f');
  await expect(page.getByTestId('flow-wiring-hint')).toBeVisible();
  const rightPort = page.getByTestId(`flow-port-right-${a1.id}`);
  await expect(rightPort).toBeVisible();
  await expect(page.getByTestId(`flow-port-left-${a1.id}`)).toBeVisible();

  // Drag + port onto empty canvas -> cancels without mutating state
  const portBox = await rightPort.boundingBox();
  expect(portBox).not.toBeNull();
  const startX = portBox!.x + portBox!.width / 2;
  const startY = portBox!.y + portBox!.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX, startY + 250, { steps: 4 });
  await expect(page.getByTestId('flow-rubber-band-layer')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('flow-rubber-band-layer')).toHaveCount(0);

  let flowsRes = (await (
    await page.request.get(`${server.url}/api/boards/${board.id}/flows`)
  ).json()) as { flows: Flow[] };
  expect(flowsRes.flows).toHaveLength(0);

  // Drag + port onto Screen 2 -> creates screen-level flow with toast & keeps popover closed
  const targetFrameBox = await page.getByTestId(`artboard-frame-${a2.id}`).boundingBox();
  expect(targetFrameBox).not.toBeNull();
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(
    targetFrameBox!.x + targetFrameBox!.width / 2,
    targetFrameBox!.y + targetFrameBox!.height / 2,
    { steps: 6 },
  );
  await page.mouse.up();
  await expect(page.getByTestId('canvas-toast')).toContainText('Connected Screen 1 → Screen 2');
  await expect(page.getByTestId('flow-arrow-popover')).toHaveCount(0);

  flowsRes = (await (
    await page.request.get(`${server.url}/api/boards/${board.id}/flows`)
  ).json()) as { flows: Flow[] };
  expect(flowsRes.flows).toHaveLength(1);
  expect(flowsRes.flows[0]?.triggerSelector).toBeNull();

  // Click non-interactive background inside Screen 1 -> surfaces helpful hint
  const frame1 = page.frameLocator(`iframe[data-artboard-id="${a1.id}"]`);
  await frame1.locator('#bg-1').click({ position: { x: 200, y: 200 } });
  await expect(page.getByTestId('canvas-toast')).toContainText('Shift + Click');

  // Shift+Click inside Screen 1 -> starts whole-screen rubber-band wire
  await frame1.locator('#bg-1').click({ position: { x: 200, y: 200 }, modifiers: ['Shift'] });
  await expect(page.getByTestId(`flow-target-pick-overlay-${a2.id}`)).toBeVisible();
  await expect(page.getByTestId('flow-rubber-band-layer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(`flow-target-pick-overlay-${a2.id}`)).toHaveCount(0);

  // Hover interactive button -> "Click to wire: Go 1" badge, click attaches rubber-band wire
  const cta1 = frame1.locator('[data-flow="cta-1"]');
  await cta1.hover();
  await expect(frame1.locator('[data-open-canvas-overlay="flow-label"]')).toContainText(
    'Click to wire: Go 1',
  );
  await cta1.click();
  await expect(page.getByTestId(`flow-target-pick-overlay-${a2.id}`)).toBeVisible();
  await expect(page.getByTestId('flow-rubber-band-layer')).toBeVisible();

  // Two-step Escape cancel
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(`flow-target-pick-overlay-${a2.id}`)).toHaveCount(0);
  await expect(page.getByTestId('flow-wiring-hint')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('flow-wiring-hint')).toHaveCount(0);

  // Re-enter Flow mode and wire cta-1 -> Screen 2
  await page.getByRole('button', { name: 'Flow', exact: true }).click();
  await cta1.click();
  await page.getByTestId(`flow-target-pick-overlay-${a2.id}`).click();

  const popover = page.getByTestId('flow-arrow-popover');
  await expect(popover).toBeVisible();
  await popover.getByRole('button', { name: 'Re-pick trigger' }).click();
  await frame1.locator('[data-flow="alt-1"]').click();
  await expect(popover).toBeVisible();
  await popover.getByRole('button', { name: 'Close flow popover' }).click();
});

test('AC-3 & AC-7: Flows drawer CRUD, Start Screen Auto clear, validation, live WS sync & multi-artboard Undo/Redo', async ({
  page,
}) => {
  const { board, artboards } = await seedBoardWithScreens(2);
  const [a1, a2] = artboards as [Artboard, Artboard];

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Open Flows drawer from Sidebar footer
  await page.getByTestId('sidebar-flows-btn').click();
  const flowsPanel = page.getByTestId('flows-panel');
  await expect(flowsPanel).toBeVisible();

  // Pin Start Screen then clear via Auto
  await flowsPanel.getByTestId('flows-start-screen-select').selectOption(a1.id);
  await expect(page.getByTestId(`artboard-start-badge-${a1.id}`)).toBeVisible();
  await flowsPanel.getByTestId('flows-start-screen-select').selectOption('');
  await expect(page.getByTestId(`artboard-start-badge-${a1.id}`)).toHaveCount(0);

  // Create flow via + New Flow form, rejecting self-loop and duplicate inline
  await flowsPanel.getByTestId('flows-new-btn').click();
  const form = flowsPanel.getByTestId('flows-new-form');
  await form.getByLabel('From screen').selectOption(a1.id);
  await form.getByLabel('To screen').selectOption(a1.id);
  await form.getByTestId('flows-create-submit-btn').click();
  await expect(form.getByTestId('flows-new-error')).toBeVisible();

  await form.getByLabel('To screen').selectOption(a2.id);
  await form.getByLabel('New flow label').fill('Proceed');
  await form.getByTestId('flows-create-submit-btn').click();
  await expect(flowsPanel).toContainText('Proceed');

  // Duplicate screen-level flow rejected inline
  await flowsPanel.getByTestId('flows-new-btn').click();
  await flowsPanel.getByTestId('flows-new-form').getByLabel('From screen').selectOption(a1.id);
  await flowsPanel.getByTestId('flows-new-form').getByLabel('To screen').selectOption(a2.id);
  await flowsPanel.getByTestId('flows-create-submit-btn').click();
  await expect(flowsPanel.getByTestId('flows-new-error')).toBeVisible();

  // Delete from drawer and undo via Cmd/Ctrl+Z
  const flowRow = flowsPanel.locator('[data-testid^="flows-drawer-item-"]').first();
  await flowRow.getByRole('button', { name: 'Delete flow' }).click();
  await expect(flowsPanel.locator('[data-testid^="flows-drawer-item-"]')).toHaveCount(0);

  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+z`);
  await expect(flowsPanel.locator('[data-testid^="flows-drawer-item-"]')).toHaveCount(1);

  // Live WS sync for external flow creation
  const createRes = await page.request.post(`${server.url}/api/boards/${board.id}/flows`, {
    headers: { Origin: server.url },
    data: {
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      triggerSelector: '[data-flow="cta-1"]',
      label: 'MCP Link',
    },
  });
  const { flow } = (await createRes.json()) as { flow: Flow };
  await expect(flowsPanel.getByTestId(`flows-drawer-item-${flow.id}`)).toBeVisible();
});
