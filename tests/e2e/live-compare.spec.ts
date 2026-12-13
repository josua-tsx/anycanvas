import { createServer, type Server } from 'node:http';
import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import type { Artboard, Board } from '../../src/shared/types.js';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanupServer: () => Promise<void>;
let fixtureServer: Server;
let fixtureBaseUrl: string;

async function startFixtureServer() {
  const srv = createServer((req, res) => {
    const urlPath = req.url ?? '/';
    if (urlPath === '/' || urlPath === '/pricing') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <body style="margin:0;padding:24px;font-family:sans-serif;background:#0ea5e9;color:#fff;">
            <h1 data-testid="fixture-heading">Live Fixture ${urlPath}</h1>
          </body>
        </html>`);
      return;
    }
    if (urlPath === '/deny-frame') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Frame-Options': 'DENY',
      });
      res.end(`<!doctype html>
        <html>
          <body style="margin:0;padding:24px;font-family:sans-serif;background:#10b981;color:#fff;">
            <h1>Framed Denied Page</h1>
          </body>
        </html>`);
      return;
    }
    if (urlPath === '/slow') {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            `<!doctype html><html><body style="background:#f59e0b;"><h1>Slow Page</h1></body></html>`,
          );
        }
      }, 700);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind fixture server');
  }
  fixtureServer = srv;
  fixtureBaseUrl = `http://127.0.0.1:${addr.port}`;
}

test.beforeEach(async ({ page }) => {
  const handle = await startTestCanvasServer('open-canvas-live-compare-e2e-');
  server = handle.server;
  cleanupServer = handle.cleanup;
  await startFixtureServer();

  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (
      url.startsWith(`${server.url}/`) ||
      url.startsWith(`${fixtureBaseUrl}/`) ||
      url.startsWith('data:') ||
      url.startsWith('blob:')
    ) {
      return route.continue();
    }
    return route.abort('failed');
  });
});

test.afterEach(async () => {
  await new Promise<void>((resolve) => {
    fixtureServer?.close(() => resolve());
  });
  await cleanupServer();
});

