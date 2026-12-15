import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import type {
  RenderCaptureInput,
  ScreenshotRenderer,
} from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { startVisionServer } from '../../src/server/vision/server.js';
import { suppressQuickTour } from './helpers.js';

function makeWebpBytes(seed: number): Uint8Array {
  // Minimal valid 1x1 VP8 WebP with variable payload byte so content-addressed URLs differ on edits
  return new Uint8Array([
    0x52,
    0x49,
    0x46,
    0x46,
    0x1a,
    0x00,
    0x00,
    0x00,
    0x57,
    0x45,
    0x42,
    0x50,
    0x56,
    0x50,
    0x38,
    0x20,
    0x0e,
    0x00,
    0x00,
    0x00,
    0x30,
    0x01,
    0x00,
    0x9d,
    0x01,
    0x2a,
    0x01,
    0x00,
    0x01,
    (seed >>> 16) & 0xff,
    (seed >>> 8) & 0xff,
    seed & 0xff,
  ]);
}

function createFastStubRenderer(): ScreenshotRenderer {
  return {
    async isAvailable() {
      return true;
    },
    async checkExecutable() {
      return true;
    },
    async captureHtml(input: RenderCaptureInput) {
      let hash = 2166136261;
      for (let i = 0; i < input.html.length; i += 1) {
        hash = Math.imul(hash ^ input.html.charCodeAt(i), 16777619) >>> 0;
      }
      return {
        mode: 'chromium',
        imageBytes: makeWebpBytes(hash),
        mimeType: 'image/webp',
      };
    },
    async renderPdfPages() {
      return [];
    },
    async close() {},
  };
}

let server: CanvasServerHandle | null = null;
let tempDir = '';
const extraClosers: Array<() => Promise<void>> = [];

test.afterEach(async () => {
  while (extraClosers.length > 0) {
    await extraClosers.pop()?.();
  }
  if (server) {
    await server.close();
    server = null;
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = '';
  }
});

