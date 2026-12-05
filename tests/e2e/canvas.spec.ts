import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startCanvasServer, type CanvasServerHandle } from '../../src/server/server.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page }) => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-e2e-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });

  // Block all external network requests to guarantee 100% offline execution (NFR-Offline).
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

test('Board CRUD, DESIGN.md editing, and linked local file refresh with error preservation (FR-1, FR-2, FR-3)', async ({
  page,
}) => {
  await page.goto(server.url);

  // Create Board A and Board B
  await page.getByLabel('New board name').fill('Marketing Alpha');
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Marketing Alpha');

  await page.getByLabel('New board name').fill('Product Beta');
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Product Beta');

  // Switch back to Marketing Alpha and rename it
  await page.getByRole('button', { name: 'Marketing Alpha', exact: true }).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Marketing Alpha');

  await page.getByRole('button', { name: 'Rename Marketing Alpha' }).click({ force: true });
  await page.getByLabel('Rename board input').fill('Marketing Renamed');
  await page.getByRole('button', { name: 'Confirm rename board' }).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Marketing Renamed');

  // Open Design System panel, edit DESIGN.md + tokensCss, and save
  await page.getByRole('button', { name: 'Design System' }).click();
  await page.getByLabel('DESIGN.md', { exact: true }).fill('# Marketing Guidelines\nUse indigo.');
  await page.getByLabel('Shared CSS Tokens (:root)').fill(':root { --brand: #4f46e5; }');
  await page.getByRole('button', { name: 'Save Design System' }).click();
  await expect(page.getByText('Saved design system.')).toBeVisible();

  // Link a real local DESIGN.md file and refresh from disk
  const designFile = join(tempDir, 'DESIGN.md');
  writeFileSync(designFile, '# Synced From Disk\nPrimary Sky', 'utf8');
  await page.getByLabel('Linked local DESIGN.md path').fill(designFile);
  await page.getByRole('button', { name: 'Refresh from Disk' }).click();
  await expect(page.getByLabel('DESIGN.md', { exact: true })).toHaveValue(
    '# Synced From Disk\nPrimary Sky',
  );

  // Missing path shows error banner and preserves existing content
  await page.getByLabel('Linked local DESIGN.md path').fill(join(tempDir, 'missing.md'));
  await page.getByRole('button', { name: 'Refresh from Disk' }).click();
  await expect(page.getByTestId('design-md-error')).toBeVisible();
  await expect(page.getByLabel('DESIGN.md', { exact: true })).toHaveValue(
    '# Synced From Disk\nPrimary Sky',
  );

  // Delete Marketing Renamed and verify Product Beta remains
  await page.getByRole('button', { name: 'Delete Marketing Renamed' }).click({ force: true });
  await expect(page.getByTestId('active-board-title')).toHaveText('Product Beta');
});

