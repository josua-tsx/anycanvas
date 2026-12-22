import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      if (window.self !== window.top) return;
      const raw = window.localStorage.getItem('open-canvas:ui-prefs');
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        'open-canvas:ui-prefs',
        JSON.stringify({
          ...existing,
          tourCompleted:
            typeof existing.tourCompleted === 'boolean' ? existing.tourCompleted : true,
          hasSeenQuickTour: true,
          dismissedModeTips: ['flow', 'comment', 'edit'],
        }),
      );
    } catch {
      // Ignore sandboxed iframe origins
    }
  });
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

  // Create Board A and Board B via top-bar Board Switcher
  await page.getByTestId('board-switcher-button').click();
  await page.getByLabel('New board name').fill('Marketing Alpha');
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Marketing Alpha');

  await page.getByTestId('board-switcher-button').click();
  await page.getByLabel('New board name').fill('Product Beta');
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Product Beta');

  // Switch back to Marketing Alpha and rename it
  await page.getByTestId('board-switcher-button').click();
  await page
    .getByTestId('board-switcher-menu')
    .getByRole('button', { name: 'Marketing Alpha', exact: true })
    .click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Marketing Alpha');

  await page.getByTestId('board-switcher-button').click();
  await page.getByRole('button', { name: 'Rename Marketing Alpha' }).click({ force: true });
  await page.getByLabel('Rename board input').fill('Marketing Renamed');
  await page.getByRole('button', { name: 'Confirm rename board' }).click();
  await expect(page.getByTestId('active-board-title')).toHaveText('Marketing Renamed');

  // Open Design System panel, edit DESIGN.md + tokensCss, and save
  await page.getByTestId('sidebar-design-system-btn').click();
  const dsPanel = page.getByTestId('design-system-panel');
  await dsPanel.getByTestId('ds-tab-tokens').click();
  await dsPanel.getByTestId('ds-design-md-textarea').fill('# Marketing Guidelines\nUse indigo.');
  await dsPanel.getByTestId('ds-tokens-css-textarea').fill(':root { --brand: #4f46e5; }');
  await dsPanel.getByTestId('ds-save-btn').click();
  await expect(dsPanel.getByTestId('ds-save-btn')).toBeDisabled();

  // Link a real local DESIGN.md file and refresh from disk
  const designFile = join(tempDir, 'DESIGN.md');
  writeFileSync(designFile, '# Synced From Disk\nPrimary Sky', 'utf8');
  await dsPanel.getByTestId('ds-linked-design-md-input').fill(designFile);
  await dsPanel.getByTestId('ds-refresh-linked-btn').click();
  await expect(dsPanel.getByTestId('ds-design-md-textarea')).toHaveValue(
    '# Synced From Disk\nPrimary Sky',
  );

  // Missing path shows error banner and preserves existing content
  await dsPanel.getByTestId('ds-linked-design-md-input').fill(join(tempDir, 'missing.md'));
  await dsPanel.getByTestId('ds-refresh-linked-btn').click();
  await expect(dsPanel.getByTestId('ds-panel-error')).toBeVisible();
  await expect(dsPanel.getByTestId('ds-design-md-textarea')).toHaveValue(
    '# Synced From Disk\nPrimary Sky',
  );
  await dsPanel.getByTestId('ds-panel-close-btn').click();

  // Delete Marketing Renamed shows confirmation dialog first, then deletes
  await page.getByTestId('board-switcher-button').click();
  await page.getByRole('button', { name: 'Delete Marketing Renamed' }).click({ force: true });
  await expect(page.getByTestId('confirm-dialog')).toBeVisible();
  await page.getByTestId('confirm-dialog-confirm').click();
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

  // Single View displays read-only dimensions without viewport-mutating buttons (AC-6)
  await page.getByTestId(`artboard-drag-handle-${art1.id}`).click();
  await page.getByRole('button', { name: 'Selection Single View' }).click();
  const singleViewModal = page.getByTestId('single-view-modal');
  await expect(singleViewModal).toBeVisible();
  await expect(singleViewModal.getByTestId('single-view-dimensions')).toContainText(
    'Desktop 1280×800',
  );
  await expect(
    singleViewModal.locator(`iframe[data-single-view-artboard-id="${art1.id}"]`),
  ).toHaveCSS('width', '1280px');
  await singleViewModal.getByTestId('single-view-back-btn').click();
  await expect(singleViewModal).toBeHidden();

  await expect(iframe1).toHaveCSS('width', '1280px');
  const unchangedArt1 = await server.store.getArtboard(art1.id);
  expect(unchangedArt1?.viewportPreset).toBe('desktop');
  expect(unchangedArt1?.width).toBe(1280);

  // Per-artboard HTML download works via SelectionActionBar "⋯" menu
  const artDownloadPromise = page.waitForEvent('download');
  await page.getByTestId('selection-more-btn').click();
  await page
    .getByTestId('selection-more-menu')
    .getByRole('link', { name: 'Download HTML' })
    .click();
  const artDownload = await artDownloadPromise;
  expect(artDownload.suggestedFilename()).toBe('hero-card.html');
  const downloadedHtmlPath = await artDownload.path();
  expect(readFileSync(downloadedHtmlPath!, 'utf8')).toContain('Offline Ready');

  // Zoom controls & Ctrl+wheel zoom update transform
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('zoom-percent')).toHaveText('65%');
  const transform = await page.getByTestId('canvas-surface').evaluate((el) => el.style.transform);
  expect(transform).toContain('scale(0.65)');

  const viewportBox = await page.getByTestId('canvas-viewport').boundingBox();
  expect(viewportBox).not.toBeNull();
  await page.mouse.move(
    viewportBox!.x + viewportBox!.width - 80,
    viewportBox!.y + viewportBox!.height - 120,
  );
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect(page.getByTestId('zoom-percent')).not.toHaveText('65%');

  // Marquee selection across canvas selects intersecting artboards
  await page.keyboard.press('Escape');
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Reset zoom' }).click();
  await expect(page.getByTestId('zoom-percent')).toHaveText('100%');
  await page.getByTestId('dock-zoom-trigger').click();
  const zoomOutBtn = page.getByRole('button', { name: 'Zoom out' });
  for (let i = 0; i < 6; i += 1) {
    await zoomOutBtn.click();
  }
  await page.keyboard.press('Escape');
  const fitBox = await frame1.boundingBox();
  expect(fitBox).not.toBeNull();
  const marqueeStartX = fitBox!.x + fitBox!.width * 0.5;
  const marqueeStartY = Math.min(
    viewportBox!.y + viewportBox!.height - 90,
    fitBox!.y + fitBox!.height + 24,
  );
  await page.mouse.move(marqueeStartX, marqueeStartY);
  await page.mouse.down();
  await page.mouse.move(marqueeStartX - 60, fitBox!.y + fitBox!.height * 0.5, {
    steps: 6,
  });
  await expect(page.getByTestId('marquee-selection-box')).toBeVisible();
  await page.mouse.up();
  await expect(frame1).toHaveAttribute('data-selected', 'true');

  // Drag art1 handle and verify persisted layout update
  const handleBox = await page.getByTestId(`artboard-drag-handle-${art1.id}`).boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + 12, handleBox!.y + 20);
  await page.mouse.down();
  await page.mouse.move(handleBox!.x + 102, handleBox!.y + 70, { steps: 5 });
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

  await page.getByTestId(`artboard-drag-handle-${artA.id}`).click();
  await page.getByTestId(`artboard-drag-handle-${artB.id}`).click({ modifiers: ['Shift'] });
  await page.getByTestId('selection-action-bar').getByRole('button', { name: 'Compare' }).click();

  const modal = page.getByTestId('compare-modal');
  await expect(modal).toBeVisible();

  const compareIframeA = modal.locator(`iframe[data-compare-artboard-id="${artA.id}"]`);
  const compareIframeB = modal.locator(`iframe[data-compare-artboard-id="${artB.id}"]`);
  await expect(compareIframeA).toHaveCSS('width', '1280px');
  await expect(compareIframeB).toHaveCSS('width', '1280px');

  await modal.getByTestId('compare-preset-tablet').click();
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
  await expect(
    page.frameLocator(`iframe[data-artboard-id="${art.id}"]`).locator('#status'),
  ).toHaveText('Healthy v1');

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
  await expect(
    page.frameLocator(`iframe[data-artboard-id="${art.id}"]`).locator('#status'),
  ).toHaveText('Healthy v1');

  // Open Version History popover via context menu and confirm v3 revert snapshot was recorded
  await page.getByTestId(`artboard-drag-handle-${art.id}`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Version History' }).click();
  const popover = page.getByTestId('artboard-version-popover');
  await expect(popover).toBeVisible();
  await expect(popover).toContainText('Reverted to v1');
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
    .poll(async () => {
      return page.evaluate(() => {
        const iframeCount = document.querySelectorAll('iframe[data-artboard-id]').length;
        const placeholderCount = document.querySelectorAll(
          '[data-testid^="artboard-placeholder-"]',
        ).length;
        return iframeCount > 0 && iframeCount + placeholderCount === 15;
      });
    })
    .toBe(true);

  const counts = await page.evaluate(() => ({
    iframeCount: document.querySelectorAll('iframe[data-artboard-id]').length,
    placeholderCount: document.querySelectorAll('[data-testid^="artboard-placeholder-"]').length,
  }));
  expect(counts.iframeCount).toBeGreaterThan(0);
  expect(counts.iframeCount).toBeLessThanOrEqual(12);
  expect(counts.placeholderCount).toBeGreaterThan(0);
  expect(counts.iframeCount + counts.placeholderCount).toBe(15);
});

