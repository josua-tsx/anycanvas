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

test('AC-4: Docked Prototype sub-bar non-overlap, custom Screen picker Escape/dismissal & camera preservation', async ({
  page,
}) => {
  // Empty board disables Prototype button
  const emptyRes = await fetch(`${server.url}/api/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ name: 'Empty Board' }),
  });
  const { board: emptyBoard } = (await emptyRes.json()) as { board: Board };
  await page.goto(`${server.url}/boards/${emptyBoard.id}`);
  await expect(page.getByTestId('mode-prototype-btn')).toHaveCount(0);

  // Seeded board
  const { board, a1, a2 } = await seedPrototypeBoard();
  await page.goto('about:blank');
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  const beforeTransform = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => el.style.transform);

  // Switch to Prototype Mode
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a1.id);
  await expect(page.getByTestId('prototype-player-bar')).toHaveCount(0);

  await expect
    .poll(async () => {
      const topBarBox = await page.getByTestId('canvas-top-bar').boundingBox();
      const drawerBox = await page.getByTestId('proto-screens-drawer').boundingBox();
      const dockBox = await page.getByTestId('prototype-dock').boundingBox();
      const frameBox = await page.getByTestId('prototype-stage-frame').boundingBox();
      if (!topBarBox || !drawerBox || !dockBox || !frameBox) {
        return false;
      }
      return (
        frameBox.y >= topBarBox.y + topBarBox.height &&
        frameBox.x >= drawerBox.x + drawerBox.width &&
        dockBox.y >= frameBox.y + frameBox.height - 1
      );
    })
    .toBe(true);

  // Named Flows section shows Home flow with 3 screens (flat tabs removed)
  await expect(page.getByTestId('proto-named-flows-section')).toContainText('Home');
  await expect(page.getByTestId('proto-tab-connected')).toHaveCount(0);

  // Click wired button inside iframe -> transitions to Cart
  const protoFrame = page.frameLocator('[data-testid="prototype-iframe"]');
  await protoFrame.locator('[data-flow="open-cart"]').click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a2.id);

  // Exit to Design via Esc -> restores exact camera transform
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);
  const afterTransform = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => el.style.transform);
  expect(afterTransform).toBe(beforeTransform);
});

test('AC-5 & AC-6: P2 Hotspots (0) actionable popover -> Wire elements in Flow (F), bottom stepper & shortcuts', async ({
  page,
}) => {
  // 0-flow board: Hotspots (0) is enabled and opens popover with Wire elements in Flow (F)
  const zeroRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Zero Flow Board' },
  });
  const { board: zeroBoard } = (await zeroRes.json()) as { board: Board };
  await page.request.post(`${server.url}/api/boards/${zeroBoard.id}/artboards`, {
    headers: { Origin: server.url },
    data: { title: 'Only Screen', html: '<div>Hello</div>', width: 390, height: 800 },
  });
  await page.goto(`${server.url}/boards/${zeroBoard.id}`);
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('proto-unlinked-section')).toContainText('Only Screen');
  await expect(page.getByTestId('proto-hotspots-btn')).toBeEnabled();
  await expect(page.getByTestId('proto-hotspots-btn')).toContainText('Hotspots (0)');

  // Click Hotspots (0) -> opens Liquid Glass popover; Esc closes popover ONLY
  await page.getByTestId('proto-hotspots-btn').click();
  await expect(page.getByTestId('proto-hotspots-empty-popover')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('proto-hotspots-empty-popover')).toHaveCount(0);
  await expect(page.getByTestId('prototype-player')).toBeVisible();

  // Re-open and click Wire elements in Flow (F) -> returns to Design + Flow (F)
  await page.getByTestId('proto-hotspots-btn').click();
  await page.getByTestId('proto-wire-flows-btn').click();
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);
  await expect(page.getByTestId('flow-wiring-hint')).toBeVisible();

  // Seeded board with flows
  const { board, a1, a2, a3, f12, f23 } = await seedPrototypeBoard();
  await page.goto('about:blank');
  await page.goto(`${server.url}/boards/${board.id}`);
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();

  // Hotspots (1) on Home & bottom stepper shows 1 / 3
  await expect(page.getByTestId('proto-hotspots-btn')).toBeEnabled();
  await expect(page.getByTestId('proto-hotspots-btn')).toContainText('Hotspots (1)');
  await expect(page.getByTestId('proto-step-counter')).toHaveText('1 / 3');

  // Toggle Screens drawer via CanvasTopBar
  await expect(page.getByTestId('proto-screens-drawer')).toBeVisible();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByTestId('proto-screens-drawer')).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(page.getByTestId('proto-screens-drawer')).toBeVisible();

  const protoFrame = page.frameLocator('[data-testid="prototype-iframe"]');
  await protoFrame.locator('#unwired-link').click();
  await protoFrame.locator('#submit-btn').click();
  await protoFrame.locator('#local-js').click();
  await expect(protoFrame.locator('#local-out')).toHaveText('clicked');
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a1.id);

  // Navigate to Cart via wired button, then click Outgoing Link f23 in drawer to Confirm
  await protoFrame.locator('[data-flow="open-cart"]').click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a2.id);
  await page.getByTestId(`proto-outgoing-link-${f23.id}`).click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a3.id);

  // Pin Confirm as Start Screen -> toast visible & Restart stays on Confirm
  await page.getByTestId('proto-pin-start-btn').click();
  await expect(page.getByTestId('canvas-toast')).toContainText('Pinned Start Screen');
  await protoFrame.locator('h1').click();
  await page.keyboard.press('r');
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a3.id);

  // Step to Home via drawer, then Backspace goes Back to Confirm
  await page.getByTestId(`proto-drawer-screen-${a1.id}`).click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a1.id);
  await protoFrame.locator('#local-out').click();
  await page.keyboard.press('Backspace');
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a3.id);

  // Bottom stepper next button steps forward
  await page.getByTestId('proto-step-next-btn').click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a1.id);

  // Stale selector on Home surfaces f12 as MISSING TRIGGER in Outgoing Links
  await page.request.patch(`${server.url}/api/artboards/${a1.id}`, {
    headers: { Origin: server.url },
    data: { html: '<div>Button removed</div>' },
  });
  await page.getByTestId(`proto-drawer-screen-${a1.id}`).click();
  await expect(page.getByTestId(`proto-outgoing-link-${f12.id}`)).toContainText('Missing trigger');

  // Exit via Esc from iframe focus
  await protoFrame.locator('div').first().click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);
  await expect(page.getByTestId(`artboard-start-badge-${a3.id}`)).toBeVisible();
});

test('AC-2 & AC-3: Prototype mode navigates wired <a> flow triggers and smooth-scrolls unwired #id anchors', async ({
  page,
}) => {
  const bRes = await fetch(`${server.url}/api/boards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ name: 'Proto Anchor & Wired Link Board' }),
  });
  const { board } = (await bRes.json()) as { board: Board };

  const a1Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      title: 'Start',
      x: 0,
      y: 0,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: `
        <div style="padding:24px">
          <a href="/next" id="wired-link">Go Next</a>
          <a href="#details" id="anchor-link">Jump to Details</a>
          <div style="height:1200px">Spacer</div>
          <section id="details"><h2>Details</h2></section>
        </div>
      `,
    }),
  });
  const { artboard: a1 } = (await a1Res.json()) as { artboard: Artboard };

  const a2Res = await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      title: 'Next',
      x: 460,
      y: 0,
      width: 390,
      height: 800,
      viewportPreset: 'mobile',
      html: '<div style="padding:24px"><h1>Next Screen</h1></div>',
    }),
  });
  const { artboard: a2 } = (await a2Res.json()) as { artboard: Artboard };

  await fetch(`${server.url}/api/boards/${board.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({ prototypeStartArtboardId: a1.id }),
  });

  await fetch(`${server.url}/api/boards/${board.id}/flows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.url },
    body: JSON.stringify({
      fromArtboardId: a1.id,
      toArtboardId: a2.id,
      triggerSelector: '#wired-link',
      triggerLabel: 'Go Next',
    }),
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();

  const protoFrame = page.frameLocator('[data-testid="prototype-iframe"]');
  await protoFrame.locator('#anchor-link').click();
  await expect
    .poll(() =>
      protoFrame.locator('html').evaluate((el) => el.ownerDocument.defaultView?.scrollY ?? 0),
    )
    .toBeGreaterThan(200);

  await protoFrame.locator('#wired-link').click();
  await expect(page.getByTestId('prototype-iframe')).toHaveAttribute('data-artboard-id', a2.id);
});