test('Live WS sync, offline Tailwind/Lucide sandboxed rendering, badges, auto-stagger, viewport switching, and pan/zoom (FR-4, FR-5, FR-6, NFR-Sec-Iframe, NFR-Offline)', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  const board = await server.store.createBoard({
    name: 'Live Sync Board',
    tokensCss: ':root { --brand-bg: rgb(79, 70, 229); }',
  });

  await page.goto(server.url);
  await expect(page.getByTestId('active-board-title')).toHaveText('Live Sync Board');

  // Simulate MCP write while browser tab is open (FR-5) + external CDN strip (FR-6)
  const art1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Hero Card',
    source: { agent: 'antigravity', model: 'gemini' },
    html: `<!DOCTYPE html>
<html>
<head>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js"></script>
</head>
<body class="p-6">
  <div id="box" style="background-color: var(--brand-bg)" class="text-white p-6 rounded-xl flex items-center gap-2">
    <i data-lucide="sparkles" class="w-5 h-5"></i>
    <span>Offline Ready</span>
  </div>
</body>
</html>`,
  });

  // Automatically appears without page reload
  const frame1 = page.getByTestId(`artboard-frame-${art1.id}`);
  await expect(frame1).toBeVisible();
  await expect(page.getByTestId(`artboard-badge-${art1.id}`)).toHaveText('antigravity / gemini');

  const iframe1 = page.locator(`iframe[data-artboard-id="${art1.id}"]`);
  await expect(iframe1).toHaveAttribute('sandbox', 'allow-scripts');

  // Verify Tailwind CSS + Board.tokensCss + Lucide SVG rendered offline inside opaque sandboxed iframe
  const frameLocator = page.frameLocator(`iframe[data-artboard-id="${art1.id}"]`);
  await expect(frameLocator.locator('#box')).toBeVisible();
  await expect
    .poll(async () => {
      return await frameLocator.locator('#box').evaluate((el) => {
        const s = window.getComputedStyle(el);
        return {
          bg: s.backgroundColor,
          paddingTop: s.paddingTop,
          svgCount: el.querySelectorAll('svg').length,
        };
      });
    })
    .toEqual({
      bg: 'rgb(79, 70, 229)',
      paddingTop: '24px',
      svgCount: 1,
    });

  // Create second artboard without x/y -> verify 64px auto-stagger
  const art2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Pricing',
    html: '<div class="p-6">Pricing</div>',
  });
  await expect(page.getByTestId(`artboard-frame-${art2.id}`)).toBeVisible();
  expect(art2.x).toBe(art1.width + 64);

  // Switch viewport preset on art1 to Mobile (390px)
  await page.getByRole('button', { name: 'Mobile viewport for Hero Card' }).click();
  await expect(iframe1).toHaveCSS('width', '390px');
  const updatedArt1 = await server.store.getArtboard(art1.id);
  expect(updatedArt1?.viewportPreset).toBe('mobile');
  expect(updatedArt1?.width).toBe(390);

  // Zoom controls update transform
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(page.getByTestId('zoom-percent')).toHaveText('65%');
  const transform = await page.getByTestId('canvas-surface').evaluate((el) => el.style.transform);
  expect(transform).toContain('scale(0.65)');

  // Drag art1 handle and verify persisted layout update
  const handleBox = await page.getByTestId(`artboard-drag-handle-${art1.id}`).boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + 40, handleBox!.y + 12);
  await page.mouse.down();
  await page.mouse.move(handleBox!.x + 130, handleBox!.y + 62, { steps: 5 });
  await page.mouse.up();

  await expect
    .poll(async () => {
      const latest = await server.store.getArtboard(art1.id);
      return latest ? { x: latest.x, y: latest.y } : null;
    })
    .not.toEqual({ x: 0, y: 0 });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('2-up Compare Mode locks both artboards to shared viewport preset (FR-7)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Compare Board' });
  const artA = await server.store.createArtboard({
    boardId: board.id,
    title: 'Variant A',
    html: '<div>Variant A</div>',
    source: { agent: 'antigravity', model: 'gemini' },
  });
  const artB = await server.store.createArtboard({
    boardId: board.id,
    title: 'Variant B',
    html: '<div>Variant B</div>',
    source: { agent: 'cursor', model: 'claude' },
  });

  await page.goto(server.url);

  await page.getByRole('button', { name: 'Select Variant A for compare' }).click();
  await page.getByRole('button', { name: 'Select Variant B for compare' }).click();
  await page.getByRole('button', { name: 'Compare (2/2)' }).click();

  const modal = page.getByTestId('compare-modal');
  await expect(modal).toBeVisible();

  const compareIframeA = modal.locator(`iframe[data-compare-artboard-id="${artA.id}"]`);
  const compareIframeB = modal.locator(`iframe[data-compare-artboard-id="${artB.id}"]`);
  await expect(compareIframeA).toHaveCSS('width', '1280px');
  await expect(compareIframeB).toHaveCSS('width', '1280px');

  await modal.getByRole('button', { name: 'Tablet (768px)' }).click();
  await expect(compareIframeA).toHaveCSS('width', '768px');
  await expect(compareIframeB).toHaveCSS('width', '768px');
});

test('Captures runtime JS errors in sandboxed iframe and recovers via 1-click Revert + Version History (FR-12, NFR-Error-Recovery)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Recovery Board' });
  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Checkout',
    html: '<div id="status">Healthy v1</div>',
  });

  await page.goto(server.url);
  await expect(page.frameLocator(`iframe[data-artboard-id="${art.id}"]`).locator('#status')).toHaveText(
    'Healthy v1',
  );

  // Push broken JS update (v2)
  await server.store.updateArtboard(art.id, {
    html: '<div id="status">Broken v2</div><script>throw new Error("Boom in frame");</script>',
    note: 'Broken script',
  });

  const banner = page.getByTestId(`artboard-error-banner-${art.id}`);
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Boom in frame');

  // Click 1-click Revert to Previous Version
  await banner.getByRole('button', { name: 'Revert to Previous Version' }).click();

  await expect(banner).toBeHidden();
  await expect(page.frameLocator(`iframe[data-artboard-id="${art.id}"]`).locator('#status')).toHaveText(
    'Healthy v1',
  );

  // Open Version History drawer and confirm v3 revert snapshot was recorded
  await page.getByRole('button', { name: 'Version history for Checkout' }).click();
  const drawer = page.getByTestId('version-history-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId('version-item-3')).toContainText('Reverted to v1');
});

test('Virtualizes off-screen iframes when board exceeds 12 artboards (NFR-Perf-Virt)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Large Board' });
  for (let i = 1; i <= 15; i += 1) {
    await server.store.createArtboard({
      boardId: board.id,
      title: `Frame ${i}`,
      html: `<div class="p-4">Frame ${i}</div>`,
    });
  }

  await page.goto(server.url);
  await expect(page.getByTestId('active-board-title')).toHaveText('Large Board');

  // Fewer than 15 iframes mounted, and off-screen artboards render lightweight placeholders
  await expect
    .poll(async () => await page.locator('iframe[data-artboard-id]').count())
    .toBeGreaterThan(0);
  const iframeCount = await page.locator('iframe[data-artboard-id]').count();
  expect(iframeCount).toBeLessThan(15);

  const placeholderCount = await page.locator('[data-testid^="artboard-placeholder-"]').count();
  expect(placeholderCount).toBeGreaterThan(0);
  expect(iframeCount + placeholderCount).toBe(15);
});
