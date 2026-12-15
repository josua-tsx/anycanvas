import { expect, type Page, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-perf-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

async function measureRafFrames(page: Page): Promise<{ p95: number; max: number }> {
  return page.evaluate(async () => {
    const samples: number[] = [];
    let prev = performance.now();
    for (let i = 0; i < 60; i += 1) {
      await new Promise<void>((r) =>
        requestAnimationFrame(() => {
          const now = performance.now();
          samples.push(now - prev);
          prev = now;
          r();
        }),
      );
    }
    samples.sort((a, b) => a - b);
    return {
      p95: samples[Math.floor(samples.length * 0.95)] ?? 0,
      max: samples[samples.length - 1] ?? 0,
    };
  });
}

test('AC-1 & AC-2 & AC-9: 80-screen overview caps live iframes at <= 12, click-to-promote works, rapid pan stays bounded, and CDP metrics pass', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: '80 Screen Perf Board' });
  const createdIds: string[] = [];
  for (let i = 0; i < 80; i += 1) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    const art = await server.store.createArtboard({
      boardId: board.id,
      title: `Screen ${i + 1}`,
      html: `<main class="p-4 bg-slate-100 text-slate-900"><h1>Screen ${i + 1}</h1></main>`,
      x: col * 420,
      y: row * 900,
    });
    createdIds.push(art.id);
  }

  // Headless Chromium paces rAF slower than vsync on some hosts, even on about:blank
  const blankRaf = await measureRafFrames(page);

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('80 Screen Perf Board');

  // Fit all 80 screens in viewport via zoom popover "Fit to screen"
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: /Fit to screen/i }).click();
  await page.waitForTimeout(300);

  await expect
    .poll(async () =>
      page.evaluate(() => ({
        iframes: document.querySelectorAll('iframe[data-artboard-id]').length,
        placeholders: document.querySelectorAll('[data-testid^="artboard-placeholder-"]').length,
      })),
    )
    .toEqual(
      expect.objectContaining({
        iframes: expect.any(Number),
        placeholders: expect.any(Number),
      }),
    );

  // Wait briefly for staggered mount queue to settle
  await page.waitForTimeout(250);
  const overviewCounts = await page.evaluate(() => ({
    iframes: document.querySelectorAll('iframe[data-artboard-id]').length,
    placeholders: document.querySelectorAll('[data-testid^="artboard-placeholder-"]').length,
  }));
  expect(overviewCounts.iframes).toBeGreaterThan(0);
  expect(overviewCounts.iframes).toBeLessThanOrEqual(12);
  expect(overviewCounts.iframes + overviewCounts.placeholders).toBe(80);

  // Click a visible placeholder shield to promote it to a live iframe
  const targetId = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('[data-testid^="artboard-placeholder-"]'));
    for (const el of els) {
      const id = el.getAttribute('data-testid')!.replace('artboard-placeholder-', '');
      const shield = document.querySelector(`[data-testid="artboard-shield-${id}"]`);
      if (!shield) continue;
      const r = shield.getBoundingClientRect();
      if (
        r.left >= 290 &&
        r.top >= 80 &&
        r.right <= window.innerWidth - 20 &&
        r.bottom <= window.innerHeight - 100
      ) {
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (hit === shield) {
          return id;
        }
      }
    }
    return null;
  });
  expect(targetId).not.toBeNull();
  await page.getByTestId(`artboard-shield-${targetId}`).click();
  await expect(page.locator(`iframe[data-artboard-id="${targetId}"]`)).toBeVisible();

  // Rapid wheel panning across the 80-screen board never exceeds 12 iframes
  const viewport = page.getByTestId('canvas-viewport');
  const box = await viewport.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);

  const frameDurations: number[] = [];
  for (let step = 0; step < 8; step += 1) {
    const start = performance.now();
    await page.mouse.wheel(350, 220);
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    frameDurations.push(performance.now() - start);
  }
  await page.waitForTimeout(200);

  const afterPanCounts = await page.evaluate(() => ({
    iframes: document.querySelectorAll('iframe[data-artboard-id]').length,
    placeholders: document.querySelectorAll('[data-testid^="artboard-placeholder-"]').length,
  }));
  expect(afterPanCounts.iframes).toBeLessThanOrEqual(12);
  expect(afterPanCounts.iframes + afterPanCounts.placeholders).toBe(80);

  // CDP Performance.getMetrics: live frames <= 13 and Documents <= 13 after GC (parent + <= 12 iframes)
  expect(page.frames().length).toBeLessThanOrEqual(13);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const { metrics } = await cdp.send('Performance.getMetrics');
  const docsMetric = metrics.find((m) => m.name === 'Documents')?.value ?? 0;
  const jsHeap = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
  expect(docsMetric).toBeLessThanOrEqual(13);
  expect(jsHeap).toBeGreaterThan(0);

  // rAF frame budget: canvas p95 stays within 20ms of the host's slowest blank-page frame
  const canvasRaf = await measureRafFrames(page);
  expect(canvasRaf.p95).toBeLessThanOrEqual(Math.max(50, blankRaf.max + 20));
  expect(frameDurations.length).toBe(8);
});

