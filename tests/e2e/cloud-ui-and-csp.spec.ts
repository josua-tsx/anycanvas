import { mkdtempSync, rmSync } from 'node:fs';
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
    },
  });
  await blockExternalNetwork(page, server.url);
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('adapts DesignSystemSourcesTab and SingleViewLiveCompare for cloud mode (AC-3)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Cloud UI Board' });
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
  const board = await server.store.createBoard({ name: 'Cloud CSP Board' });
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
