import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';
import {
  blockExternalNetwork,
  startTestCanvasServer,
  suppressQuickTour,
  trackPageErrors,
} from './helpers.js';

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
  const pageErrors = trackPageErrors(page);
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
  // Unpin so we can test 6 (Flow) and dual-layer z-index promotion cleanly
  await page.getByTestId('toggle-flow-arrows-btn').click();
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);

  // Close zoom popover and click empty canvas to clear artboard/flow selection so connector is idle (back layer)
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('canvas-viewport').click({ position: { x: 350, y: 450 } });
  await page.keyboard.press('Shift+1');
  await expect(page.getByTestId('flow-arrow-popover')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Selection Single View' })).toHaveCount(0);

  // Press 6 -> enters Flow mode, idle connector sits in back layer (z=5) behind artboard (z=10)
  await page.keyboard.press('6');
  await expect(page.getByTestId('flow-arrows-back-layer')).toBeVisible();
  await expect(
    page.getByTestId('flow-arrows-back-layer').getByTestId(`flow-arrow-${flow.id}`),
  ).toBeVisible();
  const backZ = await page
    .getByTestId('flow-arrows-back-layer')
    .evaluate((el) => Number(getComputedStyle(el).zIndex));
  const artZ = await page
    .getByTestId(`artboard-frame-${a2.id}`)
    .evaluate((el) => Number(getComputedStyle(el).zIndex));
  const frontZ = await page
    .getByTestId('flow-arrows-layer')
    .evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(backZ).toBeLessThan(artZ);
  expect(frontZ).toBeGreaterThan(artZ);

  // Clicking connector promotes it to front layer (z=25); pressing v returns to Select & hides
  const idleCircle = page
    .getByTestId('flow-arrows-back-layer')
    .getByTestId(`flow-arrow-${flow.id}`)
    .locator('circle');
  await expect
    .poll(async () => {
      const b = await idleCircle.boundingBox();
      return Boolean(b && b.y >= 0 && b.y < 900 && b.x >= 0 && b.x < 1440);
    })
    .toBe(true);
  await idleCircle.click({ force: true });
  await expect(
    page.getByTestId('flow-arrows-layer').getByTestId(`flow-arrow-${flow.id}`),
  ).toBeVisible();
  await page.keyboard.press('v');
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);
  pageErrors.assertNoErrors();
});

