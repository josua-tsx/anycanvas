import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-single-view-v5-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('Single View SV01-SV04: 3 top pills, single Export menu, bottom dock, focus restore, and mobile fit (AC-2, AC-3)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Single View v5' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Home Hero',
    html: '<main><h1>Home Hero</h1></main>',
    x: 0,
    y: 0,
    viewportPreset: 'desktop',
  });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Checkout',
    html: '<main><h1>Checkout</h1></main>',
    x: 1360,
    y: 0,
    viewportPreset: 'mobile',
    width: 390,
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  const triggerBtn = page.getByRole('button', { name: 'Selection Single View' });
  await triggerBtn.click();

  const modal = page.getByTestId('single-view-modal');
  await expect(modal).toBeVisible();

  // Floating top pills: Back + Title | Export menu (no Single/3-Up toggle, no second Close button, no Live/Full Screen mode in top bar)
  const topBar = modal.getByTestId('single-view-top-bar');
  await expect(topBar.getByTestId('single-view-back-btn')).toBeVisible();
  await expect(topBar).toContainText('Home Hero');
  await expect(topBar.getByRole('button', { name: 'Close Single View' })).toHaveCount(0);
  await expect(topBar.getByTestId('single-view-mode-single')).toHaveCount(0);
  await expect(topBar.getByTestId('single-view-mode-three-up')).toHaveCount(0);
  await expect(topBar.getByTestId('single-view-mode-fullscreen')).toHaveCount(0);
  await expect(topBar.getByTestId('single-view-mode-live')).toHaveCount(0);
  await expect(topBar.getByTestId('single-view-export-menu-btn')).toBeVisible();

  // Export menu has PNG image and HTML file
  await topBar.getByTestId('single-view-export-menu-btn').click();
  await expect(modal.getByTestId('single-view-export-png')).toBeVisible();
  await expect(modal.getByTestId('single-view-export-html')).toBeVisible();

  // Intercept /export.png to verify server-first PNG export contract
  let pngRequested = false;
  await page.route(`**/api/artboards/${a1.id}/export.png`, async (route) => {
    pngRequested = true;
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: {
        'Content-Disposition': 'attachment; filename="home-hero.png"',
      },
      body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    });
  });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    modal.getByTestId('single-view-export-png').click(),
  ]);
  expect(pngRequested).toBe(true);
  expect(download.suggestedFilename()).toBe('home-hero.png');

  // Bottom dock navigation: pager + read-only dimensions (no Desktop/Tablet/Mobile buttons) + Fit/100% | Full Screen (no "Live" label)
  const bottomDock = modal.getByTestId('single-view-bottom-dock');
  await expect(bottomDock).toContainText('1 / 2');
  await expect(bottomDock.getByTestId('single-view-dimensions')).toHaveText('Desktop 1280×800');
  await expect(bottomDock.getByRole('button', { name: /Desktop viewport/ })).toHaveCount(0);
  await expect(bottomDock.getByRole('button', { name: /Tablet viewport/ })).toHaveCount(0);
  await expect(bottomDock.getByRole('button', { name: /Mobile viewport/ })).toHaveCount(0);
  await expect(bottomDock.getByTestId('single-view-mode-fullscreen')).toHaveText('Full Screen');
  await expect(bottomDock).not.toContainText(/\bLive\b/);
  await bottomDock.getByRole('button', { name: 'Next artboard' }).click();
  await expect(topBar).toContainText('Checkout');
  await expect(bottomDock).toContainText('2 / 2');
  await expect(bottomDock.getByTestId('single-view-dimensions')).toHaveText('Mobile 390×844');

  // Fit / 100% zoom toggle preserves artboard width
  const frame = modal.locator('iframe[data-single-view-artboard-id]').first();
  await expect(frame).toHaveCSS('width', '390px');
  await bottomDock.getByRole('button', { name: '100%' }).click();
  await expect(frame).toHaveCSS('width', '390px');
  await expect(frame).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await bottomDock.getByRole('button', { name: 'Fit' }).click();

  // Escape closes Single View and restores focus to trigger
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(triggerBtn).toBeFocused();

  // Phone SV04 (390x844): zero horizontal overflow or clipped controls
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByRole('button', { name: 'Selection Single View' }).click();
  await expect(modal).toBeVisible();
  const mobileOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.clientWidth);
});

test('AC-1 & AC-2: preview navigation guard blocks unwired links/forms and smooth-scrolls valid #id anchors', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Nav Guard Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing',
    html: `
      <main style="padding:24px">
        <a href="/pricing" id="rel-link">Pricing</a>
        <a href="https://example.com" id="ext-link">External</a>
        <a href="#how-it-works" id="valid-anchor">How it works</a>
        <a href="#missing-target" id="missing-anchor">Missing</a>
        <map name="m"><area shape="rect" coords="0,0,80,40" href="/area-target" id="area-link" alt="Area" /></map>
        <img usemap="#m" width="80" height="40" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="" />
        <form action="/submit" id="nav-form"><button type="submit" id="submit-btn">Send</button></form>
        <div style="height:1400px">Spacer</div>
        <section id="how-it-works"><h2>How It Works Section</h2></section>
      </main>
    `,
    x: 0,
    y: 0,
    viewportPreset: 'desktop',
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Alt',
    html: '<main><a href="/other" id="cmp-link">Other</a></main>',
    x: 1360,
    y: 0,
    viewportPreset: 'desktop',
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // 1. Single View: external/relative links, <area>, missing #id, and <form> never blank the iframe; valid #id scrolls
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByRole('button', { name: 'Selection Single View' }).click();
  const svFrame = page.frameLocator(`iframe[data-single-view-artboard-id="${a1.id}"]`);
  await expect(svFrame.locator('#rel-link')).toBeVisible();
  await svFrame.locator('#rel-link').click();
  await svFrame.locator('#ext-link').click();
  await svFrame.locator('#missing-anchor').click();
  await svFrame.locator('#submit-btn').click();
  await svFrame.locator('img[usemap="#m"]').click({ position: { x: 10, y: 10 } });
  await expect(svFrame.locator('#rel-link')).toBeVisible();

  await svFrame.locator('#valid-anchor').click();
  await expect
    .poll(() =>
      svFrame.locator('html').evaluate((el) => el.ownerDocument.defaultView?.scrollY ?? 0),
    )
    .toBeGreaterThan(200);
  await page.getByTestId('single-view-back-btn').click();
  await expect(page.getByTestId('single-view-modal')).toHaveCount(0);

  // 2. Compare modal: unwired link stays rendered
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByTestId(`artboard-drag-handle-${a2.id}`).click({ modifiers: ['Shift'] });
  await page.getByTestId('selection-action-bar').getByRole('button', { name: 'Compare' }).click();
  const cmpFrame = page.frameLocator('[data-testid="compare-modal"] iframe').first();
  await cmpFrame.locator('#rel-link').click();
  await expect(cmpFrame.locator('#rel-link')).toBeVisible();
  await page
    .getByTestId('compare-modal')
    .getByRole('button', { name: /Close|Back/i })
    .first()
    .click();
  await expect(page.getByTestId('compare-modal')).toHaveCount(0);

  // 3. Canvas Interact mode: unwired link & form stay rendered
  await page.getByTestId('dock-tool-interact').click();
  const interactFrame = page.frameLocator(`[data-testid="artboard-frame-${a1.id}"] iframe`);
  await interactFrame.locator('#rel-link').click();
  await interactFrame.locator('#submit-btn').click();
  await expect(interactFrame.locator('#rel-link')).toBeVisible();
});