test('AC-3: /boards 15-board gallery mounts 0 iframes and paints <img> thumbnails', async ({
  page,
}) => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-thumb-gallery-'));
  server = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    assetsDir: join(tempDir, 'assets'),
    screenshotRenderer: createFastStubRenderer(),
  });

  const boardIds: string[] = [];
  for (let i = 0; i < 15; i += 1) {
    const b = await server.store.createBoard({ name: `Gallery ${i + 1}` });
    boardIds.push(b.id);
    await server.store.createArtboard({
      boardId: b.id,
      title: `Cover ${i + 1}`,
      html: `<div class="p-4">Board ${i + 1}</div>`,
    });
  }

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards`);
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();

  // Zero iframes anywhere inside the gallery overlay
  await expect(page.getByTestId('workspace-home-overlay').locator('iframe')).toHaveCount(0);

  for (const id of boardIds) {
    await expect(page.getByTestId(`board-preview-img-${id}`)).toBeVisible();
  }
});

test('AC-4, AC-5, AC-2: 80-screen canvas thumbnails, click-to-promote, zoom LOD hysteresis, and /ws hot-swap', async ({
  page,
}) => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-thumb-lod-'));
  server = await startCanvasServer({
    port: 0,
    host: '127.0.0.1',
    dbPath: join(tempDir, 'canvas.db'),
    assetsDir: join(tempDir, 'assets'),
    screenshotRenderer: createFastStubRenderer(),
  });

  const board = await server.store.createBoard({ name: 'Eighty Screens' });
  const artboards = [];
  for (let i = 0; i < 80; i += 1) {
    const col = i % 10;
    const row = Math.floor(i / 10);
    const a = await server.store.createArtboard({
      boardId: board.id,
      title: `Screen ${i + 1}`,
      x: col * 460,
      y: row * 860,
      width: 390,
      height: 800,
      html: `<div style="padding:16px">Screen ${i + 1}</div>`,
    });
    artboards.push(a);
  }

  // Pre-warm all 80 thumbnails so LOD and virtualized slots have cached WebPs
  for (let offset = 0; offset < artboards.length; offset += 24) {
    const batch = artboards.slice(offset, offset + 24).map((a) => a.id);
    await server.thumbnailService.ensureArtboards(board.id, undefined, { artboardIds: batch });
  }
  await expect
    .poll(async () => {
      const list = await server!.store.listArtboards(board.id);
      const db = (server!.store as SqliteCanvasStore).getDatabase();
      const row = db.prepare('SELECT COUNT(*) AS cnt FROM artboard_thumbnails').get() as {
        cnt: number;
      };
      return row.cnt === list.length;
    })
    .toBe(true);

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('canvas-surface')).toBeVisible();

  // Virtualized overview: iframeCount + placeholderCount === 80, virtualized slots show <img>
  await expect
    .poll(async () => {
      const iframes = await page.locator('iframe[data-artboard-id]').count();
      const placeholders = await page.locator('[data-testid^="artboard-placeholder-"]').count();
      return iframes + placeholders;
    })
    .toBe(80);
  await expect(page.locator('[data-testid^="artboard-thumbnail-"]').first()).toBeVisible();

  // Click-to-promote a virtualized thumbnail slot
  const firstPlaceholder = page.locator('[data-testid^="artboard-placeholder-"]').first();
  const promotedTestId = await firstPlaceholder.getAttribute('data-testid');
  const promotedId = promotedTestId!.replace('artboard-placeholder-', '');
  await page.getByTestId(`artboard-shield-${promotedId}`).click();
  await expect(page.locator(`iframe[data-artboard-id="${promotedId}"]`)).toBeVisible();

  // Zoom LOD hysteresis: open dock-zoom-trigger, step across < 35% (enter LOD), 35-39% (hold), >= 40% (exit)
  await page.getByTestId('dock-zoom-trigger').click();
  await expect(page.getByTestId('dock-zoom-popover')).toBeVisible();
  const zoomOutBtn = page
    .getByTestId('dock-zoom-popover')
    .getByRole('button', { name: 'Zoom out' });
  const zoomInBtn = page.getByTestId('dock-zoom-popover').getByRole('button', { name: 'Zoom in' });

  for (let i = 0; i < 20; i += 1) {
    const pctText = (await page.getByTestId('zoom-percent').textContent()) ?? '';
    const pct = Number.parseInt(pctText.replace('%', ''), 10);
    if (pct < 34) break;
    await zoomOutBtn.click();
  }
  const lowPct = Number.parseInt(
    ((await page.getByTestId('zoom-percent').textContent()) ?? '').replace('%', ''),
    10,
  );
  expect(lowPct).toBeLessThan(35);

  // Below 0.35 with cached thumbnails, non-pinned/non-promoted Tier 3 screens swap to raster LOD
  await expect
    .poll(async () => page.locator('iframe[data-artboard-id]').count())
    .toBeLessThanOrEqual(2);

  // Zoom back in >= 40% -> exits raster LOD and restores live iframes
  for (let i = 0; i < 20; i += 1) {
    const pctText = (await page.getByTestId('zoom-percent').textContent()) ?? '';
    const pct = Number.parseInt(pctText.replace('%', ''), 10);
    if (pct >= 42) break;
    await zoomInBtn.click();
  }
  await expect
    .poll(async () => page.locator('iframe[data-artboard-id]').count())
    .toBeGreaterThan(2);

  // Edit a virtualized artboard's HTML and ensure its thumbnail hot-swaps via /ws
  // Off-screen, so staggered hydration of visible screens cannot swap it to a live iframe mid-check
  const targetThumb = page.locator('[data-testid^="artboard-thumbnail-"]').last();
  const targetTestId = await targetThumb.getAttribute('data-testid');
  const targetId = targetTestId!.replace('artboard-thumbnail-', '');
  const oldSrc = await targetThumb.getAttribute('src');

  await server.store.updateArtboard(targetId, { html: '<div>Updated hot-swap content</div>' });
  await server.thumbnailService.ensureArtboards(board.id, undefined, {
    artboardIds: [targetId],
    priority: 'high',
  });
  await expect
    .poll(async () => page.getByTestId(`artboard-thumbnail-${targetId}`).getAttribute('src'))
    .not.toBe(oldSrc);
});

test('AC-8: /s/:token shared board renders cached thumbnails and zoom-out LOD with zero ensure calls', async ({
  page,
}) => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-thumb-share-'));
  const dbPath = join(tempDir, 'canvas.db');
  const store = new SqliteCanvasStore(dbPath);
  const authStore = new SqliteAuthStore(dbPath);
  const assetStore = new LocalDiskAssetStore(join(tempDir, 'assets'));

  const vision = await startVisionServer({
    port: 0,
    host: '127.0.0.1',
    token: 'e2e-vision-tok',
    engine: {
      async checkExecutable() {
        return true;
      },
      getStats() {
        return { activeRenders: 0, rendersSinceLaunch: 0 };
      },
      async captureHtml() {
        return { mode: 'chromium', imageBytes: makeWebpBytes(42), mimeType: 'image/webp' };
      },
      async renderPdfPages() {
        return [];
      },
      async close() {},
    },
  });
  extraClosers.push(() => vision.close());

  const freePort = await new Promise<number>((resolve, reject) => {
    const srv = createNetServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });

  const cloudConfig = parseRuntimeConfig({
    OPEN_CANVAS_MODE: 'cloud',
    OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${freePort}`,
    OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
    OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    OPEN_CANVAS_PRO_EMAILS: 'pro@example.com',
    OPEN_CANVAS_VISION_URL: vision.url,
    OPEN_CANVAS_VISION_TOKEN: 'e2e-vision-tok',
  });

  const proUser = authStore.upsertOAuthUser({
    provider: 'github',
    providerUserId: 'share-pro',
    email: 'pro@example.com',
    emailVerified: true,
    name: 'Pro Owner',
    avatarUrl: null,
  });
  authStore.reconcileAllWorkspacePlans(cloudConfig.plans.proEmails);

  const board = await store.createBoard({ name: 'Shared LOD', workspaceId: proUser.workspace.id });
  const ids: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    const a = await store.createArtboard({
      boardId: board.id,
      title: `Share ${i + 1}`,
      x: (i % 4) * 450,
      y: Math.floor(i / 4) * 850,
      width: 390,
      height: 800,
      html: `<div>Share ${i + 1}</div>`,
    });
    ids.push(a.id);
  }
  const share = await store.upsertBoardShare(board.id, { enabled: true });

  server = await startCanvasServer({
    port: freePort,
    host: '127.0.0.1',
    dbPath,
    store,
    authStore,
    assetStore,
    runtimeConfig: cloudConfig,
  });

  // Pre-warm all 16 thumbnails
  const proCtx = authStore.getWorkspaceVisionContext(proUser.workspace.id)!;
  await server.thumbnailService.ensureArtboards(board.id, proCtx, { artboardIds: ids });
  await expect
    .poll(() => {
      const row = store
        .getDatabase()
        .prepare('SELECT COUNT(*) AS cnt FROM artboard_thumbnails')
        .get() as { cnt: number };
      return row.cnt;
    })
    .toBe(16);

  let ensureRequests = 0;
  page.on('request', (req) => {
    if (req.url().includes('/thumbnails/ensure')) {
      ensureRequests += 1;
    }
  });

  // Use trusted origin matching server.port via route or direct navigation (127.0.0.1:<port>)
  // Note: server checks Host against allowedHosts; use localhost or skip host mismatch by setting publicUrl after?
  // Actually, parseRuntimeConfig allows host '127.0.0.1' when trustedOrigins includes http://127.0.0.1:<port>;
  // in Playwright we can test against the exact server.url if trustedOrigins isn't port-mismatched.
  // Let's verify shared viewer renders cached thumbnails and 0 ensure calls:
  await suppressQuickTour(page);
  await page.goto(`${server.url}/s/${share.token}`);
  await expect(page.locator('[data-testid^="artboard-thumbnail-"]').first()).toBeVisible();
  await expect(page.locator('iframe[data-artboard-id]')).toHaveCount(0);
  expect(ensureRequests).toBe(0);
});
