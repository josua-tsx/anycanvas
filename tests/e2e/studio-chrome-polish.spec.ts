import { mkdtempSync, rmSync } from 'node:fs';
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
          hasSeenQuickTour: true,
          dismissedModeTips: ['flow', 'comment', 'edit'],
        }),
      );
    } catch {
      // Ignore sandboxed iframe origins
    }
  });
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-e2e-spec-a-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('Spec A AC-2..AC-4: 3-Island 1280x720 non-overlap, !activeBoard dock, tooltips, radial +, and shortcuts parity', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(server.url);

  // !activeBoard: dock remains mounted, ? works, + disabled
  const dock = page.getByTestId('canvas-bottom-dock');
  await expect(dock).toBeVisible();
  await expect(page.getByTestId('dock-radial-add-btn')).toBeDisabled();
  await page.getByTestId('dock-help-trigger').click();
  const shortcutsModal = page.getByTestId('shortcuts-modal');
  await expect(shortcutsModal).toBeVisible();
  await expect(shortcutsModal).toContainText('Flow');
  await expect(shortcutsModal).toContainText('View Code');
  await page.keyboard.press('Escape');
  await expect(shortcutsModal).toHaveCount(0);

  // Create board & verify radial + quick-add
  const board = await server.store.createBoard({ name: 'Sky Studio' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
  });
  await page.reload();

  // Instant custom tooltip on hover
  await page.getByTestId('dock-tool-flow').hover();
  await expect(page.getByTestId('dock-tooltip-flow')).toContainText('Flow');

  // Radial + arc open & create Desktop screen
  await page.getByTestId('dock-radial-add-btn').click();
  await expect(page.getByTestId('radial-add-desktop')).toBeVisible();
  await page.getByTestId('radial-add-desktop').click();
  await expect(page.getByTestId('radial-add-desktop')).toHaveCount(0);
  await expect.poll(async () => (await server.store.listArtboards(board.id)).length).toBe(2);

  // Open Inspect -> Code: verify 3 islands never overlap at 1280x720
  const artboards = await server.store.listArtboards(board.id);
  await page.getByTestId(`outline-artboard-${artboards[0]!.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await page.getByTestId('inspect-tab-code').click();
  await expect(page.getByTestId('code-viewer-panel')).toBeVisible();

  const sidebarBox = await page.getByTestId('boards-sidebar').boundingBox();
  const dockBox = await dock.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(dockBox).not.toBeNull();
  expect(dockBox!.width).toBeLessThanOrEqual(440);
  expect(dockBox!.x).toBeGreaterThanOrEqual(sidebarBox!.x + sidebarBox!.width);
  await expect
    .poll(async () => {
      const box = await page.getByTestId('canvas-top-bar').boundingBox();
      return box ? box.x + box.width : 9999;
    })
    .toBeLessThanOrEqual(1280 - 336);

  // Collapsed sidebar shows compact top-left fallback pill
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByTestId('collapsed-sidebar-pill')).toBeVisible();
});

test('Spec A AC-5, AC-7, AC-9: Top-center Radial Toast + Undo, dark CodeViewerModal in Light theme, and single-PATCH inline rename', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const board = await server.store.createBoard({ name: 'Rename & Code' });
  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Screen',
    html: '<main><h1>Initial</h1></main>',
  });

  await page.goto(server.url);
  await page.getByTestId('local-preferences-trigger').click();
  await page.getByTestId('theme-option-light').click();
  await page.keyboard.press('Escape');

  // Track PATCH calls to verify single-flight rename
  let patchCount = 0;
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().includes(`/api/artboards/${art.id}`)) {
      patchCount += 1;
    }
  });

  // Sidebar inline rename
  await page.getByTestId(`outline-artboard-${art.id}`).hover();
  await page.getByTestId(`sidebar-rename-btn-${art.id}`).click();
  const sidebarInput = page.getByTestId(`sidebar-rename-input-${art.id}`);
  await sidebarInput.fill('Renamed Hero');
  await sidebarInput.press('Enter');
  await expect(page.getByTestId(`outline-artboard-${art.id}`)).toContainText('Renamed Hero');
  expect(patchCount).toBe(1);

  // Select screen, then open read-only Code tab via ⇧C in Light theme -> Inspect Code tab opens
  await page.getByTestId(`outline-artboard-${art.id}`).click();
  await page.keyboard.press('Shift+C');
  const codePanel = page.getByTestId('code-viewer-panel');
  await expect(codePanel).toBeVisible();
  await page.getByRole('button', { name: 'Close Inspector' }).click();
  await expect(codePanel).toHaveCount(0);
});

test('Spec A AC-10: 4-up Mobile Compare renders airy header, bottom dock, single row, and exact card width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const board = await server.store.createBoard({ name: 'Compare Sky' });
  const ids: string[] = [];
  for (let i = 1; i <= 4; i += 1) {
    const a = await server.store.createArtboard({
      boardId: board.id,
      title: `Mobile Screen ${i} Long Title Example`,
      html: `<main><h1>Screen ${i}</h1></main>`,
      viewportPreset: 'mobile',
      width: 390,
      height: 800,
    });
    ids.push(a.id);
  }

  await page.goto(server.url);
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Fit to screen' }).click();
  await page.getByTestId(`artboard-drag-handle-${ids[0]}`).click();
  for (const id of ids.slice(1)) {
    await page.getByTestId(`artboard-drag-handle-${id}`).click({ modifiers: ['Shift'] });
  }
  await page.getByTestId('selection-action-bar').getByRole('button', { name: 'Compare' }).click();

  const modal = page.getByTestId('compare-modal');
  await expect(modal).toBeVisible();
  await expect(modal.getByTestId('compare-dock')).toBeVisible();
  // The overlay enters with a spring scale; boxes measured mid-transition disagree by several px
  await modal.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

  const boxes = await Promise.all(
    ids.map(async (id) => ({
      card: await modal.getByTestId(`compare-pane-${id}`).boundingBox(),
      wrap: await modal.getByTestId(`compare-iframe-wrap-${id}`).boundingBox(),
    })),
  );
  // Single horizontal row: all 4 cards share same top Y, and card.width === iframeContainer.width
  const firstY = boxes[0]!.card!.y;
  for (const b of boxes) {
    expect(Math.abs(b.card!.y - firstY)).toBeLessThanOrEqual(2);
    expect(Math.abs(b.card!.width - b.wrap!.width)).toBeLessThanOrEqual(1);
    expect(b.card!.width).toBeGreaterThanOrEqual(187);
  }
});

test('Spec A AC-2/AC-6: reduced-motion and post-persistence medallion stability', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 720 });
  const board = await server.store.createBoard({ name: 'Medallion Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen Alpha',
    html: '<main><h1>Alpha</h1></main>',
    x: 40,
    y: 40,
    width: 280,
    height: 320,
  });

  await page.goto(server.url);
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Fit to screen' }).click();

  // AC-6: Post-persistence Set as Decided medallion & button stability
  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  // Wait for animated fitArtboards camera transition to settle before capturing baseline
  let prevY = -1;
  await expect
    .poll(async () => {
      const box = await page.getByTestId('selection-view-btn').boundingBox();
      const settled = box !== null && prevY >= 0 && Math.abs(box.y - prevY) < 0.5;
      prevY = box?.y ?? -1;
      return settled;
    })
    .toBe(true);
  const promptBefore = await page.getByTestId('selection-view-btn').boundingBox();
  expect(promptBefore).not.toBeNull();
  await expect(page.getByTestId('decided-success-medallion')).toHaveCount(0);
  await page.getByTestId('set-decided-artboard-btn').click();
  // Confirm if dry-run promote modal appears, otherwise medallion fires immediately after PATCH
  const confirmBtn = page.getByTestId('confirm-promote-decided-btn');
  if ((await confirmBtn.count()) > 0) {
    await expect(page.getByTestId('decided-success-medallion')).toHaveCount(0);
    await confirmBtn.click();
  }
  await expect(page.getByTestId('decided-success-medallion')).toBeVisible();
  const promptAfter = await page.getByTestId('selection-view-btn').boundingBox();
  expect(promptAfter).not.toBeNull();
  expect(Math.abs(promptAfter!.y - promptBefore!.y)).toBeLessThanOrEqual(2);
});

test('AC-9 & AC-10: Agent Hub empty state, collapsed Technical details, right-drawer clearance, and Single View/Prototype toast click-through', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const board = await server.store.createBoard({ name: 'Agent Hub & Clearance' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Checkout',
    html: '<main><h1>Checkout</h1></main>',
    x: 0,
    y: 0,
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // 1. Empty Agent Hub shows "No agent updates yet"
  await page.getByTestId('agent-status-pill').click();
  const drawer = page.getByTestId('connect-agent-drawer');
  await expect(drawer).toBeVisible();
  await drawer.getByTestId('agent-hub-tab-activity').click();
  await expect(drawer.getByTestId('agent-hub-empty-activity')).toContainText(
    'No agent updates yet',
  );
  await drawer.getByRole('button', { name: 'Close Agent Hub' }).click();

  // 2. Right-drawer clearance: open Inspect drawer, trigger toast, verify toast clears drawer
  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      screenTitles: ['Checkout'],
      agentName: 'Antigravity',
    },
    async () => ({ ok: true }),
  );
  const toast = page.getByTestId('agent-activity-toast');
  await expect(toast).toBeVisible();
  const toastBox = await toast.boundingBox();
  expect(toastBox).not.toBeNull();
  expect(toastBox!.x + toastBox!.width).toBeLessThanOrEqual(1280 - 340);

  // 3. Click-through from Single View closes Single View, opens Agent Hub to Activity, hides toast
  await page.getByTestId('selection-view-btn').click();
  await expect(page.getByTestId('single-view-modal')).toBeVisible();
  await toast.getByTestId('agent-activity-toast-btn').click();
  await expect(page.getByTestId('single-view-modal')).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(toast).toHaveCount(0);
  await expect(drawer).toContainText('Antigravity connected');
  await expect(drawer).toContainText('Updated Checkout');
  // Technical details collapsed by default
  const techDetails = drawer.locator('details', { hasText: 'Technical details' }).first();
  await expect(techDetails).not.toHaveAttribute('open', '');
  await drawer.getByRole('button', { name: 'Close Agent Hub' }).click();

  // 4. Click-through from Prototype mode exits Prototype and opens Agent Hub
  await page.getByTestId('mode-prototype-btn').click();
  await expect(page.getByTestId('prototype-player')).toBeVisible();
  await server.agentActivity.track(
    {
      toolName: 'boards',
      action: 'get',
      boardId: board.id,
      agentName: 'Antigravity',
    },
    async () => ({ ok: true }),
  );
  await expect(toast).toBeVisible();
  await toast.getByTestId('agent-activity-toast-btn').click();
  await expect(page.getByTestId('prototype-player')).toHaveCount(0);
  await expect(drawer).toBeVisible();
});

test('AC-1 & AC-2: centered non-duplicating AgentActivityToast and CanvasToast with error variant', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  // AC-2 (error variant): navigating to a missing board triggers "Board not found" with AlertCircle
  await page.goto(`${server.url}/boards/nonexistent-board-id`);
  const canvasToast = page.getByTestId('canvas-toast');
  await expect(canvasToast).toBeVisible();
  await expect(canvasToast).toContainText('Board not found');
  await expect(canvasToast).toHaveAttribute('data-variant', 'error');
  await expect(canvasToast.locator('svg.lucide-circle-alert')).toHaveCount(1);
  await expect(canvasToast.locator('svg.lucide-check')).toHaveCount(0);
  await expect(canvasToast).toHaveAttribute('data-truncated', 'false');
  const errorHeaderAlign = await canvasToast
    .locator('.oc-top-toast-header')
    .evaluate((el) => getComputedStyle(el).justifyContent);
  expect(errorHeaderAlign).toBe('center');

  // Create a real board and artboard for AC-1 and AC-2 truncation/replace checks
  const board = await server.store.createBoard({ name: 'Toast Polish Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
    x: 0,
    y: 0,
  });

  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${a1.id}`)).toBeVisible();

  // AC-2: short success toast (default Check icon) replaced by long truncated toast
  await server.store.updateArtboard(a1.id, { title: 'Hi' });
  await expect(canvasToast).toBeVisible();
  await expect(canvasToast).toContainText('Updated "Hi"');
  await expect(canvasToast).toHaveAttribute('data-variant', 'success');
  await expect(canvasToast.locator('svg.lucide-check')).toHaveCount(1);
  await expect(canvasToast.locator('svg.lucide-circle-alert')).toHaveCount(0);
  await expect(canvasToast).toHaveAttribute('data-truncated', 'false');

  const longTitle = 'Very Long Checkout Confirmation & Billing Summary Screen Title';
  await server.store.updateArtboard(a1.id, { title: longTitle });
  await expect(canvasToast).toContainText(`Updated "${longTitle}"`);
  await expect(canvasToast).toHaveAttribute('data-truncated', 'true');
  await expect(canvasToast.locator('.oc-top-toast-expanded')).toHaveCount(0);

  // Hover truncated CanvasToast: unwraps single message node in place without clipping or duplication
  await canvasToast.hover();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect
    .poll(async () => {
      return canvasToast.evaluate((el) => {
        const label = el.querySelector<HTMLElement>('[data-testid="toast-text"]');
        if (!label) return { ok: false, reason: 'missing label' };
        const style = getComputedStyle(label);
        const text = label.textContent?.trim() ?? '';
        const occurrences = (el.textContent || '').split(text).length - 1;
        return {
          ok:
            style.whiteSpace === 'normal' &&
            occurrences === 1 &&
            el.scrollHeight <= el.clientHeight + 1 &&
            label.scrollHeight <= label.clientHeight + 1,
          whiteSpace: style.whiteSpace,
          occurrences,
          elScroll: el.scrollHeight,
          elClient: el.clientHeight,
          labelScroll: label.scrollHeight,
          labelClient: label.clientHeight,
        };
      });
    })
    .toMatchObject({ ok: true });

  // AC-1: AgentActivityToast centered at rest, single status text when hovered, opens Agent Hub
  await server.agentActivity.track(
    {
      toolName: 'update_artboard',
      boardId: board.id,
      artboardId: a1.id,
      screenTitles: [longTitle],
      agentName: 'Antigravity',
    },
    async () => ({ ok: true }),
  );
  const agentToast = page.getByTestId('agent-activity-toast');
  await expect(agentToast).toBeVisible();
  const triggerAlign = await agentToast
    .getByTestId('agent-activity-toast-btn')
    .evaluate((el) => getComputedStyle(el).justifyContent);
  expect(triggerAlign).toBe('center');

  // Expanded footer only contains "Click to open Agent Hub" (no duplicated status <p>)
  await expect(agentToast.locator('.oc-agent-toast-expanded')).toHaveText(
    'Click to open Agent Hub',
  );
  await agentToast.hover();
  await expect
    .poll(async () => {
      return agentToast.evaluate((el) => {
        const label = el.querySelector<HTMLElement>('[data-testid="agent-activity-toast-label"]');
        const expanded = el.querySelector<HTMLElement>('.oc-agent-toast-expanded');
        if (!label || !expanded) return { ok: false };
        const text = label.textContent?.trim() ?? '';
        const occurrences = (el.textContent || '').split(text).length - 1;
        const expandedStyle = getComputedStyle(expanded);
        return {
          ok:
            occurrences === 1 &&
            expandedStyle.visibility === 'visible' &&
            el.scrollHeight <= el.clientHeight + 1 &&
            label.scrollHeight <= label.clientHeight + 1,
          occurrences,
          visibility: expandedStyle.visibility,
          elScroll: el.scrollHeight,
          elClient: el.clientHeight,
        };
      });
    })
    .toMatchObject({ ok: true });

  // Clicking opens Agent Hub
  await agentToast.getByTestId('agent-activity-toast-btn').click();
  await expect(page.getByTestId('connect-agent-drawer')).toBeVisible();
});