test('Pro canvas interactions: Undo/Redo move, delete confirmation cancel+confirm, context menus, draw artboard, and keyboard shortcuts', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Pro Interaction Board' });
  const art1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Home Screen',
    html: '<main class="p-8"><h1>Home Screen</h1></main>',
  });

  await page.goto(server.url);
  const frame1 = page.getByTestId(`artboard-frame-${art1.id}`);
  await expect(frame1).toBeVisible();

  // Drag screen using body interaction shield in Select mode, then Undo (Control+Z / Meta+Z)
  const shield = page.getByTestId(`artboard-shield-${art1.id}`);
  const box = await shield.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 80, box!.y + 80);
  await page.mouse.down();
  await page.mouse.move(box!.x + 200, box!.y + 140, { steps: 5 });
  await page.mouse.up();

  await expect.poll(async () => (await server.store.getArtboard(art1.id))?.x).toBeGreaterThan(0);

  await page.getByTestId('canvas-bottom-dock').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await server.store.getArtboard(art1.id))?.x).toBe(0);

  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(async () => (await server.store.getArtboard(art1.id))?.x).toBeGreaterThan(0);

  // Right-click screen opens context menu -> Duplicate creates second artboard
  await shield.click({ button: 'right' });
  const menu = page.getByTestId('context-menu');
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: /Duplicate/ }).click();
  await expect.poll(async () => (await server.store.listArtboards(board.id)).length).toBe(2);

  // Delete requires confirmation: Cancel preserves artboard, Confirm deletes it
  await page.getByTestId(`artboard-drag-handle-${art1.id}`).click();
  await page.getByTestId('selection-more-btn').click();
  await page
    .getByTestId('selection-more-menu')
    .getByRole('button', { name: 'Delete selected' })
    .click();
  await expect(page.getByTestId('confirm-dialog')).toBeVisible();
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(page.getByTestId('confirm-dialog')).toBeHidden();
  expect(await server.store.listArtboards(board.id)).toHaveLength(2);

  await page.getByTestId('selection-more-btn').click();
  await page
    .getByTestId('selection-more-menu')
    .getByRole('button', { name: 'Delete selected' })
    .click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect.poll(async () => (await server.store.listArtboards(board.id)).length).toBe(1);

  // Keyboard shortcuts: T -> Text, C -> Comment, V -> Select, ? -> Shortcuts, Cmd/Ctrl+K -> Command Palette
  await page.keyboard.press('t');
  await expect(page.getByRole('button', { name: 'Note' })).toHaveAttribute('data-active', 'true');
  await page.keyboard.press('c');
  await expect(page.getByRole('button', { name: 'Comment', exact: true })).toHaveAttribute(
    'data-active',
    'true',
  );
  await page.keyboard.press('v');
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toHaveAttribute(
    'data-active',
    'true',
  );

  // Draw new blank artboard with A tool
  await page.keyboard.press('a');
  const vpBox = await page.getByTestId('canvas-viewport').boundingBox();
  expect(vpBox).not.toBeNull();
  await page.mouse.move(vpBox!.x + 280, vpBox!.y + 420);
  await page.mouse.down();
  await page.mouse.move(vpBox!.x + 520, vpBox!.y + 620, { steps: 4 });
  await expect(page.getByTestId('draw-artboard-preview')).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => (await server.store.listArtboards(board.id)).length).toBe(2);

  // Command palette & Shortcuts modal
  await page.getByTestId('topbar-more-btn').click();
  await page.getByRole('button', { name: 'Command Palette' }).click();
  await expect(page.getByTestId('command-palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('command-palette')).toBeHidden();

  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcuts-modal')).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Animations pause by default, Jump toast navigates camera, and board text notes drag & undo', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Motion & Notes Board' });
  const primary = await server.store.createArtboard({
    boardId: board.id,
    title: 'Primary Screen',
    html: '<style>@keyframes spin { to { transform: rotate(360deg); } } .spinner { animation: spin 1s linear infinite; }</style><div id="spin" class="spinner">Spin</div>',
    width: 400,
    height: 300,
    x: 0,
    y: 0,
  });

  await page.goto(server.url);
  const frame = page.frameLocator(`iframe[data-artboard-id="${primary.id}"]`);
  await expect
    .poll(async () =>
      frame.locator('#spin').evaluate((el) => getComputedStyle(el).animationPlayState),
    )
    .toBe('paused');

  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Play animations' }).click();
  await expect
    .poll(async () =>
      frame.locator('#spin').evaluate((el) => getComputedStyle(el).animationPlayState),
    )
    .toBe('running');

  await page.getByRole('button', { name: 'Pause animations' }).click();
  await page.keyboard.press('Escape');
  await expect
    .poll(async () =>
      frame.locator('#spin').evaluate((el) => getComputedStyle(el).animationPlayState),
    )
    .toBe('paused');

  const createRes = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      title: 'Far Blank Desktop',
      html: '<div>Far screen</div>',
      width: 1280,
      height: 800,
      x: 4000,
      y: 2000,
    },
  });
  expect(createRes.status()).toBe(201);

  const toast = page.getByTestId('canvas-toast');
  await expect(toast).toBeVisible();
  const beforeJumpTransform = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => el.style.transform);

  await toast.getByRole('button', { name: 'Jump' }).click();
  await expect(toast).toBeHidden();
  await expect
    .poll(async () => page.getByTestId('canvas-surface').evaluate((el) => el.style.transform))
    .not.toBe(beforeJumpTransform);

  // Reset zoom to (272, 76, 1) so (760, 200) inside viewport is guaranteed empty canvas
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Reset zoom' }).click();
  const vpBox = await page.getByTestId('canvas-viewport').boundingBox();
  expect(vpBox).not.toBeNull();

  await page.keyboard.press('t');
  await page.mouse.click(vpBox!.x + 760, vpBox!.y + 200);

  const note = page.locator('[data-testid^="board-note-"]').first();
  await expect(note).toBeVisible();
  const noteInput = note.locator('textarea');
  await expect(noteInput).toBeVisible();
  await noteInput.fill('Hero Flow');
  await noteInput.press('Escape');
  await expect(note).toContainText('Hero Flow');

  const origLeft = await note.evaluate((el) => el.style.left);
  const noteBox = await note.boundingBox();
  expect(noteBox).not.toBeNull();
  await page.mouse.move(noteBox!.x + noteBox!.width / 2, noteBox!.y + noteBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    noteBox!.x + noteBox!.width / 2 + 120,
    noteBox!.y + noteBox!.height / 2 + 60,
    { steps: 6 },
  );
  await page.mouse.up();

  await expect.poll(async () => note.evaluate((el) => el.style.left)).not.toBe(origLeft);

  await page.getByTestId('canvas-bottom-dock').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => note.evaluate((el) => el.style.left)).toBe(origLeft);

  // Double-clicking a note enters edit mode and focuses the textarea for immediate typing
  await note.dblclick();
  await expect(noteInput).toBeVisible();
  await page.keyboard.type(' + Double Click');
  await page.keyboard.press('Escape');
  await expect(note).toContainText('Hero Flow + Double Click');

  // Pressing Delete while a note is selected deletes the note
  await note.click();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-testid^="board-note-"]')).toHaveCount(0);

  // Create note -> click outside without typing -> double-click with slight pointer jitter -> type
  await page.keyboard.press('t');
  await page.mouse.click(vpBox!.x + 760, vpBox!.y + 200);
  const emptyNote = page.locator('[data-testid^="board-note-"]').first();
  await expect(emptyNote.locator('textarea')).toBeVisible();
  await page.mouse.click(vpBox!.x + 720, vpBox!.y + 160);
  await expect(emptyNote.locator('textarea')).toHaveCount(0);
  const emptyBox = await emptyNote.boundingBox();
  expect(emptyBox).not.toBeNull();
  await page.mouse.click(emptyBox!.x + emptyBox!.width / 2, emptyBox!.y + emptyBox!.height / 2);
  await page.mouse.move(
    emptyBox!.x + emptyBox!.width / 2 + 4,
    emptyBox!.y + emptyBox!.height / 2 + 4,
  );
  await page.mouse.click(
    emptyBox!.x + emptyBox!.width / 2 + 4,
    emptyBox!.y + emptyBox!.height / 2 + 4,
  );
  await expect(emptyNote.locator('textarea')).toBeVisible();
  await page.keyboard.type('After blur');
  await page.keyboard.press('Escape');
  await expect(emptyNote).toContainText('After blur');
});