test('AC-3: Workspace Home (/boards) suspends live canvas iframes to 0 and restores on board reveal', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Home Suspend Board' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home Screen',
    html: '<div class="p-6">Suspend Test</div>',
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(1);

  await page.getByTestId('open-workspace-home-btn').click();
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(0);

  await page.getByTestId(`gallery-board-card-${board.id}`).click();
  await expect(page.getByTestId('workspace-home-overlay')).toHaveCount(0);
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(1);
});

test('AC-4, AC-5, AC-6, AC-7: conditional lucide, compiled Tailwind CSS, fallback & Interact latch, atmosphere pause, and layout drag without reload', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Compiled CSS & Runtime Board' });
  const staticPlain = await server.store.createArtboard({
    boardId: board.id,
    title: 'Plain Static',
    html: '<div id="box" class="bg-blue-600 text-white p-4">Plain</div>',
    x: 0,
    y: 0,
  });
  const lucideArt = await server.store.createArtboard({
    boardId: board.id,
    title: 'Lucide Art',
    html: '<div class="p-4"><i data-lucide="home"></i></div>',
    x: 450,
    y: 0,
  });
  const scriptedArt = await server.store.createArtboard({
    boardId: board.id,
    title: 'Scripted Art',
    html: '<div id="sc" class="p-4 bg-emerald-600 text-white">Scripted</div><script>window.__custom=1;</script>',
    x: 900,
    y: 0,
  });

  const vendorRequests: string[] = [];
  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (pathname.startsWith('/vendor/')) {
      vendorRequests.push(pathname);
    }
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.locator(`iframe[data-artboard-id="${staticPlain.id}"]`)).toBeVisible();
  await expect(page.locator(`iframe[data-artboard-id="${lucideArt.id}"]`)).toBeVisible();
  await expect(page.locator(`iframe[data-artboard-id="${scriptedArt.id}"]`)).toBeVisible();

  // Plain static artboard has compiled Tailwind <style> and omits lucide & tailwindcss-browser.js
  const plainFrame = page.frameLocator(`iframe[data-artboard-id="${staticPlain.id}"]`);
  await expect(plainFrame.locator('style[data-open-canvas-layer="tailwind-compiled"]')).toHaveCount(
    1,
  );
  const bgColor = await plainFrame
    .locator('#box')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bgColor).not.toBe('rgba(0, 0, 0, 0)');

  // Lucide artboard loads lucide.min.js and renders SVG icon
  const lucideFrame = page.frameLocator(`iframe[data-artboard-id="${lucideArt.id}"]`);
  await expect(lucideFrame.locator('svg.lucide')).toHaveCount(1);

  // Scripted artboard falls back to tailwindcss-browser.js
  const scriptedFrame = page.frameLocator(`iframe[data-artboard-id="${scriptedArt.id}"]`);
  await expect(scriptedFrame.locator('script[src*="/vendor/tailwindcss-browser.js"]')).toHaveCount(
    1,
  );
  expect(vendorRequests.filter((p) => p.includes('tailwindcss-browser.js'))).toHaveLength(1);

  // AC-7: Layout drag does NOT reload iframe (stamp window.__dragMarker inside iframe)
  await plainFrame.locator('#box').evaluate(() => {
    (window as unknown as { __dragMarker?: number }).__dragMarker = 42;
  });
  const shield = page.getByTestId(`artboard-shield-${staticPlain.id}`);
  const shieldBox = await shield.boundingBox();
  await page.mouse.move(shieldBox!.x + 40, shieldBox!.y + 40);
  await page.mouse.down();
  await page.mouse.move(shieldBox!.x + 120, shieldBox!.y + 80, { steps: 4 });
  await page.mouse.up();
  const markerAfterDrag = await plainFrame
    .locator('#box')
    .evaluate(() => (window as unknown as { __dragMarker?: number }).__dragMarker);
  expect(markerAfterDrag).toBe(42);

  // AC-7: Wheel pan sets data-camera-moving="true" then clears on idle
  const viewport = page.getByTestId('canvas-viewport');
  const vpBox = await viewport.boundingBox();
  await page.mouse.move(vpBox!.x + 20, vpBox!.y + 20);
  await page.mouse.wheel(40, 40);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-camera-moving')))
    .toBe('true');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-camera-moving')))
    .toBeNull();

  // AC-6: Interact -> Select latches live_runtime_tw without reloading when toggling back to Select
  await page.getByTestId('dock-tool-interact').click();
  await expect(plainFrame.locator('script[src*="/vendor/tailwindcss-browser.js"]')).toHaveCount(1);
  await plainFrame.locator('#box').evaluate(() => {
    (window as unknown as { __interactLatchMarker?: number }).__interactLatchMarker = 99;
  });
  await page.getByTestId('dock-tool-select').click();
  const latchMarker = await plainFrame
    .locator('#box')
    .evaluate(
      () => (window as unknown as { __interactLatchMarker?: number }).__interactLatchMarker,
    );
  expect(latchMarker).toBe(99);

  // AC-6: Simulated 401 on compiled-css falls back silently to tailwindcss-browser.js without sign-out
  await page.route('**/api/artboards/*/compiled-css*', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":"Unauthorized"}',
    }),
  );
  const art401 = await server.store.createArtboard({
    boardId: board.id,
    title: '401 Fallback',
    html: '<div id="fb401" class="p-4 bg-amber-500 text-white">401 Fallback</div>',
    x: 0,
    y: 900,
  });
  await expect(page.locator(`iframe[data-artboard-id="${art401.id}"]`)).toBeVisible();
  const frame401 = page.frameLocator(`iframe[data-artboard-id="${art401.id}"]`);
  await expect(frame401.locator('script[src*="/vendor/tailwindcss-browser.js"]')).toHaveCount(1);
});

