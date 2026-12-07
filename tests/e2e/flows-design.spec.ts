import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board, Flow } from '../../src/shared/types.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page }) => {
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
        html: `<div style="padding:24px"><button data-flow="cta-${i + 1}">Go ${i + 1}</button><button data-flow="alt-${i + 1}">Alt ${i + 1}</button></div>`,
      }),
    });
    const { artboard } = (await res.json()) as { artboard: Artboard };
    artboards.push(artboard);
  }
  return { board, artboards };
}

test('AC-1 & AC-2: Flow (F) element & screen-level wiring, two-step Escape cancel, popover edit, re-pick & arrow visibility toggle', async ({
  page,
}) => {
  const { board, artboards } = await seedBoardWithScreens(2);
  const [a1, a2] = artboards as [Artboard, Artboard];

  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Activate Flow (F) tool
  await page.keyboard.press('f');
  await expect(page.getByTestId('flow-wiring-hint')).toBeVisible();

  // Click button inside Screen 1 iframe to start wiring
  const frame1 = page.frameLocator(`iframe[data-artboard-id="${a1.id}"]`);
  await frame1.locator('[data-flow="cta-1"]').click();
  await expect(page.getByTestId(`flow-target-pick-overlay-${a2.id}`)).toBeVisible();

  // First Escape cancels active draft; second Escape exits Flow mode
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(`flow-target-pick-overlay-${a2.id}`)).toHaveCount(0);
  await expect(page.getByTestId('flow-wiring-hint')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('flow-wiring-hint')).toHaveCount(0);

  // Re-enter Flow mode and wire cta-1 -> Screen 2
  await page.getByRole('button', { name: 'Flow', exact: true }).click();
  await frame1.locator('[data-flow="cta-1"]').click();
  await page.getByTestId(`flow-target-pick-overlay-${a2.id}`).click();

  // Arrow renders and opens popover on click
  const listRes = await page.request.get(`${server.url}/api/boards/${board.id}/flows`);
  const { flows } = (await listRes.json()) as { flows: Flow[] };
  expect(flows).toHaveLength(1);
  const flow = flows[0]!;
  expect(flow.label).toBe('Go 1');
  expect(flow.triggerSelector).toBe('[data-flow="cta-1"]');

  const arrow = page.getByTestId(`flow-arrow-${flow.id}`);
  await expect(arrow).toBeVisible();

  const popover = page.getByTestId('flow-arrow-popover');
  await expect(popover).toBeVisible();
  // Close and re-open by clicking the arrow
  await popover.getByRole('button', { name: 'Close flow popover' }).click();
  await expect(popover).toHaveCount(0);
  await arrow.getByTestId(`flow-arrow-pill-${flow.id}`).click();
  await expect(popover).toBeVisible();

  // Edit label & transition
  const labelInput = popover.getByLabel('Flow label');
  await labelInput.fill('Checkout');
  await labelInput.press('Enter');
  await popover.getByRole('button', { name: 'Slide' }).click();

  // Re-pick trigger to alt-1
  await popover.getByRole('button', { name: 'Re-pick trigger' }).click();
  await frame1.locator('[data-flow="alt-1"]').click();
  await expect(popover).toBeVisible();

  const afterRepick = (await (
    await page.request.get(`${server.url}/api/boards/${board.id}/flows`)
  ).json()) as { flows: Flow[] };
  expect(afterRepick.flows[0]?.triggerSelector).toBe('[data-flow="alt-1"]');
  expect(afterRepick.flows[0]?.label).toBe('Checkout');
  expect(afterRepick.flows[0]?.transition).toBe('slide-left');

  // Toggle Show/Hide Arrows and verify reload persistence
  await page.getByTestId('toggle-flow-arrows-btn').click();
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);
  await page.getByTestId('toggle-flow-arrows-btn').click();
  await expect(page.getByTestId('flow-arrows-layer')).toBeVisible();
});

test('AC-5 & AC-7: Passive stale-selector note, Start Screen badge, live WS sync & multi-artboard Undo/Redo', async ({
  page,
}) => {
  const { board, artboards } = await seedBoardWithScreens(2);
  const [a1, a2] = artboards as [Artboard, Artboard];

  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Create flow via REST (simulating MCP / external client) -> live WS sync
  const createRes = await page.request.post(`${server.url}/api/boards/${board.id}/flows`, {
    headers: { Origin: server.url },
    data: {
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      triggerSelector: '[data-flow="cta-1"]',
      label: 'Next',
    },
  });
  const { flow } = (await createRes.json()) as { flow: Flow };
  await expect(page.getByTestId(`flow-arrow-${flow.id}`)).toBeVisible();

  // Pin Start Screen via context menu & verify persistence across reload
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Set as Start Screen' }).click();
  await expect(page.getByTestId(`artboard-start-badge-${a1.id}`)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId(`artboard-start-badge-${a1.id}`)).toBeVisible();

  // Update Screen 1 HTML so triggerSelector becomes stale -> passive warning in popover
  await page.request.patch(`${server.url}/api/artboards/${a1.id}`, {
    headers: { Origin: server.url },
    data: { html: '<div>No matching button anymore</div>' },
  });
  await page.getByTestId(`flow-arrow-pill-${flow.id}`).click();
  await expect(page.getByTestId('flow-stale-warning')).toBeVisible();
  await page.getByRole('button', { name: 'Close flow popover' }).click();

  // Delete both artboards and undo via Cmd/Ctrl+Z -> restores both artboards AND remapped flow
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.keyboard.down('Shift');
  await page.getByTestId(`artboard-drag-handle-${a2.id}`).click();
  await page.keyboard.up('Shift');
  await page.keyboard.press('Backspace');
  await page.getByTestId('confirm-dialog-confirm').click();

  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toHaveCount(0);

  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator('[data-testid^="artboard-frame-"]')).toHaveCount(2);

  const flowsAfterUndo = (await (
    await page.request.get(`${server.url}/api/boards/${board.id}/flows`)
  ).json()) as { flows: Flow[] };
  expect(flowsAfterUndo.flows).toHaveLength(1);
  expect(flowsAfterUndo.flows[0]?.label).toBe('Next');
});