test('Uploaded local screenshot asset renders inside sandboxed artboard iframe', async ({
  page,
}) => {
  const tinyPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const uploadRes = await page.request.post(`${server.url}/api/assets`, {
    headers: { Origin: server.url },
    data: { dataUrl: tinyPng },
  });
  expect(uploadRes.status()).toBe(201);
  const { asset } = (await uploadRes.json()) as { asset: { url: string } };

  const board = await server.store.createBoard({ name: 'Assets Board' });
  const shotArt = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screenshot 1',
    html: `<div class="p-4"><img id="shot" src="${server.url}${asset.url}" crossorigin="anonymous" /></div>`,
  });

  await page.goto(server.url);
  const frame = page.frameLocator(`iframe[data-artboard-id="${shotArt.id}"]`);
  await expect
    .poll(async () =>
      frame
        .locator('#shot')
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 1),
    )
    .toBe(true);
});

test('Zooming out with mid-gesture React state updates stays monotonic without snapping back', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Zoom Stability Board' });
  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Zoom Screen',
    html: '<div id="box">Zoom test</div>',
  });

  await page.goto(server.url);
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Reset zoom' }).click();
  await expect(page.getByTestId('zoom-percent')).toHaveText('100%');

  const vpBox = await page.getByTestId('canvas-viewport').boundingBox();
  expect(vpBox).not.toBeNull();
  await page.mouse.move(vpBox!.x + vpBox!.width / 2, vpBox!.y + vpBox!.height / 2);

  await page.evaluate(() => {
    const surface = document.querySelector('[data-testid="canvas-surface"]') as HTMLElement;
    const scales: number[] = [];
    const readScale = () => {
      const m = /scale\(([\d.]+)\)/.exec(surface.style.transform);
      if (m) {
        scales.push(Number(m[1]));
      }
    };
    readScale();
    const obs = new MutationObserver(() => readScale());
    obs.observe(surface, { attributes: true, attributeFilter: ['style'] });
    (window as unknown as { __zoomScales: number[]; __zoomObs: MutationObserver }).__zoomScales =
      scales;
    (window as unknown as { __zoomObs: MutationObserver }).__zoomObs = obs;
  });

  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 60);
  await page.mouse.wheel(0, 60);
  // Trigger unrelated React re-render mid-wheel-burst via WebSocket comment creation
  await server.store.createComment({
    artboardId: art.id,
    selector: '#box',
    elementSnippet: 'Zoom test',
    xPct: 50,
    yPct: 50,
    body: 'Mid-zoom state update',
  });
  await page.mouse.wheel(0, 60);
  await page.mouse.wheel(0, 60);
  await page.keyboard.up('Control');

  await page.waitForTimeout(180);

  const recordedScales = await page.evaluate(() => {
    const w = window as unknown as { __zoomScales: number[]; __zoomObs: MutationObserver };
    w.__zoomObs.disconnect();
    return w.__zoomScales;
  });

  expect(recordedScales.length).toBeGreaterThanOrEqual(2);
  expect(recordedScales[recordedScales.length - 1]!).toBeLessThan(0.95);
  for (let i = 1; i < recordedScales.length; i += 1) {
    expect(recordedScales[i]!).toBeLessThanOrEqual(recordedScales[i - 1]! + 0.001);
  }
});
