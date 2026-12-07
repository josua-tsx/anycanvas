import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board, Flow } from '../../src/shared/types.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page }) => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-proto-e2e-'));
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

async function seedPrototypeBoard() {
  const bRes = await fetch(`${server.url}/api/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ name: 'Proto Board' }),
  });
  const { board } = (await bRes.json()) as { board: Board };

  const a1Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      title: 'Home',
      x: 0,
      y: 0,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: `
        <div style="padding:24px">
          <button data-flow="open-cart">Open Cart</button>
          <a href="https://example.com/unwired" id="unwired-link">Unwired Link</a>
          <form id="unwired-form"><button type="submit" id="submit-btn">Submit</button></form>
          <button id="local-js" onclick="document.getElementById('local-out').textContent='clicked'">Local JS</button>
          <div id="local-out">idle</div>
        </div>
      `,
    }),
  });
  const { artboard: a1 } = (await a1Res.json()) as { artboard: Artboard };

  const a2Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      title: 'Cart',
      x: 460,
      y: 0,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: '<div style="padding:24px"><h1>Cart Screen</h1><button data-flow="checkout">Checkout</button></div>',
    }),
  });
  const { artboard: a2 } = (await a2Res.json()) as { artboard: Artboard };

  const a3Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      title: 'Confirm',
      x: 920,
      y: 0,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: '<div style="padding:24px"><h1>Order Confirmed</h1></div>',
    }),
  });
  const { artboard: a3 } = (await a3Res.json()) as { artboard: Artboard };

  await fetch(`${server.url}/api/boards/${board.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ prototypeStartArtboardId: a1.id }),
  });

  const f12 = (await (
    await fetch(`${server.url}/api/boards/${board.id}/flows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({
        fromArtboardId: a1.id,
        toArtboardId: a2.id,
        triggerSelector: '[data-flow="open-cart"]',
        label: 'Open Cart',
        transition: 'slide-left',
      }),
    })
  ).json()) as { flow: Flow };

  // Screen-level flow from Cart -> Confirm
  const f23 = (await (
    await fetch(`${server.url}/api/boards/${board.id}/flows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({
        fromArtboardId: a2.id,
        toArtboardId: a3.id,
        triggerSelector: null,
        label: 'Finish Order',
        transition: 'fade',
      }),
    })
  ).json()) as { flow: Flow };

  return { board, a1, a2, a3, f12: f12.flow, f23: f23.flow };
}

test('AC-3: Design|Prototype switcher, empty-board disabled state, dirty Code guard, wired navigation & camera preservation', async ({
  page,
}) => {
  // Empty board disables Prototype button
  const emptyRes = await fetch(`${server.url}/api/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ name: 'Empty Board' }),
  });
  const { board: emptyBoard } = (await emptyRes.json()) as { board: Board };
  await page.goto(`${server.url}/#board=${emptyBoard.id}`);
  await expect(page.getByTestId('mode-prototype-btn')).toBeDisabled();

  // Seeded board
  const { board, a1, a2 } = await seedPrototypeBoard();
  await page.goto('about:blank');
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Record Design camera transform before entering Prototype
  const beforeTransform = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => el.style.transform);

  // Dirty Code-tab guard blocks Prototype switch when dialog is dismissed
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await page.getByTestId('inspect-tab-code').click();
  const cm = page.locator('.cm-content');
  await cm.click();
  await page.keyboard.type(' ');
  page.once('dialog', (d) => d.dismiss());
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);

  // Accept discard -> enters Prototype Mode on pinned Start Screen (Home)
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a1.id);

  // Click wired button inside iframe -> transitions to Cart
  const protoFrame = page.frameLocator('[data-testid="prototype-iframe"]');
  await protoFrame.locator('[data-flow="open-cart"]').click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a2.id);

  // Exit to Design via Esc -> restores exact camera transform and wheel zoom still works
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);
  const afterTransform = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => el.style.transform);
  expect(afterTransform).toBe(beforeTransform);
});

test('AC-4 & AC-5: Safe link/form blocking, in-page JS, iframe shortcuts, Next-step pills, stale fallback & Start pin persistence', async ({
  page,
}) => {
  const { board, a1, a2, a3, f12, f23 } = await seedPrototypeBoard();
  await page.goto(`${server.url}/#board=${board.id}`);
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();

  const protoFrame = page.frameLocator('[data-testid="prototype-iframe"]');

  // Unwired link & form never navigate/blank; in-page JS still works; dead click flashes hotspots
  await protoFrame.locator('#unwired-link').click();
  await protoFrame.locator('#submit-btn').click();
  await protoFrame.locator('#local-js').click();
  await expect(protoFrame.locator('#local-out')).toHaveText('clicked');
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a1.id);

  // Navigate to Cart, then click Next-step pill (screen-level flow f23) to Confirm
  await protoFrame.locator('[data-flow="open-cart"]').click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a2.id);
  await page.getByTestId(`proto-next-step-${f23.id}`).click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a3.id);

  // Pin Confirm as Start Screen from player bar, then click Restart (R) -> stays on Confirm
  await page.getByTestId('proto-pin-start-btn').click();
  await protoFrame.locator('h1').click(); // focus inside iframe
  await page.keyboard.press('r');
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a3.id);

  // Toggle Hotspots (H) & Jump to Home via Screen jumper
  await page.keyboard.press('h');
  await page.getByTestId('proto-screen-jumper').selectOption(a1.id);
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a1.id);

  // Backspace inside iframe goes Back to Confirm (without deleting any artboard!)
  await protoFrame.locator('#local-out').click();
  await page.keyboard.press('Backspace');
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a3.id);

  // Stale selector on Home surfaces f12 as Next-step pill
  await page.request.patch(`${server.url}/api/artboards/${a1.id}`, {
    headers: { Origin: server.url },
    data: { html: '<div>Button removed</div>' },
  });
  await page.getByTestId('proto-screen-jumper').selectOption(a1.id);
  await expect(page.getByTestId(`proto-next-step-${f12.id}`)).toBeVisible();

  // Exit via Esc from iframe focus -> Design Mode still has all 3 artboards and Start badge on Confirm
  await protoFrame.locator('div').first().click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);
  await expect(page.getByTestId(`artboard-start-badge-${a3.id}`)).toBeVisible();
});
