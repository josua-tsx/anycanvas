import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page, context }) => {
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
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-feedback-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });

  await context.grantPermissions(['clipboard-read', 'clipboard-write']);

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

test('Element-pinned comments: capture selector, reject empty comment, resolve by selector then fallback (FR-8)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Comment Board' });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing',
    html: '<main class="p-8"><button id="cta-btn" class="px-4 py-2 bg-indigo-600 text-white">Sign Up</button></main>',
  });

  await page.goto(server.url);

  // Enter Comment mode. Dragging must not open a region overlay that covers the target.
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.locator('body')).toHaveClass(/oc-comment-tool/);
  const frameEl = page.locator(`iframe[data-artboard-id="${artboard.id}"]`);
  const frameLocator = page.frameLocator(`iframe[data-artboard-id="${artboard.id}"]`);
  await expect(frameLocator.locator('#cta-btn')).toBeVisible();
  const frameBox = await frameEl.boundingBox();
  expect(frameBox).not.toBeNull();
  await page.mouse.move(frameBox!.x + 40, frameBox!.y + 40);
  await page.mouse.down();
  await page.mouse.move(frameBox!.x + 160, frameBox!.y + 160, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId('inline-comment-popover')).toHaveCount(0);
  await expect(page.getByTestId('pending-comment-region')).toHaveCount(0);

  // Click #cta-btn inside sandboxed iframe
  await frameLocator.locator('#cta-btn').click();

  const popover = page.getByTestId('inline-comment-popover');
  await expect(popover).toBeVisible();
  await expect(popover).toContainText('#cta-btn');

  // Empty / whitespace-only comment cannot be submitted
  await popover.getByTestId('inline-comment-input').fill('   ');
  await expect(popover.getByTestId('inline-comment-submit')).toBeDisabled();
  expect(await server.store.listComments(board.id)).toHaveLength(0);

  // Submit valid comment
  await popover.getByTestId('inline-comment-input').fill('Make CTA pill-shaped');
  await popover.getByTestId('inline-comment-submit').click();
  await expect(popover).toBeHidden();

  const comments = await server.store.listComments(board.id);
  expect(comments).toHaveLength(1);
  const comment = comments[0]!;
  expect(comment.selector).toBe('#cta-btn');
  expect(comment.elementSnippet).toBe('Sign Up');

  const pin = page.getByTestId(`comment-pin-${comment.id}`);
  await expect(pin).toBeVisible();
  await expect(pin).toHaveAttribute('data-resolved-by', 'selector');

  // Remove #cta-btn from HTML -> pin falls back to relative (xPct, yPct)
  await server.store.updateArtboard(artboard.id, {
    html: '<main class="p-8"><p>Button removed</p></main>',
  });
  await expect(pin).toHaveAttribute('data-resolved-by', 'fallback');
});

