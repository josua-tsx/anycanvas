import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { TweakControl } from '../../src/shared/types.js';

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
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-e2e-tcc-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });
});

test.afterEach(async () => {
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
});

test('AC-1 & AC-2: Custom tweakControls group/dedupe, live <50ms preview without reload, Save/Reset/Undo, and /export.html parity', async ({
  page,
}) => {
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (
      url.startsWith('http://127.0.0.1:') ||
      url.startsWith('http://localhost:') ||
      url.startsWith('data:') ||
      url.startsWith('blob:') ||
      url === 'about:blank'
    ) {
      return route.continue();
    }
    return route.abort();
  });

  const board = await server.store.createBoard({
    name: 'Custom Tweaks E2E',
    tokensCss: ':root { --unowned-gap: 10px; --accent: #3b82f6; }',
  });

  const controls: TweakControl[] = [
    {
      id: 'card-pad',
      label: 'Card Padding',
      group: 'Spacing',
      kind: 'slider',
      target: { type: 'css-var', name: '--card-pad' },
      min: 8,
      max: 48,
      step: 4,
      unit: 'px',
      value: '16px',
      defaultValue: '16px',
    },
    {
      id: 'accent',
      label: 'Accent Color',
      group: 'Theme',
      kind: 'color',
      target: { type: 'css-var', name: '--accent' },
      value: '#3b82f6',
      defaultValue: '#3b82f6',
    },
    {
      id: 'density',
      label: 'Density',
      group: 'Layout',
      kind: 'select',
      target: { type: 'data-attr', name: 'data-density' },
      options: [
        { label: 'Comfortable', value: 'comfortable' },
        { label: 'Compact', value: 'compact' },
      ],
      value: 'comfortable',
      defaultValue: 'comfortable',
    },
    {
      id: 'dark-mode',
      label: 'Dark Mode',
      group: 'Theme',
      kind: 'toggle',
      target: { type: 'data-attr', name: 'data-theme' },
      onValue: 'dark',
      offValue: 'light',
      value: 'light',
      defaultValue: 'light',
    },
  ];

  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Tweak Screen',
    tokensCss: ':root { --unowned-gap: 14px; }',
    tweakControls: controls,
    html: `
      <style>
        :root { --card-pad: 12px; }
        :root[data-theme="dark"] #card { background-color: rgb(15, 23, 42); color: rgb(248, 250, 252); }
        #card {
          padding: var(--card-pad);
          border-color: var(--accent);
          border-width: 2px;
          border-style: solid;
          background-color: rgb(255, 255, 255);
          color: rgb(17, 24, 39);
        }
      </style>
      <main>
        <div id="card">Live Tweak Card</div>
      </main>
      <script>window.__tweakBootMarker = 'alive-' + Math.random().toString(36).slice(2);</script>
    `,
  });

  await page.goto(server.url);

  const frame = page.frameLocator(`iframe[data-artboard-id="${art.id}"]`);
  await expect(frame.locator('#card')).toBeVisible();
  await expect(frame.locator('#card')).toHaveCSS('padding-top', '16px');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(frame.locator('html')).toHaveAttribute('data-density', 'comfortable');

  const initialMarker = await frame
    .locator('#card')
    .evaluate(() => (window as unknown as { __tweakBootMarker: string }).__tweakBootMarker);

  // Select artboard & open Inspect -> Tweaks tab
  await page.getByTestId(`artboard-drag-handle-${art.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  const tweakPanel = page.getByTestId('tweak-panel');
  await expect(tweakPanel).toBeVisible();

  // Custom controls render grouped above deduplicated auto-detected tokens (excluding --card-pad & --accent)
  const customSection = tweakPanel.getByTestId('custom-tweaks-section');
  await expect(customSection).toBeVisible();
  await expect(customSection.getByTestId('tweak-control-card-pad')).toBeVisible();
  await expect(customSection.getByTestId('tweak-control-accent')).toBeVisible();
  await expect(customSection.getByTestId('tweak-control-density')).toBeVisible();
  await expect(customSection.getByTestId('tweak-control-dark-mode')).toBeVisible();

  const autoSection = tweakPanel.getByTestId('auto-tokens-section');
  await expect(autoSection).toBeVisible();
  await expect(autoSection.getByTestId('tweak-token---unowned-gap')).toBeVisible();
  await expect(autoSection.getByTestId('tweak-token---card-pad')).toHaveCount(0);
  await expect(autoSection.getByTestId('tweak-token---accent')).toHaveCount(0);

  // Toggling data-attr alone keeps Review board changes disabled
  const saveArtboardBtn = tweakPanel.getByRole('button', { name: 'Save to Artboard' });
  const resetBtn = tweakPanel.getByTestId('tweak-reset-defaults');

  await expect(saveArtboardBtn).toBeDisabled();
  await expect(resetBtn).toBeDisabled();

  await customSection.getByRole('switch', { name: 'Dark Mode' }).click();
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(frame.locator('#card')).toHaveCSS('background-color', 'rgb(15, 23, 42)');
  await expect(saveArtboardBtn).toBeEnabled();
  await expect(resetBtn).toBeEnabled();

  await tweakPanel.getByTestId('tweaks-scope-board').click();
  const reviewBoardBtn = tweakPanel.getByTestId('tweaks-review-board-btn');
  await expect(reviewBoardBtn).toBeDisabled();
  await tweakPanel.getByTestId('tweaks-scope-artboard').click();

  // Adjust slider and verify live preview without iframe reload
  await customSection.getByRole('slider', { name: 'Card Padding' }).fill('32');
  await expect(frame.locator('#card')).toHaveCSS('padding-top', '32px');
  await tweakPanel.getByTestId('tweaks-scope-board').click();
  await expect(reviewBoardBtn).toBeEnabled();
  await tweakPanel.getByTestId('tweaks-scope-artboard').click();

  const markerAfterDraft = await frame
    .locator('#card')
    .evaluate(() => (window as unknown as { __tweakBootMarker: string }).__tweakBootMarker);
  expect(markerAfterDraft).toBe(initialMarker);

  // Reset to Defaults on live-only draft triggers ZERO PATCH requests
  let patchCount = 0;
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().includes(`/api/artboards/${art.id}`)) {
      patchCount += 1;
    }
  });
  await resetBtn.click();
  expect(patchCount).toBe(0);
  await expect(frame.locator('#card')).toHaveCSS('padding-top', '16px');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(resetBtn).toBeDisabled();

  // Apply changes and Save to Artboard (no new ArtboardVersion created)
  await customSection.getByRole('switch', { name: 'Dark Mode' }).click();
  await customSection.getByLabel('Density').selectOption('compact');
  await customSection.getByRole('slider', { name: 'Card Padding' }).fill('36');
  await saveArtboardBtn.click();
  await expect(tweakPanel.getByText(`Saved overrides to ${art.title}.`)).toBeVisible();
  expect(await server.store.listArtboardVersions(art.id)).toHaveLength(1);

  // Reload persistence & /export.html parity
  await page.reload();
  await expect(frame.locator('#card')).toHaveCSS('padding-top', '36px');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(frame.locator('html')).toHaveAttribute('data-density', 'compact');

  const exportRes = await page.request.get(`${server.url}/api/artboards/${art.id}/export.html`);
  expect(exportRes.status()).toBe(200);
  const exportHtml = await exportRes.text();
  expect(exportHtml).toContain('data-theme="dark"');
  expect(exportHtml).toContain('data-density="compact"');
  expect(exportHtml).toContain('--card-pad: 36px;');

  // Re-open Tweaks tab and test Reset to Defaults on persisted non-default tweaks (preserves --unowned-gap)
  await page.getByTestId(`artboard-drag-handle-${art.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await expect(tweakPanel).toBeVisible();
  await expect(resetBtn).toBeEnabled();
  await resetBtn.click();
  await expect(tweakPanel.getByText(`Reset tweaks to defaults on ${art.title}.`)).toBeVisible();
  await expect(frame.locator('#card')).toHaveCSS('padding-top', '16px');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(frame.locator('html')).toHaveAttribute('data-density', 'comfortable');

  const afterResetArt = await server.store.getArtboard(art.id);
  expect(afterResetArt?.tokensCss).toContain('--unowned-gap: 14px');

  // Undo (Meta+z) & Redo (Meta+Shift+z) restore and re-reset tweaks cleanly
  const undoKey = process.platform === 'darwin' ? 'Meta+z' : 'Control+z';
  const redoKey = process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+y';
  await page.getByRole('button', { name: 'Close Inspector' }).click();
  await page.locator('main').click({ position: { x: 280, y: 80 } });
  await page.keyboard.press(undoKey);
  await expect(frame.locator('#card')).toHaveCSS('padding-top', '36px');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.keyboard.press(redoKey);
  await expect(frame.locator('#card')).toHaveCSS('padding-top', '16px');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('AC-5: Single View 3-Up renders Desktop/Tablet/Mobile simultaneously with tweaks and arrow navigation', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Single View 3-Up Board',
    tokensCss: ':root { --surface: rgb(15, 23, 42); }',
  });

  const art1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Hero',
    tweakControls: [
      {
        id: 'theme',
        label: 'Theme',
        kind: 'toggle',
        target: { type: 'data-attr', name: 'data-theme' },
        onValue: 'dark',
        offValue: 'light',
        value: 'dark',
        defaultValue: 'light',
      },
    ],
    html: `<style>
      :root[data-theme="dark"] main { background-color: var(--surface); color: rgb(248, 250, 252); }
      main { background-color: rgb(255, 255, 255); color: rgb(15, 23, 42); }
    </style><main id="screen-1">Landing Screen</main>`,
  });

  await new Promise((resolve) => setTimeout(resolve, 10));

  const art2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Checkout Flow',
    html: '<main id="screen-2">Checkout Screen</main>',
  });

  await page.goto(server.url);
  await page.getByTestId(`artboard-drag-handle-${art1.id}`).click();
  await page
    .getByTestId('selection-action-bar')
    .getByRole('button', { name: 'Selection Single View' })
    .click();

  const modal = page.getByTestId('single-view-modal');
  await expect(modal).toBeVisible();
  await modal.getByTestId('single-view-mode-three-up').click();

  const threeUp = modal.getByTestId('single-view-three-up');
  await expect(threeUp).toBeVisible();

  const desktopFrame = threeUp.locator('iframe[data-three-up-viewport="desktop"]');
  const tabletFrame = threeUp.locator('iframe[data-three-up-viewport="tablet"]');
  const mobileFrame = threeUp.locator('iframe[data-three-up-viewport="mobile"]');

  await expect(desktopFrame).toHaveCSS('width', '1280px');
  await expect(tabletFrame).toHaveCSS('width', '768px');
  await expect(mobileFrame).toHaveCSS('width', '390px');

  await expect(
    threeUp.frameLocator('iframe[data-three-up-viewport="desktop"]').locator('html'),
  ).toHaveAttribute('data-theme', 'dark');
  await expect(
    threeUp.frameLocator('iframe[data-three-up-viewport="mobile"]').locator('#screen-1'),
  ).toHaveCSS('background-color', 'rgb(15, 23, 42)');

  // Toggle 100% / Fit scaling
  await modal.getByRole('button', { name: '100%' }).click();
  await expect(desktopFrame).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await modal.getByRole('button', { name: 'Fit' }).click();

  // ArrowRight / ArrowLeft stepping preserves 3-Up mode across artboards
  await page.keyboard.press('ArrowRight');
  await expect(modal.getByRole('heading', { name: art2.title })).toBeVisible();
  await expect(
    threeUp.frameLocator('iframe[data-three-up-viewport="tablet"]').locator('#screen-2'),
  ).toBeVisible();

  await page.keyboard.press('ArrowLeft');
  await expect(modal.getByRole('heading', { name: art1.title })).toBeVisible();
});

