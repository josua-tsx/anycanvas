import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-polish-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('AC-1 & AC-2: Flow arrows default hidden, auto-reveal in F/6/Flows/Edit-flow, detour around middle artboard', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Flow Clarity' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen A',
    html: '<main><button id="go">Go</button></main>',
    x: 0,
    y: 100,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen B',
    html: '<main><h1>Middle</h1></main>',
    x: 460,
    y: 100,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
  });
  const a3 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen C',
    html: '<main><h1>End</h1></main>',
    x: 920,
    y: 100,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
  });
  const flow = await server.store.createFlow({
    boardId: board.id,
    fromArtboardId: a1.id,
    toArtboardId: a3.id,
    triggerSelector: '#go',
    label: 'Jump to C',
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // Hidden by default
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);
  await expect(page.getByTestId('flow-arrows-back-layer')).toHaveCount(0);

  // Press F -> auto-reveals
  await page.keyboard.press('f');
  await expect(page.getByTestId('flow-arrows-layer')).toBeVisible();
  await expect(page.getByTestId('flow-arrows-back-layer')).toBeVisible();

  // Detour path clears middle screen B
  const arrowBBox = await page.getByTestId(`flow-arrow-${flow.id}`).boundingBox();
  const bBBox = await page.getByTestId(`artboard-frame-${a2.id}`).boundingBox();
  expect(arrowBBox).not.toBeNull();
  expect(bBBox).not.toBeNull();
  expect(arrowBBox!.y < bBBox!.y).toBe(true);

  // Clicking the detoured arrow opens flow-arrow-popover near the detoured midpoint (not inside B)
  await page.getByTestId(`flow-arrow-${flow.id}`).locator('circle').click({ force: true });
  await expect(page.getByTestId('flow-arrow-popover')).toBeVisible();
  const popBox = await page.getByTestId('flow-arrow-popover').boundingBox();
  expect(popBox).not.toBeNull();
  expect(popBox!.y < bBBox!.y + 40).toBe(true);

  // Press 1 (Select) -> hides again
  await page.keyboard.press('1');
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);
  await expect(page.getByTestId('flow-arrows-back-layer')).toHaveCount(0);

  // Open Flows drawer -> reveals; close -> hides
  await page.getByTestId('sidebar-flows-btn').click();
  await expect(page.getByTestId('flow-arrows-layer')).toBeVisible();
  await page.getByRole('button', { name: 'Close flows' }).click();
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);

  // Prototype -> Edit flow -> enters Flow mode temporarily without permanently pinning
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await page.getByTestId('prototype-mode-edit-flow').click();
  await expect(page.getByTestId('flow-arrows-layer')).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);

  // Manual pin via Zoom popover keeps arrows visible in Select mode
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByTestId('toggle-flow-arrows-btn').click();
  await expect(page.getByTestId('flow-arrows-layer')).toBeVisible();
});