test('AC-3 & AC-4: Hidden canvas scrollbars, zero white-bleed on dark screens, transparent/dark-body ground probe, and hover outline', async ({
  page,
}) => {
  const pageErrors = trackPageErrors(page);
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

  // Soft elevation shadow at rest
  const frameShadow = await page
    .getByTestId(`artboard-frame-${darkBody.id}`)
    .locator('.rounded-xl.overflow-hidden')
    .first()
    .evaluate((el) => getComputedStyle(el).boxShadow);
  expect(frameShadow).not.toBe('none');

  // Transparent-body artboard renders white ground on Dark studio canvas
  const transparentPng = PNG.sync.read(
    await page.locator(`iframe[data-artboard-id="${transparentBody.id}"]`).screenshot(),
  );
  const tOffset =
    (Math.floor(transparentPng.height / 2) * transparentPng.width +
      Math.floor(transparentPng.width / 2)) *
    4;
  expect(transparentPng.data[tOffset]).toBeGreaterThanOrEqual(245);
  expect(transparentPng.data[tOffset + 1]).toBeGreaterThanOrEqual(245);
  expect(transparentPng.data[tOffset + 2]).toBeGreaterThanOrEqual(245);

  // Interact (5) scrolls darkBody cleanly while keeping scrollbar hidden and scrolled ground dark
  await page.keyboard.press('5');
  const scrolledY = await darkFrameLoc.locator('html').evaluate(() => {
    window.scrollTo(0, 1000);
    return window.scrollY;
  });
  expect(scrolledY).toBeGreaterThan(900);
  const scrolledDarkPng = PNG.sync.read(await darkIframe.screenshot());
  const dOffset =
    (Math.floor(scrolledDarkPng.height / 2) * scrolledDarkPng.width +
      Math.floor(scrolledDarkPng.width / 2)) *
    4;
  expect(scrolledDarkPng.data[dOffset]).toBeLessThan(30);
  expect(scrolledDarkPng.data[dOffset + 1]).toBeLessThan(30);
  expect(scrolledDarkPng.data[dOffset + 2]).toBeLessThan(30);
  let maxEdgeBright = 0;
  for (let x = 15; x < scrolledDarkPng.width - 15; x++) {
    for (const y of [0, 1, scrolledDarkPng.height - 2, scrolledDarkPng.height - 1]) {
      const o = (y * scrolledDarkPng.width + x) * 4;
      maxEdgeBright = Math.max(
        maxEdgeBright,
        scrolledDarkPng.data[o] ?? 0,
        scrolledDarkPng.data[o + 1] ?? 0,
        scrolledDarkPng.data[o + 2] ?? 0,
      );
    }
  }
  expect(maxEdgeBright).toBeLessThan(50);
  await page.keyboard.press('1');

  // Compare Mode uses thin scrollbar
  await page.getByTestId(`artboard-drag-handle-${darkBody.id}`).click();
  await page.getByTestId(`artboard-drag-handle-${darkHtml.id}`).click({ modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.getByTestId('compare-modal')).toBeVisible();
  const compareSb = await page
    .frameLocator(`iframe[data-compare-artboard-id="${darkBody.id}"]`)
    .locator('html')
    .evaluate((el) => getComputedStyle(el).scrollbarWidth);
  expect(compareSb).toBe('thin');
  await page.getByRole('button', { name: 'Close Compare Mode' }).click();
  await expect(page.getByTestId('compare-modal')).toHaveCount(0);

  // Downloaded export.html keeps default browser scrollbars untouched
  const exportRes = await page.request.get(
    `${server.url}/api/artboards/${darkBody.id}/export.html`,
  );
  expect(exportRes.status()).toBe(200);
  expect(await exportRes.text()).not.toContain('data-open-canvas-layer="scrollbar-control"');
  pageErrors.assertNoErrors();
});

test('AC-5, AC-6 & AC-7: Single View single-scroll, sticky header, Live mode Responsive/Fixed, and iframe Escape/arrow stepping', async ({
  page,
}) => {
  const pageErrors = trackPageErrors(page);
  const board = await server.store.createBoard({ name: 'Preview Polish' });
  const desktop = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Page',
    html: `
      <div style="min-height:100%">
        <header id="sticky-nav" style="position:sticky;top:0;height:56px;background:#111;color:#fff;z-index:10;">Nav</header>
        <main style="height:2600px;background:#18181b;color:#fff;">Hero</main>
        <section id="section-bottom" style="height:400px;background:#27272a;color:#fff;">Footer</section>
      </div>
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
  const wideDesktop = await server.store.createArtboard({
    boardId: board.id,
    title: 'Wide Desktop',
    html: '<main style="width:1440px;height:600px;padding:24px;">Wide 1440</main>',
    x: 1820,
    y: 0,
    width: 1440,
    height: 900,
    viewportPreset: 'desktop',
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

  // Sentinel to verify iframe does NOT reload across Fit -> 100% -> Full Screen -> 100% -> Fit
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
  const svSbWidth = await svIframe
    .locator('html')
    .evaluate((el) => getComputedStyle(el).scrollbarWidth);
  expect(svSbWidth).toBe('thin');

  // Bottom dock uses Full Screen (no "Live" label)
  await expect(modal.getByTestId('single-view-bottom-dock')).not.toContainText(/\bLive\b/);
  await expect(modal.getByTestId('single-view-mode-fullscreen')).toHaveText('Full Screen');

  // Switch to Full Screen: Desktop defaults to Responsive (100vw x 100vh) with zero reload
  await modal.getByTestId('single-view-mode-fullscreen').click();
  const fullScreenPill = modal.getByTestId('single-view-fullscreen-pill');
  await expect(fullScreenPill).toBeVisible();
  await expect(fullScreenPill).toContainText('Exit Full Screen');
  await expect(fullScreenPill).not.toContainText(/\bLive\b/);
  const restOpacity = await fullScreenPill.evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(restOpacity).toBeLessThan(0.5);
  await fullScreenPill.hover();
  await expect
    .poll(() => fullScreenPill.evaluate((el) => Number(getComputedStyle(el).opacity)))
    .toBeGreaterThanOrEqual(0.9);
  const fullScreenIframeBox = await page
    .locator(`iframe[data-single-view-artboard-id="${desktop.id}"]`)
    .boundingBox();
  expect(fullScreenIframeBox).not.toBeNull();
  expect(Math.round(fullScreenIframeBox!.width)).toBe(1280);
  expect(Math.round(fullScreenIframeBox!.height)).toBe(720);
  expect(
    await svIframe
      .locator('#sticky-nav')
      .evaluate(() => (window as unknown as { __ocSentinel?: string }).__ocSentinel),
  ).toBe('alive');

  // Toggle Fixed -> 1280px; step to Mobile -> resets to centered Fixed 390px
  await modal.getByTestId('single-view-fullscreen-width-toggle').click();
  await expect(modal.getByTestId('single-view-fullscreen-width-toggle')).toContainText(
    'Fixed 1280px',
  );
  await modal.getByRole('button', { name: 'Next artboard' }).click();
  await expect(page.locator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)).toBeVisible();
  await expect(modal.getByTestId('single-view-fullscreen-width-toggle')).toContainText(
    'Fixed 390px',
  );
  const mobileBox = await page
    .locator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)
    .boundingBox();
  expect(Math.round(mobileBox!.width)).toBe(390);
  expect(Math.abs(mobileBox!.x - (1280 - 390) / 2)).toBeLessThanOrEqual(2);

  // Focus inside iframe -> ArrowRight steps to wideDesktop & resets to Responsive, ArrowLeft returns, ArrowRight returns to wideDesktop
  await page
    .frameLocator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)
    .locator('main')
    .click();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator(`iframe[data-single-view-artboard-id="${wideDesktop.id}"]`),
  ).toBeVisible();
  await expect(modal.getByTestId('single-view-fullscreen-width-toggle')).toContainText(
    'Responsive',
  );
  await page
    .frameLocator(`iframe[data-single-view-artboard-id="${wideDesktop.id}"]`)
    .locator('main')
    .waitFor();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)).toBeVisible();
  await page
    .frameLocator(`iframe[data-single-view-artboard-id="${mobile.id}"]`)
    .locator('main')
    .waitFor();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator(`iframe[data-single-view-artboard-id="${wideDesktop.id}"]`),
  ).toBeVisible();

  // Wide 1440px artboard in Fixed mode on 1280px viewport scrolls horizontally without clipping
  await modal.getByTestId('single-view-fullscreen-width-toggle').click();
  await expect(modal.getByTestId('single-view-fullscreen-width-toggle')).toContainText(
    'Fixed 1440px',
  );
  const wideOverflow = await stage.evaluate((el) => ({
    sw: el.scrollWidth,
    cw: el.clientWidth,
    ox: getComputedStyle(el).overflowX,
  }));
  expect(wideOverflow.ox).toBe('auto');
  expect(wideOverflow.sw).toBeGreaterThan(wideOverflow.cw);
  const wideBox = await page
    .locator(`iframe[data-single-view-artboard-id="${wideDesktop.id}"]`)
    .boundingBox();
  expect(Math.round(wideBox!.width)).toBe(1440);
  expect(wideBox!.x).toBeGreaterThanOrEqual(-1);

  // Exit Full Screen -> unwinds back to 100% -> switch to Fit -> re-enter Full Screen -> iframe-focused Escape returns to Fit with ResizeObserver intact
  await modal.getByTestId('single-view-exit-fullscreen-btn').click();
  await expect(modal.getByTestId('single-view-fullscreen-pill')).toHaveCount(0);
  await expect(modal.getByTestId('single-view-mode-100')).toHaveCSS('font-weight', '600');
  await modal.getByTestId('single-view-mode-fit').click();
  await modal.getByTestId('single-view-mode-fullscreen').click();
  await page
    .frameLocator(`iframe[data-single-view-artboard-id="${wideDesktop.id}"]`)
    .locator('main')
    .click();
  await page.keyboard.press('Escape');
  await expect(modal.getByTestId('single-view-fullscreen-pill')).toHaveCount(0);
  await expect(modal.getByTestId('single-view-top-bar')).toBeVisible();

  const beforeResizeBox = await page
    .locator(`iframe[data-single-view-artboard-id="${wideDesktop.id}"]`)
    .boundingBox();
  await page.setViewportSize({ width: 920, height: 560 });
  await expect
    .poll(async () => {
      const b = await page
        .locator(`iframe[data-single-view-artboard-id="${wideDesktop.id}"]`)
        .boundingBox();
      return b?.width ?? 9999;
    })
    .toBeLessThan(beforeResizeBox!.width);

  // Second Escape closes Single View back to canvas
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  // AC-5: Prototype Player 100% mode single-scroll clamping + thin scrollbar
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await page.getByTestId('proto-zoom-toggle-btn').click();
  await expect(page.getByTestId('proto-zoom-toggle-btn')).toContainText('100%');
  const protoOverflow = await page.getByTestId('prototype-stage').evaluate((el) => ({
    sh: el.scrollHeight,
    ch: el.clientHeight,
  }));
  expect(protoOverflow.sh).toBeLessThanOrEqual(protoOverflow.ch);
  const protoFrame = page.locator('[data-testid="prototype-stage"] iframe');
  const protoSbWidth = await protoFrame
    .contentFrame()
    .locator('html')
    .evaluate((el) => getComputedStyle(el).scrollbarWidth);
  expect(protoSbWidth).toBe('thin');
  const protoScrollY = await protoFrame
    .contentFrame()
    .locator('html')
    .evaluate(() => {
      window.scrollTo(0, 600);
      return window.scrollY;
    });
  expect(protoScrollY).toBeGreaterThan(0);
  pageErrors.assertNoErrors();
});

test('AC-8 & AC-9: Dock 1-7 number shortcuts, upright 7 badge, dual-kbd tooltips, ShortcutsModal, and guards', async ({
  page,
}) => {
  const pageErrors = trackPageErrors(page);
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

  // Press 7 opens radial add while keeping digit 7 upright; second 7 closes; 7 then Escape closes; 1 closes and selects Select
  await page.keyboard.press('7');
  await expect(page.getByTestId('radial-add-desktop')).toBeVisible();
  const digit7Transform = await page
    .getByTestId('dock-digit-7')
    .evaluate((el) => getComputedStyle(el).transform);
  expect(digit7Transform).toBe('none');
  await page.keyboard.press('7');
  await expect(page.getByTestId('radial-add-desktop')).toHaveCount(0);
  await page.keyboard.press('7');
  await expect(page.getByTestId('radial-add-desktop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('radial-add-desktop')).toHaveCount(0);
  await page.keyboard.press('7');
  await expect(page.getByTestId('radial-add-desktop')).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByTestId('radial-add-desktop')).toHaveCount(0);
  await expect(page.getByTestId('dock-tool-select')).toHaveAttribute('data-active', 'true');

  // Hover tooltips show dual/single <kbd> chips without bullet separators
  await page.getByTestId('dock-tool-flow').hover();
  const tip = page.getByTestId('dock-tooltip-flow');
  await expect(tip).toBeVisible();
  await expect(tip.locator('kbd')).toHaveCount(2);
  expect(await tip.textContent()).not.toContain('•');

  await page.getByTestId('dock-radial-add-btn').hover();
  const addTip = page.getByTestId('dock-tooltip-radial-add');
  await expect(addTip).toBeVisible();
  await expect(addTip.locator('kbd')).toHaveText('7');
  expect(await addTip.textContent()).not.toContain('•');

  // Guard: modifier Shift+1 does not switch tool away from Hand
  await page.keyboard.press('2');
  await expect(page.getByTestId('dock-tool-hand')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('Shift+1');
  await expect(page.getByTestId('dock-tool-hand')).toHaveAttribute('data-active', 'true');

  // ShortcutsModal lists 1-7 bindings & modal blocks number shortcuts
  await page.keyboard.press('Shift+?');
  await expect(page.getByTestId('shortcuts-modal')).toBeVisible();
  await expect(page.getByTestId('shortcuts-modal')).toContainText('1 / V');
  await expect(page.getByTestId('shortcuts-modal')).toContainText('Add Screen');
  await page.keyboard.press('6');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcuts-modal')).toHaveCount(0);
  await expect(page.getByTestId('dock-tool-hand')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('1');

  // Guard: Prototype mode ignores 1-7 shortcuts
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await page.keyboard.press('6');
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await page.getByTestId('mode-design-btn').click();
  await expect(page.getByTestId('canvas-bottom-dock')).toBeVisible();

  // Guard: typing digits inside an editable input (inline title rename) does not switch tool
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).getByText('Home').dblclick();
  const renameInput = page.getByLabel('Rename Home');
  await expect(renameInput).toBeVisible();
  await renameInput.click();
  await page.keyboard.type('6');
  await expect(page.getByTestId('dock-tool-select')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('Escape');

  // Compact / phone viewport hides dock corner digits
  await page.setViewportSize({ width: 390, height: 844 });
  for (const d of ['1', '2', '3', '4', '5', '6', '7']) {
    await expect(page.getByTestId(`dock-digit-${d}`)).toHaveCount(0);
  }
  pageErrors.assertNoErrors();
});

test('AC-1 & AC-9: Shared Board hides flow arrows by default and read-only viewer keeps fixed 1/2/3/5 shortcuts', async ({
  page,
}) => {
  await cleanup();
  const pageErrors = trackPageErrors(page);
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { createServer } = await import('node:net');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'oc-polish-cloud-e2e-'));
  const port = await new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const p = typeof addr === 'object' && addr ? addr.port : 0;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });

  const cloudServer = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(dir, 'cloud.sqlite'),
    assetsDir: join(dir, 'assets'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      ...CLOUD_TEST_OAUTH_ENV,
    },
  });
  cleanup = async () => {
    await cloudServer.close();
    rmSync(dir, { recursive: true, force: true });
  };

  await blockExternalNetwork(page, cloudServer.url);
  const owner = createCloudTestSession(cloudServer.authStore!, {
    providerUserId: 'gh-polish-owner',
    email: 'polish-owner@example.com',
    name: 'Polish Owner',
  });
  const viewer = createCloudTestSession(cloudServer.authStore!, {
    providerUserId: 'gh-polish-viewer',
    email: 'polish-viewer@example.com',
    name: 'Polish Viewer',
  });
  cloudServer.authStore!.reconcileOwnerWorkspacePlans(
    owner.user.id,
    new Set(['polish-owner@example.com']),
  );
  const team = cloudServer.authStore!.createTeamWorkspace({
    userId: owner.user.id,
    sessionId: owner.sessionId,
    name: 'Polish Team',
    maxTeams: 5,
  });
  cloudServer.authStore!.addWorkspaceMember({
    workspaceId: team.workspace.id,
    userId: viewer.user.id,
    role: 'viewer',
  });
  const viewerSession = cloudServer.authStore!.createSession({
    userId: viewer.user.id,
    workspaceId: team.workspace.id,
  });

  const board = await cloudServer.store.createBoard({
    name: 'Shared & ReadOnly Board',
    workspaceId: team.workspace.id,
  });
  const a1 = await cloudServer.store.createArtboard({
    boardId: board.id,
    title: 'First',
    html: '<main><button id="go">Go</button></main>',
    x: 0,
    y: 0,
  });
  const a2 = await cloudServer.store.createArtboard({
    boardId: board.id,
    title: 'Second',
    html: '<main>Second</main>',
    x: 500,
    y: 0,
  });
  await cloudServer.store.createFlow({
    boardId: board.id,
    fromArtboardId: a1.id,
    toArtboardId: a2.id,
    triggerSelector: '#go',
  });
  const share = await cloudServer.store.upsertBoardShare(board.id, {
    enabled: true,
    defaultMode: 'canvas',
    allowComments: false,
  });

  // 1. Shared Board View (/s/:token) hides flow arrows by default
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${cloudServer.url}/s/${share.token}`);
  await expect(page.getByText('Shared & ReadOnly Board')).toBeVisible();
  await expect(page.getByTestId('flow-arrows-layer')).toHaveCount(0);
  await expect(page.getByTestId('flow-arrows-back-layer')).toHaveCount(0);

  // 2. Read-only viewer session: 4/6/7 are hidden & no-ops; 1/2/3/5 retain fixed tool bindings
  await page.context().addCookies([
    {
      name: 'oc_session',
      value: viewerSession.token,
      domain: '127.0.0.1',
      path: '/',
    },
  ]);
  await page.goto(`${cloudServer.url}/boards/${board.id}`);
  await expect(page.getByTestId('canvas-bottom-dock')).toBeVisible();
  await expect(page.getByTestId('dock-tool-edit')).toHaveCount(0);
  await expect(page.getByTestId('dock-tool-flow')).toHaveCount(0);
  await expect(page.getByTestId('dock-radial-add-btn')).toHaveCount(0);
  for (const d of ['1', '2', '3', '5']) {
    await expect(page.getByTestId(`dock-digit-${d}`)).toBeVisible();
  }
  for (const d of ['4', '6', '7']) {
    await expect(page.getByTestId(`dock-digit-${d}`)).toHaveCount(0);
  }

  // Pressing 4, 6, 7 are no-ops
  for (const key of ['4', '6', '7']) {
    await page.keyboard.press(key);
    await expect(page.getByTestId('dock-tool-select')).toHaveAttribute('data-active', 'true');
  }
  await expect(page.getByTestId('radial-add-desktop')).toHaveCount(0);

  // Pressing 2, 3, 5, 1 activate Hand, Comment, Interact, Select
  await page.keyboard.press('2');
  await expect(page.getByTestId('dock-tool-hand')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('3');
  await expect(page.getByTestId('dock-tool-comment')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('5');
  await expect(page.getByTestId('dock-tool-interact')).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('1');
  await expect(page.getByTestId('dock-tool-select')).toHaveAttribute('data-active', 'true');
  pageErrors.assertNoErrors();
});
