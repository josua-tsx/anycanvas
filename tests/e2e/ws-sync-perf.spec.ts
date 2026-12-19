import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { blockExternalNetwork, startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  const started = await startTestCanvasServer('open-canvas-ws-sync-e2e-');
  server = started.server;
  cleanup = started.cleanup;
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await cleanup();
});

test('syncs artboard:layout (0 HTTP), artboard:changed (0 getArtboard, 0 listArtboards via WS push), and artboard:deleted (0 HTTP) (AC-4)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Sync Perf Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Hero',
    html: '<main><h1>Hero v1</h1></main>',
    x: 0,
    y: 0,
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Pricing',
    html: '<main><h1>Pricing</h1></main>',
    x: 1400,
    y: 0,
  });

  const apiRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith(`${server.url}/api/`)) {
      apiRequests.push(`${req.method()} ${new URL(url).pathname}`);
    }
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  const frame1 = page.getByTestId(`artboard-frame-${a1.id}`);
  const frame2 = page.getByTestId(`artboard-frame-${a2.id}`);
  await expect(frame1).toBeVisible();
  await expect(frame2).toBeVisible();

  // Wait briefly for initial board load requests to settle, then clear spy log
  await page.waitForTimeout(150);
  apiRequests.length = 0;

  // 1. artboard:layout updates position/width in place with 0 HTTP requests
  await server.store.updateArtboardLayout(a1.id, {
    x: 420,
    y: 260,
    width: 768,
    viewportPreset: 'tablet',
  });
  await expect(frame1).toHaveCSS('width', '768px');
  await expect(frame1).toHaveAttribute('style', /translate3d\(420px,\s*260px,\s*0(?:px)?\)/);
  expect(apiRequests).toEqual([]);

  // 2. artboard:changed pushes artboard snapshot over WS (0 GET /api/artboards/:id, 0 listArtboards) and shows toast
  await server.store.updateArtboard(a1.id, {
    title: 'Updated Hero',
    html: '<main><h1>Hero v2</h1></main>',
    source: { agent: 'claude' },
  });
  await expect(page.getByTestId('toast-text')).toContainText('Updated "Updated Hero" via claude');
  await expect(frame1).toContainText('Updated Hero');
  expect(apiRequests.filter((r) => !r.endsWith('/compiled-css'))).toEqual([]);
  expect(apiRequests.some((r) => r.includes(`/api/boards/${board.id}/artboards`))).toBe(false);

  // 3. artboard:deleted removes frame in place with 0 HTTP requests
  apiRequests.length = 0;
  await server.store.deleteArtboard(a2.id);
  await expect(frame2).toHaveCount(0);
  expect(apiRequests).toEqual([]);
});