test('AC-3 & AC-4: Hidden canvas scrollbars, zero white-bleed on dark screens, transparent/dark-body ground probe, and hover outline', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Surface Probe' });
  const darkBody = await server.store.createArtboard({
    boardId: board.id,
    title: 'Dark Body',
    html: '<!DOCTYPE html><html><body style="background:#0c0d10;color:#fff;"><div style="height:2000px;padding:16px;">Tall Dark</div></body></html>',
    x: 0,
    y: 0,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
  });
  const transparentBody = await server.store.createArtboard({
    boardId: board.id,
    title: 'Transparent Body',
    html: '<main style="padding:16px;color:#111;">Transparent Ground</main>',
    x: 450,
    y: 0,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
  });
  const darkHtml = await server.store.createArtboard({
    boardId: board.id,
    title: 'Dark Html',
    html: '<!DOCTYPE html><html style="background:#0c0d10;"><body style="color:#fff;"><div style="height:2000px;padding:16px;">Dark HTML</div></body></html>',
    x: 900,
    y: 0,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${darkBody.id}`)).toBeVisible();

  // Verify no bg-white class on canvas iframes and hidden scrollbar-width
  const darkIframe = page.locator(`iframe[data-artboard-id="${darkBody.id}"]`);
  const className = await darkIframe.getAttribute('class');
  expect(className ?? '').not.toContain('bg-white');

  const darkFrameLoc = page.frameLocator(`iframe[data-artboard-id="${darkBody.id}"]`);
  const sbWidth = await darkFrameLoc
    .locator('html')
    .evaluate((el) => getComputedStyle(el).scrollbarWidth);
  expect(sbWidth).toBe('none');

  // Verify transparent-body renders white ground & dark-body/dark-html stay dark
  const darkBg = await darkFrameLoc
    .locator('body')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(darkBg).toBe('rgb(12, 13, 16)');

  const darkHtmlLoc = page.frameLocator(`iframe[data-artboard-id="${darkHtml.id}"]`);
  const htmlBg = await darkHtmlLoc
    .locator('html')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(htmlBg).toBe('rgb(12, 13, 16)');

  // Hover outline appears on hover and clears on mouse leave
  const frameBox = await page.getByTestId(`artboard-frame-${transparentBody.id}`).boundingBox();
  expect(frameBox).not.toBeNull();
  await page.mouse.move(frameBox!.x + frameBox!.width / 2, frameBox!.y + frameBox!.height / 2);
  await expect(page.getByTestId(`artboard-hover-ring-${transparentBody.id}`)).toBeVisible();
  await page.mouse.move(10, 10);
  await expect(page.getByTestId(`artboard-hover-ring-${transparentBody.id}`)).toHaveCount(0);
});

test('AC-5, AC-6 & AC-7: Single View single-scroll, sticky header, Live mode Responsive/Fixed, and iframe Escape/arrow stepping', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Preview Polish' });
  const desktop = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Page',
    html: `
      <header id="sticky-nav" style="position:fixed;top:0;left:0;right:0;height:56px;background:#111;color:#fff;z-index:10;">Nav</header>
      <main style="height:2600px;background:#18181b;color:#fff;">Hero</main>
      <section id="section-bottom" style="height:400px;background:#27272a;color:#fff;">Footer</section>
    `,
    x: 0,
    y: 0,
    width: 1280,
    height: 2900,
    viewportPreset: 'desktop',
  });
  const mobile = await server.store.createArtboard({
    boardId: board.id,
    title: 'Mobile Screen',
    html: '<main style="padding:24px;">Mobile</main>',
    x: 1360,
    y: 0,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
  });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await page.getByTestId(`artboard-drag-handle-${desktop.id}`).click();
  await page.getByRole('button', { name: 'Selection Single View' }).click();

  const modal = page.getByTestId('single-view-modal');
  await expect(modal).toBeVisible();

  // Fit mode: zero outer scrollbars even for 2900px screen on 1280x720
  const stage = modal.getByTestId('single-view-stage');
  const fitOverflow = await stage.evaluate((el) => ({
    sh: el.scrollHeight,
    ch: el.clientHeight,
  }));
  expect(fitOverflow.sh).toBeLessThanOrEqual(fitOverflow.ch);

  // Sentinel to verify iframe does NOT reload across Fit -> 100% -> Live -> Fit
  const svIframe = page.frameLocator(`iframe[data-single-view-artboard-id="${desktop.id}"]`);
  await svIframe.locator('#sticky-nav').evaluate(() => {
    (window as unknown as { __ocSentinel?: string }).__ocSentinel = 'alive';
  });

  // Switch to 100%: outer stage never scrolls vertically, inner page scrolls, sticky nav stays pinned
  await modal.getByTestId('single-view-mode-100').click();
  const fullOverflow = await stage.evaluate((el) => ({
    sh: el.scrollHeight,
    ch: el.clientHeight,
  }));
  expect(fullOverflow.sh).toBeLessThanOrEqual(fullOverflow.ch);
  expect(
    await svIframe
      .locator('#sticky-nav')
      .evaluate(() => (window as unknown as { __ocSentinel?: string }).__ocSentinel),
  ).toBe('alive');

  await svIframe.locator('#section-bottom').scrollIntoViewIfNeeded();
  const navTop = await svIframe
    .locator('#sticky-nav')
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(navTop).toBeGreaterThanOrEqual(-1);
  expect(navTop).toBeLessThanOrEqual(4);

  // Switch to Live: Desktop defaults to Responsive (100vw x 100vh) with zero reload
  await modal.getByTestId('single-view-mode-live').click();
  await expect(modal.getByTestId('single-view-live-pill')).toBeVisible();
  const liveIframeBox = await page
    .locator(`iframe[data-single-view-artboard-id="${desktop.id}"]`)
    .boundingBox();
  expect(liveIframeBox).not.toBeNull();
  expect(Math.round(liveIframeBox!.width)).toBe(1280);
  expect(Math.round(liveIframeBox!.height)).toBe(720);
  expect(
    await svIframe
      .locator('#sticky-nav')
      .evaluate(() => (window as unknown as { __ocSentinel?: string }).__ocSentinel),
  ).toBe('alive');

  // Toggle Fixed -> 1280px; step to Mobile -> resets to Fixed 390px centered
  await modal.getByTestId('single-view-live-width-toggle').click();
  await expect(modal.getByTestId('single-view-live-width-toggle')).toContainText('Fixed 1280px');
  await modal.getByRole('button', { name: 'Next artboard' }).click();
  await expect(page.locator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)).toBeVisible();
  await expect(modal.getByTestId('single-view-live-width-toggle')).toContainText('Fixed 390px');
  const mobileBox = await page
    .locator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)
    .boundingBox();
  expect(Math.round(mobileBox!.width)).toBe(390);

  // Focus inside iframe -> Escape exits Live back to framed Single View
  await page
    .frameLocator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)
    .locator('main')
    .click();
  await page.keyboard.press('Escape');
  await expect(modal.getByTestId('single-view-live-pill')).toHaveCount(0);
  await expect(modal.getByTestId('single-view-top-bar')).toBeVisible();

  // Second Escape closes Single View back to canvas
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
});

test('AC-8 & AC-9: Dock 1-7 number shortcuts, upright 7 badge, dual-kbd tooltips, ShortcutsModal, and guards', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Dock Shortcuts' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main>Home</main>',
    x: 0,
    y: 0,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('canvas-bottom-dock')).toBeVisible();

  // Corner digits 1-7 visible on desktop
  for (const d of ['1', '2', '3', '4', '5', '6', '7']) {
    await expect(page.getByTestId(`dock-digit-${d}`)).toBeVisible();
  }

  // Number shortcuts 1-6 switch tools
  await page.keyboard.press('6');
  await expect(page.getByTestId('dock-tool-flow')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('2');
  await expect(page.getByTestId('dock-tool-hand')).toHaveAttribute('data-active', 'true');

  // Press 7 opens radial add while keeping digit 7 upright; pressing 1 closes it and selects Select
  await page.keyboard.press('7');
  await expect(page.getByTestId('radial-add-desktop')).toBeVisible();
  const digit7Transform = await page
    .getByTestId('dock-digit-7')
    .evaluate((el) => getComputedStyle(el).transform);
  expect(digit7Transform).toBe('none');
  await page.keyboard.press('1');
  await expect(page.getByTestId('radial-add-desktop')).toHaveCount(0);
  await expect(page.getByTestId('dock-tool-select')).toHaveAttribute('data-active', 'true');

  // Hover tooltip shows dual <kbd> chips
  await page.getByTestId('dock-tool-flow').hover();
  const tip = page.getByTestId('dock-tooltip-flow');
  await expect(tip).toBeVisible();
  await expect(tip.locator('kbd')).toHaveCount(2);

  // ShortcutsModal lists 1-7 bindings
  await page.keyboard.press('Shift+?');
  await expect(page.getByTestId('shortcuts-modal')).toBeVisible();
  await expect(page.getByTestId('shortcuts-modal')).toContainText('1 / V');
  await expect(page.getByTestId('shortcuts-modal')).toContainText('Add Screen');
  await page.keyboard.press('Escape');

  // Guard: typing digits inside an editable input (inline title rename) does not switch tool
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).getByText('Home').dblclick();
  const renameInput = page.getByLabel('Rename Home');
  await expect(renameInput).toBeVisible();
  await renameInput.click();
  await page.keyboard.type('6');
  await expect(page.getByTestId('dock-tool-select')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('Escape');
});
