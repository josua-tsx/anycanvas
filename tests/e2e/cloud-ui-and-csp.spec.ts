import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { blockExternalNetwork, suppressQuickTour } from './helpers.js';

function reserveEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to reserve ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

let tempDir = '';
let server: CanvasServerHandle;
let cloudWorkspaceId = '';

test.beforeEach(async ({ page }) => {
  await suppressQuickTour(page);
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-cloud-ui-e2e-'));
  const port = await reserveEphemeralPort();
  server = await startCanvasServer({
    port,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    env: {
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
      OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
      OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    },
  });
  const user = server.authStore.upsertOAuthUser({
    provider: 'github',
    providerUserId: 'cloud-e2e-user',
    email: 'e2e@example.com',
    emailVerified: true,
    name: 'Cloud E2E',
    avatarUrl: null,
  });
  cloudWorkspaceId = user.workspace.id;
  const session = server.authStore.createSession({
    userId: user.user.id,
    workspaceId: user.workspace.id,
  });
  await page.context().addCookies([
    {
      name: 'oc_session',
      value: session.token,
      url: server.url,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('adapts DesignSystemSourcesTab and SingleViewLiveCompare for cloud mode (AC-3)', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Cloud UI Board',
    workspaceId: cloudWorkspaceId,
  });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing',
    html: '<main class="p-6"><h1>Cloud Landing</h1></main>',
  });

  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${artboard.id}`)).toBeVisible();

  // 1. DesignSystemSourcesTab hides local-disk inputs while keeping Blueprints & Tokens/Assets tabs
  await page.getByTestId('sidebar-design-system-btn').click();
  await expect(page.getByTestId('ds-panel-sources')).toBeVisible();
  await expect(page.getByTestId('codebase-scan-section')).toHaveCount(0);
  await expect(page.getByLabel('Linked local DESIGN.md path')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh from Disk' })).toHaveCount(0);
  await expect(page.getByTestId('output-blueprints-section')).toBeVisible();

  await page.getByTestId('ds-tab-tokens').click();
  await expect(page.getByTestId('ds-panel-tokens')).toBeVisible();

  // 2. SingleViewLiveCompare hides Snapshot switches and enforces public https:// preview URLs
  await page.getByTestId(`artboard-frame-${artboard.id}`).dblclick();
  await page.getByTestId('single-view-mode-live').click();

  await expect(page.getByTestId('live-source-iframe')).toBeVisible();
  await expect(page.getByTestId('live-source-snapshot')).toHaveCount(0);
  await expect(page.getByTestId('live-iframe-snapshot-hint')).toHaveCount(0);

  const baseUrlInput = page.getByTestId('live-compare-base-url');
  await expect(baseUrlInput).toHaveAttribute('placeholder', 'https://staging.example.com');

  await baseUrlInput.fill('http://localhost:3000');
  await page.getByTestId('live-compare-apply').click();
  await expect(page.getByTestId('live-compare-url-error')).toContainText('https://');

  await baseUrlInput.fill('https://192.168.1.10');
  await page.getByTestId('live-compare-apply').click();
  await expect(page.getByTestId('live-compare-url-error')).toBeVisible();

  await baseUrlInput.fill('https://example.com');
  await page.getByTestId('live-compare-apply').click();
  await expect(page.getByTestId('live-compare-url-error')).toHaveCount(0);
  await expect(page.getByTestId('live-app-iframe')).toHaveAttribute('src', 'https://example.com/');
  await expect(page.getByTestId('live-iframe-snapshot-hint')).toHaveCount(0);
});

test('enforces strict cloud CSP on artboard iframes while allowing Tailwind and Lucide (AC-6)', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Cloud CSP Board',
    workspaceId: cloudWorkspaceId,
  });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'CSP Screen',
    html: `
      <div id="box" class="bg-indigo-600 text-white p-4">
        <i id="icon" data-lucide="sparkles"></i>
      </div>
      <script>
        fetch('https://example.com/blocked')
          .then(function () { document.body.dataset.fetchBlocked = 'false'; })
          .catch(function () { document.body.dataset.fetchBlocked = 'true'; });
      </script>
    `,
  });

  await page.goto(`${server.url}/#board=${board.id}`);
  const iframeEl = page.locator(`iframe[data-artboard-id="${artboard.id}"]`);
  await expect(iframeEl).toBeVisible();

  const srcdoc = await iframeEl.getAttribute('srcdoc');
  expect(srcdoc).toContain('http-equiv="Content-Security-Policy"');
  expect(srcdoc).toContain("connect-src 'none'");

  const frame = page.frameLocator(`iframe[data-artboard-id="${artboard.id}"]`);
  await expect(frame.locator('#box')).toHaveCSS('padding-top', '16px');
  await expect(frame.locator('svg.lucide')).toBeVisible();
  await expect(frame.locator('body')).toHaveAttribute('data-fetch-blocked', 'true');
});