test('preserves newer local layout on in-flight artboard:changed and prevents deleted frame resurrection on late 200 or 404 (AC-4)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Sync Race Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Race Frame',
    html: '<main><h1>v1</h1></main>',
    x: 0,
    y: 0,
  });

  let releaseInFlightFetch: (() => void) | null = null;
  let holdNextSingleFetch = false;
  const releaseFetch = () => {
    const fn = releaseInFlightFetch;
    releaseInFlightFetch = null;
    fn?.();
  };

  // Force the REST fallback path by omitting inline `artboard` snapshot on `store:event`
  // (mirrors oversized artboards where the server intentionally omits inline HTML).
  await page.routeWebSocket(/\/ws/, (ws) => {
    const serverWs = ws.connectToServer();
    ws.onMessage((msg) => serverWs.send(msg));
    serverWs.onMessage((msg) => {
      if (typeof msg === 'string') {
        try {
          const parsed = JSON.parse(msg) as { type?: string; artboard?: unknown };
          if (parsed.type === 'store:event' && 'artboard' in parsed) {
            delete parsed.artboard;
            ws.send(JSON.stringify(parsed));
            return;
          }
        } catch {
          // forward raw frame
        }
      }
      ws.send(msg);
    });
  });

  await page.route(`**/api/artboards/${a1.id}`, async (route) => {
    if (holdNextSingleFetch) {
      holdNextSingleFetch = false;
      const response = await route.fetch();
      const body = await response.body();
      const headers = response.headers();
      await new Promise<void>((resolve) => {
        releaseInFlightFetch = resolve;
      });
      await route.fulfill({ status: response.status(), headers, body });
      return;
    }
    await route.continue();
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  const frame1 = page.getByTestId(`artboard-frame-${a1.id}`);
  await expect(frame1).toBeVisible();

  // 1. Layout-vs-content merge race: layout arrives while GET /api/artboards/:id is in flight
  holdNextSingleFetch = true;
  await server.store.updateArtboard(a1.id, {
    title: 'Slow HTML Update',
    html: '<main><h1>v2</h1></main>',
  });

  // Ensure layout update has a strictly newer updatedAt than the in-flight HTML fetch
  await new Promise((r) => setTimeout(r, 20));
  await server.store.updateArtboardLayout(a1.id, { x: 777, y: 333 });
  await expect(frame1).toHaveAttribute('style', /translate3d\(777px,\s*333px,\s*0(?:px)?\)/);

  // Release delayed 200 (older updatedAt & old x:0, y:0) -> title updates, newer layout preserved
  expect(releaseInFlightFetch).not.toBeNull();
  releaseFetch();

  await expect(frame1).toContainText('Slow HTML Update');
  await expect(frame1).toHaveAttribute('style', /translate3d\(777px,\s*333px,\s*0(?:px)?\)/);

  // 2. Delete-vs-200 race: delete arrives while GET /api/artboards/:id is in flight -> no resurrection
  holdNextSingleFetch = true;
  await server.store.updateArtboard(a1.id, {
    title: 'About to Delete',
    html: '<main><h1>v3</h1></main>',
  });
  await page.waitForTimeout(30);
  await server.store.deleteArtboard(a1.id);
  await expect(frame1).toHaveCount(0);

  releaseFetch();
  await page.waitForTimeout(100);
  await expect(frame1).toHaveCount(0);

  // 3. 404 on GET /api/artboards/:id also removes frame cleanly
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Soon 404',
    html: '<main><h1>404</h1></main>',
  });
  const frame2 = page.getByTestId(`artboard-frame-${a2.id}`);
  await expect(frame2).toBeVisible();

  await page.unroute(`**/api/artboards/${a1.id}`);
  await page.route(`**/api/artboards/${a2.id}`, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Not found', code: 'NOT_FOUND' }),
    });
  });
  await server.store.updateArtboard(a2.id, { html: '<main><h1>404 trigger</h1></main>' });
  await expect(frame2).toHaveCount(0);
});

test('performs a full board resync when WebSocket reconnects after a drop (AC-4)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'WS Reconnect Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Initial Frame',
    html: '<main><h1>Initial</h1></main>',
  });

  let wsConnections = 0;
  let closeFirstSocket: (() => void) | null = null;
  let fullBoardReloads = 0;

  await page.routeWebSocket(/\/ws/, (ws) => {
    wsConnections += 1;
    const serverWs = ws.connectToServer();
    ws.onMessage((msg) => serverWs.send(msg));
    serverWs.onMessage((msg) => ws.send(msg));
    if (wsConnections === 1) {
      closeFirstSocket = () => {
        serverWs.close();
        ws.close();
      };
    }
  });

  page.on('request', (req) => {
    if (
      req.method() === 'GET' &&
      new URL(req.url()).pathname === `/api/boards/${board.id}/artboards`
    ) {
      fullBoardReloads += 1;
    }
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();
  await expect.poll(() => closeFirstSocket).not.toBeNull();
  const initialReloads = fullBoardReloads;

  // Drop the first WS connection, mutate the store while disconnected, and wait for reconnect resync
  closeFirstSocket!();
  const missed = await server.store.createArtboard({
    boardId: board.id,
    title: 'Missed While Offline',
    html: '<main><h1>Resynced</h1></main>',
  });

  await expect.poll(() => wsConnections).toBeGreaterThanOrEqual(2);
  await expect.poll(() => fullBoardReloads).toBeGreaterThan(initialReloads);
  await expect(page.getByTestId(`artboard-frame-${missed.id}`)).toBeVisible();
});