test('AC-1 & AC-2: Handoff entry (empty disabled + decided default), URL validation, persistence across reload, and keyboard guards', async ({
  page,
}) => {
  // 1. Empty board -> Compare with Live App is disabled with tooltip
  const emptyBoardRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Empty Board' },
  });
  const { board: emptyBoard } = (await emptyBoardRes.json()) as { board: Board };

  await suppressQuickTour(page);
  await page.goto(`${server.url}/#board=${emptyBoard.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Empty Board');

  await expect(page.getByTestId('mode-prototype-btn')).toBeDisabled();
  await expect(page.getByTestId('handoff-live-compare-btn')).toHaveCount(0);

  // 2. Populated board -> opens Live mode on decided screen
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Live Compare Studio' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  const createArtboard = async (title: string, status: 'draft' | 'decided', x: number) => {
    const res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
      headers: { Origin: server.url },
      data: {
        title,
        x,
        y: 80,
        width: 1280,
        height: 800,
        viewport: 'desktop',
        html: `<main style="padding:32px;"><h1>${title}</h1></main>`,
        status,
      },
    });
    return ((await res.json()) as { artboard: Artboard }).artboard;
  };

  await createArtboard('Draft Welcome', 'draft', 80);
  const pricingDecided = await createArtboard('Pricing Decided', 'decided', 1440);

  await page.getByTestId('board-switcher-button').click();
  await page.getByTestId(`board-item-${board.id}`).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Live Compare Studio');

  await page.getByTestId(`outline-artboard-${pricingDecided.id}`).click();
  await page.getByTestId('selection-more-btn').click();
  await page.getByTestId('selection-live-compare-btn').click();
  await expect(page.getByTestId('single-view-modal')).toBeVisible();
  await expect(page.getByTestId('single-view-live-compare')).toBeVisible();
  await expect(page.getByTestId('single-view-top-bar')).toContainText('Pricing Decided');

  // 3. Track /api/live-snapshot requests (must remain 0 for invalid URLs & iframe mode)
  let snapshotRequests = 0;
  page.on('request', (req) => {
    if (req.url().includes('/api/live-snapshot')) {
      snapshotRequests += 1;
    }
  });

  // 4. Reject invalid / non-loopback URLs and route overrides
  const baseInput = page.getByTestId('live-compare-base-url');
  const routeInput = page.getByTestId('live-compare-route');
  const applyBtn = page.getByTestId('live-compare-apply');

  for (const badBase of ['https://example.com', 'file:///etc/passwd', 'http://localhost:0']) {
    await baseInput.fill(badBase);
    await applyBtn.click();
    await expect(page.getByTestId('live-compare-url-error')).toBeVisible();
    await expect(page.getByTestId('live-app-iframe')).toHaveCount(0);
  }

  await baseInput.fill(fixtureBaseUrl);
  await routeInput.fill('//evil.com/path');
  await applyBtn.click();
  await expect(page.getByTestId('live-compare-url-error')).toBeVisible();
  await expect(page.getByTestId('live-app-iframe')).toHaveCount(0);
  expect(snapshotRequests).toBe(0);

  // 5. Valid loopback URL + per-screen route persists across stepping and reload
  await baseInput.fill(fixtureBaseUrl);
  await routeInput.fill('/pricing');
  await applyBtn.click();
  await expect(page.getByTestId('live-compare-url-error')).toHaveCount(0);
  await expect(page.getByTestId('live-app-iframe')).toHaveAttribute(
    'src',
    `${fixtureBaseUrl}/pricing`,
  );

  // ArrowLeft inside input must NOT step artboard
  await baseInput.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('single-view-top-bar')).toContainText('Pricing Decided');

  // Step to Draft Welcome via Previous button, then back
  await page.getByLabel('Previous artboard').click();
  await expect(page.getByTestId('single-view-top-bar')).toContainText('Draft Welcome');
  await expect(page.getByTestId('live-app-iframe')).toHaveAttribute('src', `${fixtureBaseUrl}/`);

  await page.getByLabel('Next artboard').click();
  await expect(page.getByTestId('single-view-top-bar')).toContainText('Pricing Decided');
  await expect(page.getByTestId('live-app-iframe')).toHaveAttribute(
    'src',
    `${fixtureBaseUrl}/pricing`,
  );

  // Reload page and reopen Live mode -> persisted baseUrl and route remain
  await page.reload();
  await expect(page.getByTestId('active-board-title')).toHaveText('Live Compare Studio');
  await page.getByTestId(`outline-artboard-${pricingDecided.id}`).click();
  await page.getByTestId('selection-more-btn').click();
  await page.getByTestId('selection-live-compare-btn').click();
  await expect(page.getByTestId('live-compare-base-url')).toHaveValue(fixtureBaseUrl);
  await expect(page.getByTestId('live-compare-route')).toHaveValue('/pricing');
  await expect(page.getByTestId('live-app-iframe')).toHaveAttribute(
    'src',
    `${fixtureBaseUrl}/pricing`,
  );

  // Escape closes Single View modal
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('single-view-modal')).toHaveCount(0);
});

test('AC-3 & AC-4: Live iframe without sandbox, reload, ephemeral viewport lock, Side-by-Side/Overlay/Swipe, and slider keyboard guard', async ({
  page,
}) => {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Layout Board' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  const aRes = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      title: 'Home',
      x: 80,
      y: 80,
      width: 1280,
      height: 800,
      viewport: 'desktop',
      html: '<main><h1>Home</h1></main>',
      status: 'decided',
    },
  });
  const { artboard } = (await aRes.json()) as { artboard: Artboard };

  let snapshotRequests = 0;
  page.on('request', (req) => {
    if (req.url().includes('/api/live-snapshot')) {
      snapshotRequests += 1;
    }
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await page.getByTestId(`outline-artboard-${artboard.id}`).click();
  await page.getByLabel('Selection Single View').click();
  await expect(page.getByTestId('single-view-modal')).toBeVisible();

  await page.getByTestId('single-view-mode-live').click();
  await expect(page.getByTestId('single-view-live-compare')).toBeVisible();

  await page.getByTestId('live-compare-base-url').fill(fixtureBaseUrl);
  await page.getByTestId('live-compare-apply').click();

  const liveIframe = page.getByTestId('live-app-iframe');
  await expect(liveIframe).toBeVisible();
  expect(await liveIframe.getAttribute('sandbox')).toBeNull();
  await expect(page.getByTestId('live-iframe-snapshot-hint')).toBeVisible();

  // Reload iframe
  await page.getByTestId('live-reload-btn').click();
  await expect(liveIframe).toBeVisible();
  expect(snapshotRequests).toBe(0);

  // Ephemeral viewport switch to Mobile (390x800) without mutating SQLite
  await page.getByLabel('Mobile viewport for Home').click();
  await expect(page.getByTestId('live-viewport-readout')).toHaveText('390 × 800');
  const artboardAfterRes = await page.request.get(`${server.url}/api/artboards/${artboard.id}`);
  const { artboard: persisted } = (await artboardAfterRes.json()) as { artboard: Artboard };
  expect(persisted.viewportPreset).toBe('desktop');
  expect(persisted.width).toBe(1280);

  // 100% zoom toggle
  await page.getByRole('button', { name: '100%' }).click();
  const canvasBox = await page.getByTestId('live-canvas-surface').boundingBox();
  const liveBox = await page.getByTestId('live-app-surface').boundingBox();
  expect(Math.round(canvasBox!.width)).toBe(390);
  expect(Math.round(liveBox!.width)).toBe(390);

  // Overlay layout + opacity slider
  await page.getByTestId('live-layout-overlay').click();
  await expect(page.getByTestId('live-stage-overlay')).toBeVisible();
  const opacitySlider = page.getByTestId('live-opacity-slider');
  await opacitySlider.fill('25');
  await expect(page.getByTestId('live-overlay-layer')).toHaveCSS('opacity', '0.25');

  // Swipe layout + slider handle keyboard control
  await page.getByTestId('live-layout-swipe').click();
  await expect(page.getByTestId('live-stage-swipe')).toBeVisible();
  const swipeHandle = page.getByTestId('live-swipe-handle');
  await swipeHandle.focus();
  await page.keyboard.press('ArrowRight');
  await expect(swipeHandle).toHaveAttribute('aria-valuenow', '55');
});

test('AC-5 & AC-6: Snapshot capture on X-Frame-Options: DENY, unreachable port error + Retry, and rapid screen switch cancellation', async ({
  page,
}) => {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Snapshot Board' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  const createArtboard = async (title: string, x: number) => {
    const res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
      headers: { Origin: server.url },
      data: {
        title,
        x,
        y: 80,
        width: 800,
        height: 600,
        viewport: 'tablet',
        html: `<main><h1>${title}</h1></main>`,
        status: 'decided',
      },
    });
    return ((await res.json()) as { artboard: Artboard }).artboard;
  };

  const screenOne = await createArtboard('Screen One', 80);
  await createArtboard('Screen Two', 960);

  await suppressQuickTour(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await page.getByTestId(`outline-artboard-${screenOne.id}`).click();
  await page.getByTestId('selection-more-btn').click();
  await page.getByTestId('selection-live-compare-btn').click();
  await expect(page.getByTestId('single-view-live-compare')).toBeVisible();

  // 1. Load /deny-frame and switch to Snapshot -> renders PNG image
  await page.getByTestId('live-compare-base-url').fill(fixtureBaseUrl);
  await page.getByTestId('live-compare-route').fill('/deny-frame');
  await page.getByTestId('live-compare-apply').click();
  await page.getByTestId('live-source-snapshot').click();

  const snapshotImg = page.getByTestId('live-snapshot-img');
  await expect(snapshotImg).toBeVisible({ timeout: 15_000 });
  const naturalWidth = await snapshotImg.evaluate((img: HTMLImageElement) => img.naturalWidth);
  expect(naturalWidth).toBeGreaterThan(0);

  // 2. Unreachable loopback port -> inline error with Retry without clearing Canvas artboard
  const deadSrv = createServer();
  await new Promise<void>((resolve) => deadSrv.listen(0, '127.0.0.1', () => resolve()));
  const deadAddr = deadSrv.address();
  const deadPort = typeof deadAddr === 'object' && deadAddr ? deadAddr.port : 59998;
  await new Promise<void>((resolve) => deadSrv.close(() => resolve()));

  await page.getByTestId('live-compare-base-url').fill(`http://127.0.0.1:${deadPort}`);
  await page.getByTestId('live-compare-route').fill('/');
  await page.getByTestId('live-compare-apply').click();
  await expect(page.getByTestId('live-snapshot-error')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('live-snapshot-retry-btn')).toBeVisible();
  await expect(page.getByTestId('live-canvas-iframe')).toBeVisible();

  // 3. Rapid screen switch while /slow snapshot is in flight cancels stale capture
  await page.getByTestId('live-compare-base-url').fill(fixtureBaseUrl);
  await page.getByTestId('live-compare-route').fill('/slow');
  await page.getByTestId('live-compare-apply').click();
  await expect(page.getByTestId('live-snapshot-loading')).toBeVisible();

  // Immediately step to Screen Two (route '/')
  await page.getByLabel('Next artboard').click();
  await expect(page.getByTestId('single-view-top-bar')).toContainText('Screen Two');
  await expect(page.getByTestId('live-snapshot-img')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('live-snapshot-img')).toHaveAttribute(
    'alt',
    `Live snapshot of ${fixtureBaseUrl}/`,
  );
});