test('defers mounting artboard srcdoc iframes until /api/runtime resolves in cloud mode (AC-6)', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Runtime Race Board',
    workspaceId: cloudWorkspaceId,
  });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Race Screen',
    html: `
      <div id="box" class="p-4">Race check</div>
      <script>
        fetch('https://example.com/blocked')
          .then(function () { document.body.dataset.fetchBlocked = 'false'; })
          .catch(function () { document.body.dataset.fetchBlocked = 'true'; });
      </script>
    `,
  });

  let releaseRuntime: (() => void) | null = null;
  await page.route('**/api/runtime', async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    const headers = response.headers();
    await new Promise<void>((resolve) => {
      releaseRuntime = resolve;
    });
    await route.fulfill({ status: response.status(), headers, body });
  });

  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId('auth-loading')).toBeVisible();

  // While /api/runtime is still pending, no un-CSP'd srcdoc iframe may mount.
  const iframeEl = page.locator(`iframe[data-artboard-id="${artboard.id}"]`);
  await expect(iframeEl).toHaveCount(0);

  expect(releaseRuntime).not.toBeNull();
  releaseRuntime!();

  await expect(iframeEl).toBeVisible();
  const srcdoc = await iframeEl.getAttribute('srcdoc');
  expect(srcdoc).toContain('http-equiv="Content-Security-Policy"');
  const frame = page.frameLocator(`iframe[data-artboard-id="${artboard.id}"]`);
  await expect(frame.locator('body')).toHaveAttribute('data-fetch-blocked', 'true');
});

test('pasting a screenshot in cloud/assetBaseUrl mode omits data-asset-path and resolves via assetBaseUrl (AC-5)', async ({
  page,
}) => {
  const valid1x1Png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  let assetHits = 0;
  const assetServer = http.createServer((req, res) => {
    if ((req.url ?? '').startsWith('/oc-assets/')) {
      assetHits += 1;
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Content-Length': String(valid1x1Png.byteLength),
      });
      res.end(valid1x1Png);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => assetServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = assetServer.address();
  const assetPort = typeof addr === 'object' && addr ? addr.port : 0;
  const assetBaseUrl = `http://127.0.0.1:${assetPort}`;

  try {
    await page.route(`${assetBaseUrl}/**`, (route) => route.continue());
    await page.route('**/api/assets', async (route) => {
      if (route.request().method() !== 'POST') {
        return route.continue();
      }
      const assetUrl = `${assetBaseUrl}/oc-assets/paste.png`;
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          asset: {
            assetKey: 'paste.png',
            filename: 'paste.png',
            mimeType: 'image/png',
            bytes: valid1x1Png.byteLength,
            url: assetUrl,
            filePath: assetUrl,
          },
        }),
      });
    });
    await page.route('**/api/runtime', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          mode: 'cloud',
          assetBaseUrl,
          capabilities: {
            localFs: false,
            chromiumVision: false,
            liveLocalhostSnapshot: false,
            cloudCsp: true,
          },
          auth: {
            required: false,
            providers: [],
          },
        }),
      });
    });

    const board = await server.store.createBoard({
      name: 'Cloud Screenshot Board',
      workspaceId: cloudWorkspaceId,
    });
    const boardLoadPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/boards/${board.id}/artboards`) &&
        res.request().method() === 'GET' &&
        res.status() === 200,
    );
    await page.goto(`${server.url}/#board=${board.id}`);
    await expect(page.getByTestId('canvas-viewport')).toBeVisible();
    await boardLoadPromise;

    await page.evaluate((pngBase64) => {
      const bin = atob(pngBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const file = new File([bytes], 'paste.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const event = new ClipboardEvent('paste', { clipboardData: dt });
      window.dispatchEvent(event);
    }, valid1x1Png.toString('base64'));

    await expect.poll(async () => (await server.store.listArtboards(board.id)).length).toBe(1);
    const [created] = await server.store.listArtboards(board.id);
    expect(created).toBeDefined();
    expect(created!.html).toContain('src="/oc-assets/');
    expect(created!.html).not.toContain('data-asset-path');

    const iframeEl = page.locator(`iframe[data-artboard-id="${created!.id}"]`);
    await expect(iframeEl).toBeVisible();
    const srcdoc = await iframeEl.getAttribute('srcdoc');
    expect(srcdoc).toContain(`${assetBaseUrl}/oc-assets/`);

    const frame = page.frameLocator(`iframe[data-artboard-id="${created!.id}"]`);
    await expect
      .poll(async () =>
        frame
          .locator('img')
          .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 1),
      )
      .toBe(true);
    expect(assetHits).toBeGreaterThanOrEqual(1);
  } finally {
    await new Promise<void>((resolve) => assetServer.close(() => resolve()));
  }
});
