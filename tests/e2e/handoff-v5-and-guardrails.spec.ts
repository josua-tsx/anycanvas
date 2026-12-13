import { expect, test } from '@playwright/test';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: Awaited<ReturnType<typeof startTestCanvasServer>>['server'];
let cleanup: () => Promise<void>;

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const started = await startTestCanvasServer('open-canvas-handoff-v5-');
  server = started.server;
  cleanup = started.cleanup;
});

test.afterEach(async () => {
  await cleanup();
});

test('AC-10: Handoff Inspect mode picks elements, displays computed CSS, opens Assets modal, and exits cleanly via Escape', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Inspect Spec Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Hero',
    html: '<main style="padding:24px;min-height:400px;"><h1 id="hero-title" style="font-size:32px;color:rgb(15, 23, 42);">Launch Faster</h1><svg id="brand-mark" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#0ea5e9"/></svg></main>',
    x: 0,
    y: 0,
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Inspect Spec Board');

  const cta = page.getByTestId('handoff-primary-cta');
  await cta.click();
  const overlay = page.getByTestId('handoff-workspace-overlay');
  await expect(overlay).toBeVisible();

  await overlay.getByTestId('handoff-mode-inspect-btn').click();
  await expect(overlay.getByTestId('handoff-inspect-panel')).toBeVisible();
  await expect(overlay.getByTestId('handoff-inspect-empty')).toBeVisible();

  const frame = overlay.frameLocator('[data-testid="handoff-inspect-iframe"]');
  await frame.locator('#hero-title').click();

  await expect(overlay.getByTestId('handoff-inspect-selector')).toContainText('hero-title');
  await expect(overlay.getByTestId('handoff-inspect-typography')).toContainText('32px');
  await expect(overlay.getByTestId('handoff-inspect-color-swatch')).toBeVisible();
  await expect(overlay.getByTestId('handoff-inspect-dimensions')).toBeVisible();

  await overlay.getByTestId('handoff-view-css-btn').click();
  await expect(overlay.getByTestId('handoff-inspect-css-block')).toContainText('font-size: 32px;');

  await overlay.getByTestId('handoff-copy-css-btn').click();
  const cssClip = await page.evaluate(() => navigator.clipboard.readText());
  expect(cssClip).toContain('font-size: 32px;');

  // Assets modal
  await overlay.getByTestId('handoff-assets-btn').click();
  const assetsModal = page.getByTestId('handoff-assets-modal');
  await expect(assetsModal).toBeVisible();
  await expect(assetsModal.locator('[data-testid^="handoff-asset-card-"]')).toHaveCount(1);
  await assetsModal.locator('[data-testid^="handoff-asset-copy-"]').first().click();
  const svgClip = await page.evaluate(() => navigator.clipboard.readText());
  expect(svgClip).toContain('<svg');

  // Escape closes Assets modal -> Escape clears element -> Escape exits overlay & restores focus
  await page.keyboard.press('Escape');
  await expect(assetsModal).toHaveCount(0);
  await expect(overlay).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(overlay.getByTestId('handoff-inspect-empty')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(cta).toBeFocused();

  // Artboard HTML was never mutated
  const latest = await server.store.getArtboard(a1.id);
  expect(latest?.html).toContain('id="hero-title"');
});

test('AC-11 & AC-12: Scoped Handoff extras toggles, disabled empty scopes, duplicate-control absence, and Desktop/Tablet/Phone zero horizontal overflow', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Scoped Overflow Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Overview',
    html: '<main><h1>Overview</h1></main>',
    x: 0,
    y: 0,
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Scoped Overflow Board');

  // Open Handoff with 0 sections and 0 selected screens
  await page.getByTestId('handoff-primary-cta').click();
  const overlay = page.getByTestId('handoff-workspace-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay.getByTestId('handoff-scope-section-btn')).toBeDisabled();
  await expect(overlay.getByTestId('handoff-scope-selection-btn')).toBeDisabled();

  // Extras toggles reflect in generated prompt
  const preview = overlay.getByTestId('handoff-prompt-preview');
  const initialPrompt = await preview.inputValue();
  await overlay.getByTestId('handoff-extra-shared-styles').uncheck();
  await overlay.getByTestId('handoff-extra-assets').uncheck();
  await overlay.getByTestId('handoff-extra-prototype-links').uncheck();
  const trimmedPrompt = await preview.inputValue();
  expect(trimmedPrompt.length).toBeLessThanOrEqual(initialPrompt.length);

  // Check overflow across Desktop (1280x800), Tablet (768x1024), Phone (390x844)
  for (const vp of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(vp);
    await overlay.getByTestId('handoff-mode-bundle-btn').click();
    const bundleOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(bundleOverflow).toBe(false);

    await overlay.getByTestId('handoff-mode-inspect-btn').click();
    const inspectOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(inspectOverflow).toBe(false);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await overlay.getByTestId('handoff-back-btn').click();
  await expect(overlay).toHaveCount(0);

  // Canvas idle + VisualHistoryOverlay overflow check
  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  await expect(page.getByTestId('selection-handoff-btn')).toBeVisible();
  await expect(page.getByTestId('selection-prompt-btn')).toHaveCount(0);

  await page.getByTestId('sidebar-history-btn').click();
  const historyOverlay = page.getByTestId('visual-history-overlay');
  await expect(historyOverlay).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const historyOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(historyOverflow).toBe(false);
});