test('AC-6: 2-4 Compare grid supports add/remove, viewport + Fit/100%, and 1-click Set as Decided without closing', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Multi Compare Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen 1',
    html: '<div>S1</div>',
  });
  const a2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen 2',
    html: '<div>S2</div>',
  });
  const a3 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen 3',
    html: '<div>S3</div>',
  });
  const a4 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Screen 4',
    html: '<div>S4</div>',
  });

  await page.goto(server.url);
  await page.getByTestId(`artboard-drag-handle-${a1.id}`).click();
  await page.getByTestId(`artboard-drag-handle-${a2.id}`).click({ modifiers: ['Shift'] });
  await page.getByTestId(`artboard-drag-handle-${a3.id}`).click({ modifiers: ['Shift'] });

  await page.getByTestId('selection-action-bar').getByRole('button', { name: 'Compare' }).click();
  const modal = page.getByTestId('compare-modal');
  await expect(modal).toBeVisible();
  await expect(modal.getByRole('heading', { name: 'Compare' })).toBeVisible();
  await expect(modal).toContainText('3 screens');

  // Add 4th screen in-modal
  await modal.getByTestId('compare-add-select').selectOption(a4.id);
  await expect(modal).toContainText('4 screens');
  await expect(modal.getByTestId(`compare-pane-${a4.id}`)).toBeVisible();

  // Remove 1 pane back to 3-Up
  await modal.getByTestId(`compare-remove-${a2.id}`).click();
  await expect(modal).toContainText('3 screens');
  await expect(modal.getByTestId(`compare-pane-${a2.id}`)).toHaveCount(0);

  // Switch shared viewport and Fit / 100%
  await modal.getByTestId('compare-preset-mobile').click();
  await expect(modal.locator(`iframe[data-compare-artboard-id="${a1.id}"]`)).toHaveCSS(
    'width',
    '390px',
  );
  await modal.getByTestId('compare-zoom-100').click();
  await expect(modal.locator(`iframe[data-compare-artboard-id="${a1.id}"]`)).toHaveCSS(
    'transform',
    'matrix(1, 0, 0, 1, 0, 0)',
  );
  await modal.getByTestId('compare-zoom-fit').click();

  // 1-click Set as Decided sets artboard.status = 'decided' without opening DecidedPromoteModal or closing Compare
  const decideBtn = modal.getByTestId(`compare-decide-${a3.id}`);
  await decideBtn.click();
  await expect(decideBtn).toHaveText('Decided');
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('decided-promote-modal')).toHaveCount(0);
  expect((await server.store.getArtboard(a3.id))?.status).toBe('decided');

  // Clicking again clears Decided
  await decideBtn.click();
  await expect(decideBtn).toHaveText('Set as Decided');
  expect((await server.store.getArtboard(a3.id))?.status).toBe('draft');
});