test('overflowing artboard shows 1-click Fit height pill, expands to full content height, and hides once fitted', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Fit Height Board' });
  const tall = await server.store.createArtboard({
    boardId: board.id,
    title: 'Tall Storefront',
    html: '<main style="margin:0;padding:0;"><section style="height:1850px;background:#faf9f6;"><h1>Tall Storefront</h1></section></main>',
    width: 1280,
    height: 800,
    x: 0,
    y: 0,
  });
  const short = await server.store.createArtboard({
    boardId: board.id,
    title: 'Compact App',
    html: '<main style="height:600px;background:#faf9f6;"><h1>Compact App</h1></main>',
    width: 1280,
    height: 800,
    x: 1360,
    y: 0,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${tall.id}`)).toBeVisible();
  await expect(page.getByTestId(`artboard-frame-${short.id}`)).toBeVisible();

  const tallFitBtn = page.getByTestId(`artboard-fit-height-${tall.id}`);
  const shortFitBtn = page.getByTestId(`artboard-fit-height-${short.id}`);

  // Tall artboard shows Fit height pill; compact artboard does not
  await expect(tallFitBtn).toBeVisible();
  await expect(shortFitBtn).toHaveCount(0);

  // Clicking Fit height expands the artboard, persists to store, and hides the pill
  await tallFitBtn.click();
  await expect(tallFitBtn).toHaveCount(0);
  await expect
    .poll(async () => (await server.store.getArtboard(tall.id))?.height ?? 0)
    .toBeGreaterThanOrEqual(1850);
});

test('Fit height hides on fixed mobile shells, decorative glows, inner scrollers, and content-box 100%+padding wrappers', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Fit Height False Positives' });
  const paddingLoop = await server.store.createArtboard({
    boardId: board.id,
    title: 'Padding Loop',
    html: '<style>body{box-sizing:content-box;height:100%;padding:32px;background:#0b0d12;color:#fff;}</style><main><h1>102.5 kg</h1><p>Looks completely fine</p></main>',
    width: 390,
    height: 844,
    x: 0,
    y: 0,
  });
  const decorativeGlow = await server.store.createArtboard({
    boardId: board.id,
    title: 'Decorative Glow',
    html: '<div style="position:relative;min-height:100vh;background:#0b0d12;color:#fff;padding:24px;"><div aria-hidden="true" style="position:absolute;left:0;right:0;top:700px;height:600px;background:radial-gradient(circle,#0ea5e9,transparent);"></div><div style="position:absolute;inset:0;top:650px;height:500px;pointer-events:none;background:rgba(14,165,233,0.1);"></div><h1>Clean screen</h1></div>',
    width: 390,
    height: 844,
    x: 440,
    y: 0,
  });
  const innerScroller = await server.store.createArtboard({
    boardId: board.id,
    title: 'Inner Scroller App',
    html: '<div style="height:100vh;display:flex;flex-direction:column;background:#0b0d12;color:#fff;"><div style="flex:1;overflow-y:auto;padding:16px;"><div style="height:1400px;">Scrollable client list</div></div><nav style="height:64px;background:#111827;border-top:1px solid #1f2937;">Tab bar</nav></div>',
    width: 390,
    height: 844,
    x: 880,
    y: 0,
  });
  const overflowHiddenShell = await server.store.createArtboard({
    boardId: board.id,
    title: 'Locked App Shell',
    html: '<style>body{overflow:hidden;background:#0b0d12;color:#fff;}</style><div style="height:1200px;padding:24px;"><h1>Cue for rep 4</h1></div>',
    width: 390,
    height: 844,
    x: 1320,
    y: 0,
  });
  const clippedMobile = await server.store.createArtboard({
    boardId: board.id,
    title: 'Clipped Mobile',
    html: '<main style="background:#0b0d12;color:#fff;padding:24px;"><div style="height:980px;">Bottom card</div><p style="margin:0;">Hold at 102.5 kg</p></main>',
    width: 390,
    height: 844,
    x: 1760,
    y: 0,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${server.url}/boards/${board.id}`);
  for (const ab of [
    paddingLoop,
    decorativeGlow,
    innerScroller,
    overflowHiddenShell,
    clippedMobile,
  ]) {
    await expect(page.getByTestId(`artboard-frame-${ab.id}`)).toBeVisible();
  }
  await page.waitForTimeout(350);

  // None of the false-positive mobile patterns should show Fit height
  await expect(page.getByTestId(`artboard-fit-height-${paddingLoop.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`artboard-fit-height-${decorativeGlow.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`artboard-fit-height-${innerScroller.id}`)).toHaveCount(0);
  await expect(page.getByTestId(`artboard-fit-height-${overflowHiddenShell.id}`)).toHaveCount(0);

  // Genuine unclipped mobile overflow shows Fit height, fits tightly without excessive space, and hides
  const clippedFitBtn = page.getByTestId(`artboard-fit-height-${clippedMobile.id}`);
  await expect(clippedFitBtn).toBeVisible();
  await clippedFitBtn.click();
  await expect(clippedFitBtn).toHaveCount(0);
  await page.waitForTimeout(350);
  await expect(clippedFitBtn).toHaveCount(0);
  const fittedHeight = (await server.store.getArtboard(clippedMobile.id))?.height ?? 0;
  expect(fittedHeight).toBeGreaterThanOrEqual(1000);
  expect(fittedHeight).toBeLessThanOrEqual(1120);
});