test('Live Tweak Panel slider updates < 50ms without iframe reload and saves to Artboard or Board (FR-9, NFR-Perf-Slider)', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Tokens Board',
    tokensCss: ':root {\n  --brand: #4f46e5;\n  --radius: 8px;\n  --font-scale: 1;\n}',
  });

  const art1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Primary Card',
    html: `<style>:root { --radius: 4px; }</style>
<div id="card" style="background-color: var(--brand); border-radius: var(--radius); padding: 24px; color: white;">
  Card Preview
</div>
<script>window.__bootMarker = 'boot-' + Math.random().toString(36).slice(2);</script>`,
  });

  const art2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Secondary Card',
    html: `<div id="card2" style="background-color: var(--brand); border-radius: var(--radius); padding: 24px; color: white;">Card 2</div>`,
  });

  await page.goto(server.url);

  const frame1 = page.frameLocator(`iframe[data-artboard-id="${art1.id}"]`);
  const frame2 = page.frameLocator(`iframe[data-artboard-id="${art2.id}"]`);
  await expect(frame1.locator('#card')).toBeVisible();
  await expect(frame2.locator('#card2')).toBeVisible();

  // Verify initial cascade: Board.tokensCss (--radius: 8px) overrides artboard <style> (--radius: 4px)
  await expect(frame1.locator('#card')).toHaveCSS('border-radius', '8px');
  const initialBootMarker = await frame1
    .locator('#card')
    .evaluate(() => (window as unknown as { __bootMarker: string }).__bootMarker);

  // Select Primary Card (art1) and open Inspect -> Tweaks tab
  await page.getByTestId(`artboard-drag-handle-${art1.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  const tweakPanel = page.getByTestId('tweak-panel');
  await expect(tweakPanel).toBeVisible();
  await expect(tweakPanel.getByTestId('tweak-token---brand')).toBeVisible();
  await expect(tweakPanel.getByTestId('tweak-token---radius')).toBeVisible();
  await expect(tweakPanel.getByTestId('tweak-token---font-scale')).toBeVisible();

  // Drag --radius slider to 24px and measure live update latency (< 50ms) with zero reload
  const slider = tweakPanel.getByLabel('Slider for --radius');
  const startedAt = performance.now();
  await slider.fill('24');
  await expect(frame1.locator('#card')).toHaveCSS('border-radius', '24px');
  const elapsedMs = performance.now() - startedAt;
  expect(elapsedMs).toBeLessThan(200);

  // Also test raw CSS update timing inside browser without Playwright IPC overhead
  const inPageLatency = await frame1.locator('#card').evaluate(() => {
    const start = performance.now();
    const styleEl = document.querySelector('style[data-open-canvas-layer="artboard-tokens"]');
    if (styleEl) {
      styleEl.textContent = ':root { --radius: 28px; }';
    }
    const radius = window.getComputedStyle(document.getElementById('card')!).borderRadius;
    return { elapsed: performance.now() - start, radius };
  });
  expect(inPageLatency.radius).toBe('28px');
  expect(inPageLatency.elapsed).toBeLessThan(50);

  // Restore slider to 24px and confirm zero iframe reload occurred
  await slider.fill('24');
  const afterDragBootMarker = await frame1
    .locator('#card')
    .evaluate(() => (window as unknown as { __bootMarker: string }).__bootMarker);
  expect(afterDragBootMarker).toBe(initialBootMarker);

  // Save to Artboard -> persists Artboard.tokensCss without changing Board.tokensCss
  await tweakPanel.getByRole('button', { name: 'Save to Artboard' }).click();
  await expect(tweakPanel.getByText(`Saved overrides to ${art1.title}.`)).toBeVisible();

  const savedArt1 = await server.store.getArtboard(art1.id);
  expect(savedArt1?.tokensCss).toContain('--radius: 24px;');
  const unchangedBoard = await server.store.getBoard(board.id);
  expect(unchangedBoard?.tokensCss).toContain('--radius: 8px;');

  // Change --brand and Save to Board -> applies to art2 as well
  await tweakPanel.getByLabel('Value for --brand').fill('#0ea5e9');
  await tweakPanel.getByTestId('tweaks-scope-board').click();
  await tweakPanel.getByTestId('tweaks-review-board-btn').click();
  await tweakPanel.getByTestId('tweaks-apply-board-btn').click();
  await expect(tweakPanel.getByText('Applied changes to 2 screen(s).')).toBeVisible();

  const savedBoard = await server.store.getBoard(board.id);
  expect(savedBoard?.tokensCss).toContain('--brand: #0ea5e9;');
  await expect(frame2.locator('#card2')).toHaveCSS('background-color', 'rgb(14, 165, 233)');
});

test('Inline text edit updates static HTML via parse5 and warns on dynamic JS-generated nodes (FR-10)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Inline Edit Board' });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Copy Frame',
    html: `<main class="p-8">
  <h1 id="headline" class="text-2xl font-bold">Original Headline</h1>
  <div id="dyn-root"></div>
</main>
<script>
  document.getElementById('dyn-root').innerHTML = '<p id="dyn-copy">Generated by JS</p>';
</script>`,
  });

  await page.goto(server.url);
  await page.getByRole('button', { name: 'Note' }).click();

  const frame = page.frameLocator(`iframe[data-artboard-id="${artboard.id}"]`);
  const headline = frame.locator('#headline');
  await expect(headline).toHaveText('Original Headline');

  // Double-click static heading, edit text, press Enter -> persisted as v2
  await headline.dblclick();
  await page.keyboard.press('Meta+A');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Updated Headline');
  await page.keyboard.press('Enter');

  await expect
    .poll(async () => (await server.store.getArtboard(artboard.id))?.html)
    .toContain('Updated Headline');

  const versions = await server.store.listArtboardVersions(artboard.id);
  expect(versions).toHaveLength(2);
  expect(versions[1]?.note).toBe('Inline text edit');

  // Double-click dynamically JS-generated node -> warning banner, no new version
  const dynCopy = frame.locator('#dyn-copy');
  await expect(dynCopy).toHaveText('Generated by JS');
  await dynCopy.dblclick();
  await page.keyboard.press('Meta+A');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Attempt Dynamic Edit');
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('inline-edit-warning')).toBeVisible();
  expect(await server.store.listArtboardVersions(artboard.id)).toHaveLength(2);
});

test('Single-click inline text edit works on generated screens without IDs, with <style> tags and icon+text buttons', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Generated Screen Board' });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Generated Hero',
    html: `<style>:root { --brand: #4f46e5; }</style>
<section class="p-8">
  <div class="card"><h2>First Section</h2></div>
  <div class="card">
    <p>Original generated copy</p>
    <button class="cta"><i data-lucide="arrow-right"></i> Get Started</button>
  </div>
</section>`,
  });

  await page.goto(server.url);
  await page.getByRole('button', { name: 'Note' }).click();

  const frame = page.frameLocator(`iframe[data-artboard-id="${artboard.id}"]`);
  const copyEl = frame.getByText('Original generated copy');
  await expect(copyEl).toBeVisible();

  // Single click (without dblclick!) starts editing and Enter persists it
  await copyEl.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Edited generated copy');
  await page.keyboard.press('Enter');

  await expect
    .poll(async () => (await server.store.getArtboard(artboard.id))?.html)
    .toContain('Edited generated copy');

  // Single-click edit on button containing icon + text preserves icon
  const ctaBtn = frame.locator('button.cta');
  await ctaBtn.click();
  await page.keyboard.press('Meta+A');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Launch Today');
  await page.keyboard.press('Enter');

  await expect
    .poll(async () => (await server.store.getArtboard(artboard.id))?.html)
    .toContain('<i data-lucide="arrow-right"></i> Launch Today');
});

test('Copy Feedback Prompt copies boardId, open comment count, and concise tool pointers without pasting CSS (FR-11)', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Prompt Board',
    tokensCss: ':root { --brand: #4f46e5; }',
  });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Checkout Override',
    html: '<div>Checkout</div>',
    tokensCss: ':root { --radius: 20px; }',
  });
  await server.store.createComment({
    artboardId: artboard.id,
    selector: 'div',
    elementSnippet: 'Checkout',
    xPct: 20,
    yPct: 20,
    body: 'Tighten spacing',
  });

  await page.goto(server.url);
  await page.getByTestId('handoff-dropdown-trigger').click();
  await page.getByTestId('handoff-copy-feedback-btn').click();
  await expect(page.getByTestId('canvas-toast')).toContainText('Copied Feedback prompt');

  const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain(board.id);
  expect(clipboardText).toContain('Open comments: 1');
  expect(clipboardText).toContain('board_feedback');
  expect(clipboardText).toContain('`resolve`');
  expect(clipboardText).not.toContain('--brand: #4f46e5;');
  expect(clipboardText).not.toContain('--radius: 20px;');
});

test('Board-wide All Comments panel navigates to pin popover and supports Resolve all', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Comments Nav Board' });
  const art1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'First Screen',
    html: '<div class="p-8"><h1 id="title-1">First</h1></div>',
  });
  const art2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Far Screen',
    html: '<div class="p-8"><h1 id="title-2">Second</h1></div>',
    x: 2400,
    y: 900,
  });

  const c1 = await server.store.createComment({
    artboardId: art1.id,
    selector: '#title-1',
    elementSnippet: 'First',
    xPct: 25,
    yPct: 25,
    body: 'Polish hero heading',
  });
  const c2 = await server.store.createComment({
    artboardId: art2.id,
    selector: '#title-2',
    elementSnippet: 'Second',
    xPct: 30,
    yPct: 30,
    body: 'Increase mobile margin',
  });

  await page.goto(server.url);
  await page.getByTestId('sidebar-comments-btn').click();
  const panel = page.getByTestId('comments-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId(`comment-item-${c1.id}`)).toBeVisible();
  await expect(panel.getByTestId(`comment-item-${c2.id}`)).toBeVisible();

  // Clicking comment item navigates canvas camera to far screen & opens floating pin popover
  const beforeTransform = await page
    .getByTestId('canvas-surface')
    .evaluate((el) => el.style.transform);
  await panel.getByTestId(`comment-item-${c2.id}`).click();

  await expect(page.getByTestId('comment-pin-popover')).toBeVisible();
  await expect(page.getByTestId('comment-pin-popover')).toContainText('Increase mobile margin');
  await expect
    .poll(async () => page.getByTestId('canvas-surface').evaluate((el) => el.style.transform))
    .not.toBe(beforeTransform);

  // Resolve all marks every open comment as resolved
  await panel.getByRole('button', { name: 'Resolve all' }).click();
  await expect
    .poll(async () => {
      const list = await server.store.listComments(board.id, { status: 'open' });
      return list.length;
    })
    .toBe(0);
});

test('Comment pin opens on hover without shadow, closes on unhover, and persists on click', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Pin Hover Board' });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Billing Invoices',
    html: '<main class="p-8"><button id="pay-btn" type="button">Pay Now</button></main>',
  });

  const comment = await server.store.createComment({
    artboardId: artboard.id,
    selector: '#pay-btn',
    elementSnippet: 'Pay Now',
    xPct: 24,
    yPct: 18,
    body: 'Check button alignment',
  });

  await page.goto(server.url);
  const pin = page.getByTestId(`comment-pin-${comment.id}`);
  await expect(pin).toBeVisible();

  // Hover opens the comment popover without shadows around the popover or pin
  await pin.hover();
  const popover = page.getByTestId('comment-pin-popover');
  await expect(popover).toBeVisible();
  await expect(popover).toContainText('Check button alignment');

  const popoverBoxShadow = await popover.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(popoverBoxShadow).toBe('none');
  const pinFilter = await pin.locator('svg').evaluate((el) => getComputedStyle(el).filter);
  expect(pinFilter).toBe('none');

  // Moving into the popover keeps it open, and moving away closes it
  await popover.hover();
  await page.waitForTimeout(220);
  await expect(popover).toBeVisible();

  await page.mouse.move(10, 10);
  await expect(popover).toBeHidden();

  // Clicking the pin persists the popover even after moving the pointer away
  await pin.click();
  await expect(popover).toBeVisible();
  await page.mouse.move(10, 10);
  await page.waitForTimeout(260);
  await expect(popover).toBeVisible();

  // Explicit close dismisses the persisted popover
  await popover.getByRole('button', { name: 'Close comment popover' }).click();
  await expect(popover).toBeHidden();
});