test('AC-7: CodeMirror 6 Code tab live previews, recovers from preview errors via Discard Preview, saves versions, and undoes cleanly', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Code Peek E2E Board' });
  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Code Screen',
    html: '<main><h1 id="heading">Initial Title</h1></main>',
  });

  await page.goto(server.url);
  const frame = page.frameLocator(`iframe[data-artboard-id="${art.id}"]`);
  await expect(frame.locator('#heading')).toHaveText('Initial Title');

  await page.getByTestId(`artboard-drag-handle-${art.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await page.getByTestId('inspect-tab-code').click();
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Fit to screen' }).click();

  const codePanel = page.getByTestId('code-editor-panel');
  await expect(codePanel).toBeVisible();
  await expect(codePanel.locator('.cm-editor')).toBeVisible();
  await expect(codePanel.locator('.cm-lineNumbers')).toBeVisible();

  // Width toggle 336px <-> 560px
  const inspectAside = page.getByTestId('artboard-inspect-panel');
  expect((await inspectAside.boundingBox())?.width).toBe(336);
  await codePanel.getByTestId('code-expand-toggle').click();
  await expect.poll(async () => (await inspectAside.boundingBox())?.width).toBe(560);
  await codePanel.getByTestId('code-expand-toggle').click();
  await expect.poll(async () => (await inspectAside.boundingBox())?.width).toBe(336);

  // Typing inside .cm-content does NOT trigger canvas shortcuts ('h' / 'c') and previews live without DB write
  const cmContent = codePanel.locator('.cm-content');
  const selectAllKey = process.platform === 'darwin' ? 'Meta+a' : 'Control+a';
  await cmContent.click();
  await page.keyboard.press(selectAllKey);
  await page.keyboard.insertText('<main><h1 id="heading">hc Live Preview</h1></main>');
  await expect(frame.locator('#heading')).toHaveText('hc Live Preview');
  await expect(
    page.getByTestId('canvas-bottom-dock').getByRole('button', { name: 'Select', exact: true }),
  ).toHaveAttribute('data-active', 'true');
  expect(await server.store.listArtboardVersions(art.id)).toHaveLength(1);

  // Undoing inside CodeMirror back to saved HTML clears stale live preview
  const undoKey = process.platform === 'darwin' ? 'Meta+z' : 'Control+z';
  await page.keyboard.press(undoKey);
  await expect(frame.locator('#heading')).toHaveText('Initial Title');
  await expect(codePanel.getByTestId('code-save-btn')).toBeDisabled();

  // Throwing inline script in live preview shows Discard Preview and clears error cleanly on click
  await cmContent.click();
  await page.keyboard.press(selectAllKey);
  await page.keyboard.insertText(
    '<main><h1 id="heading">Broken</h1></main><script>throw new Error("Preview boom");</script>',
  );
  const errorBanner = page.getByTestId(`artboard-error-banner-${art.id}`);
  await expect(errorBanner).toBeVisible();
  const errorAction = page.getByTestId(`artboard-error-action-${art.id}`);
  await expect(errorAction).toHaveText('Discard Preview');
  await errorAction.click();
  await expect(errorBanner).toHaveCount(0);
  await expect(frame.locator('#heading')).toHaveText('Initial Title');

  // Valid edit + Save (Cmd+S) creates v2, Cmd+Z undoes to v1, Shift+Cmd+Z redoes to v2, and persists across reload
  await cmContent.click();
  await page.keyboard.press(selectAllKey);
  await page.keyboard.insertText('<main><h1 id="heading">Saved v2</h1></main>');
  await expect(frame.locator('#heading')).toHaveText('Saved v2');
  const saveKey = process.platform === 'darwin' ? 'Meta+s' : 'Control+s';
  await page.keyboard.press(saveKey);
  await expect(codePanel.getByTestId('code-save-btn')).toBeDisabled();
  expect(await server.store.listArtboardVersions(art.id)).toHaveLength(2);

  const redoKey = process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z';
  await page.locator('main').click({ position: { x: 280, y: 80 } });
  await page.keyboard.press(undoKey);
  await expect(frame.locator('#heading')).toHaveText('Initial Title');
  await page.keyboard.press(redoKey);
  await expect(frame.locator('#heading')).toHaveText('Saved v2');

  await page.reload();
  await expect(frame.locator('#heading')).toHaveText('Saved v2');
});

test('AC-8: Code tab enforces 512KB limit and guards dirty drafts from non-HTML /ws updates while surfacing external HTML conflicts', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Code Conflict Board' });
  const art = await server.store.createArtboard({
    boardId: board.id,
    title: 'Conflict Screen',
    html: '<main id="body">Base v1</main>',
  });

  await page.goto(server.url);
  await page.getByTestId(`artboard-drag-handle-${art.id}`).click();
  await page.getByTestId('selection-inspect-btn').click();
  await page.getByTestId('inspect-tab-code').click();
  await page.getByTestId('dock-zoom-trigger').click();
  await page.getByRole('button', { name: 'Fit to screen' }).click();

  const codePanel = page.getByTestId('code-editor-panel');
  const cmContent = codePanel.locator('.cm-content');
  const selectAllKey = process.platform === 'darwin' ? 'Meta+a' : 'Control+a';

  // > 512 KB disables Save and shows limit banner; trimming restores Save
  await cmContent.click();
  await page.keyboard.press(selectAllKey);
  await page.keyboard.insertText(`<main>${'x'.repeat(512 * 1024)}</main>`);
  await expect(codePanel.getByTestId('code-oversized-banner')).toBeVisible();
  await expect(codePanel.getByTestId('code-save-btn')).toBeDisabled();

  await cmContent.click();
  await page.keyboard.press(selectAllKey);
  await page.keyboard.insertText('<main id="body">My Dirty Draft</main>');
  await expect(codePanel.getByTestId('code-oversized-banner')).toHaveCount(0);
  await expect(codePanel.getByTestId('code-save-btn')).toBeEnabled();

  // Non-HTML PATCH (rename) does NOT trigger ExternalConflict
  const renameRes = await page.request.patch(`${server.url}/api/artboards/${art.id}`, {
    headers: { Origin: server.url },
    data: { title: 'Renamed Externally' },
  });
  expect(renameRes.status()).toBe(200);
  await expect(
    page.getByTestId('artboard-inspect-panel').getByText('Renamed Externally'),
  ).toBeVisible();
  await expect(codePanel.getByTestId('code-conflict-banner')).toHaveCount(0);

  // External HTML PATCH triggers ExternalConflict; Keep Mine clears banner and advances baseVersionId
  const ext1Res = await page.request.patch(`${server.url}/api/artboards/${art.id}`, {
    headers: { Origin: server.url },
    data: { html: '<main id="body">External v2</main>' },
  });
  expect(ext1Res.status()).toBe(200);
  await expect(codePanel.getByTestId('code-conflict-banner')).toBeVisible();
  await codePanel.getByTestId('code-conflict-keep').click();
  await expect(codePanel.getByTestId('code-conflict-banner')).toHaveCount(0);
  await expect(cmContent).toContainText('My Dirty Draft');

  // Subsequent non-HTML PATCH still does not re-trigger conflict
  await page.request.patch(`${server.url}/api/artboards/${art.id}`, {
    headers: { Origin: server.url },
    data: { title: 'Renamed Again' },
  });
  await expect(page.getByTestId('artboard-inspect-panel').getByText('Renamed Again')).toBeVisible();
  await expect(codePanel.getByTestId('code-conflict-banner')).toHaveCount(0);

  // Second external HTML PATCH triggers conflict; Reload External syncs cleanly
  await page.request.patch(`${server.url}/api/artboards/${art.id}`, {
    headers: { Origin: server.url },
    data: { html: '<main id="body">External v3</main>' },
  });
  await expect(codePanel.getByTestId('code-conflict-banner')).toBeVisible();
  await codePanel.getByTestId('code-conflict-reload').click();
  await expect(codePanel.getByTestId('code-conflict-banner')).toHaveCount(0);
  await expect(cmContent).toContainText('External v3');

  // Clean buffer auto-syncs immediately on external HTML PATCH
  await page.request.patch(`${server.url}/api/artboards/${art.id}`, {
    headers: { Origin: server.url },
    data: { html: '<main id="body">External v4 Auto</main>' },
  });
  await expect(cmContent).toContainText('External v4 Auto');
  await expect(codePanel.getByTestId('code-conflict-banner')).toHaveCount(0);
});