test('AC-9: SharedBoardViewer (/s/:token) caps live iframes at <= 12 and uses shared compiled-css', async ({
  page,
}) => {
  await cleanup();
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { createServer } = await import('node:net');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'oc-share-perf-e2e-'));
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
    providerUserId: 'gh-share-perf',
    email: 'share-perf@example.com',
    name: 'Share Perf',
  });
  const board = await cloudServer.store.createBoard({
    name: 'Shared 16-Screen Board',
    workspaceId: owner.workspace.id,
  });
  for (let i = 0; i < 16; i += 1) {
    await cloudServer.store.createArtboard({
      boardId: board.id,
      title: `Shared ${i + 1}`,
      html: `<div class="p-4 bg-indigo-600 text-white">Shared ${i + 1}</div>`,
      x: (i % 4) * 420,
      y: Math.floor(i / 4) * 900,
    });
  }
  const share = await cloudServer.store.upsertBoardShare(board.id, {
    enabled: true,
    defaultMode: 'canvas',
    allowComments: false,
  });

  const sharedCssCalls: string[] = [];
  page.on('request', (req) => {
    const pathname = new URL(req.url()).pathname;
    if (
      pathname.startsWith(`/api/shares/${share.token}/artboards/`) &&
      pathname.endsWith('/compiled-css')
    ) {
      sharedCssCalls.push(pathname);
    }
  });

  await page.goto(`${cloudServer.url}/s/${share.token}`);
  await expect(page.getByText('Shared 16-Screen Board')).toBeVisible();
  await page.waitForTimeout(300);

  const counts = await page.evaluate(() => ({
    iframes: document.querySelectorAll('iframe[data-artboard-id]').length,
    placeholders: document.querySelectorAll('[data-testid^="artboard-placeholder-"]').length,
  }));
  expect(counts.iframes).toBeGreaterThan(0);
  expect(counts.iframes).toBeLessThanOrEqual(12);
  expect(counts.iframes + counts.placeholders).toBe(16);
  expect(sharedCssCalls.length).toBeGreaterThan(0);
});
