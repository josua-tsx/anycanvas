import { expect, test } from '@playwright/test';
import type { CanvasServerHandle } from '../../src/server/server.js';
import { startTestCanvasServer, suppressQuickTour } from './helpers.js';

let server: CanvasServerHandle;
let cleanup: () => Promise<void>;

test.beforeEach(async () => {
  const started = await startTestCanvasServer('oc-v51-track-d-');
  server = started.server;
  cleanup = started.cleanup;
});

test.afterEach(async () => {
  await cleanup();
});

test('AC-1 to AC-4: Split Handoff 1-tap copy, dropdown actions, Dev Inspect, and clipboard rejection fallback', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const board = await server.store.createBoard({ name: 'Track D Board' });
  const a1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Account',
    html: '<main><h1>Account</h1></main>',
  });
  await server.store.createComment({
    artboardId: a1.id,
    selector: 'h1',
    elementSnippet: 'Account',
    xPct: 30,
    yPct: 30,
    body: 'Check button alignment',
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Track D Board');

  // AC-1: Primary half copies Implement prompt directly with toast & zero modal
  await page.getByTestId('handoff-primary-cta').click();
  await expect(page.getByTestId('canvas-toast')).toContainText('Copied Implement Prompt');
  await expect(page.getByTestId('dev-inspect-overlay')).toHaveCount(0);
  const clip1 = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip1).toContain(board.id);

  // AC-2: Dropdown shows Feedback count and Dev Inspect
  await page.getByTestId('handoff-dropdown-trigger').click();
  const menu = page.getByTestId('handoff-dropdown-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('handoff-copy-feedback-btn')).toContainText('1 open');
  await menu.getByTestId('handoff-copy-feedback-btn').click();
  await expect(menu).toHaveCount(0);
  const clip2 = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip2).toContain('get_board_feedback');

  // AC-4: Dev Inspect opens focused DevInspectOverlay
  await page.getByTestId('handoff-dropdown-trigger').click();
  await menu.getByTestId('handoff-dev-inspect-btn').click();
  await expect(page.getByTestId('dev-inspect-overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dev-inspect-overlay')).toHaveCount(0);

  // AC-3: Clipboard rejection surfaces selectable fallback textarea in dropdown & error toast on selection copy
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () => Promise.reject(new Error('Clipboard blocked')),
      },
    });
  });

  await page.getByTestId('handoff-primary-cta').click();
  await expect(page.getByTestId('handoff-clipboard-fallback')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('handoff-dropdown-menu')).toHaveCount(0);

  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  await page.getByTestId('selection-more-btn').click();
  await page.getByTestId('more-action-handoff').click();
  await expect(page.getByTestId('canvas-toast')).toContainText('Copy failed');
});

test('AC-5 & AC-6: Interactive Demo launches from ? menu and Workspace Home above overlay without mutating prefs', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Demo Launch Board' });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Home',
    html: '<main><h1>Home</h1></main>',
  });

  await suppressQuickTour(page);
  await page.goto(`${server.url}/boards/${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Demo Launch Board');

  // ? -> Interactive Demo
  await page.getByTestId('dock-help-trigger').click();
  await page.getByTestId('help-interactive-demo-btn').click();
  await expect(page.getByTestId('try-first-onboarding')).toBeVisible();
  await page.getByTestId('try-first-skip-btn').click();
  await expect(page.getByTestId('try-first-onboarding')).toHaveCount(0);

  // Workspace Home (/boards) -> Interactive Demo at z-[80] above z-[72]
  await page.getByTestId('open-workspace-home-btn').click();
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
  await page.getByTestId('workspace-home-try-demo-btn').click();
  await expect(page.getByTestId('try-first-onboarding')).toBeVisible();

  // Escape closes only TryFirstOnboarding, keeping Workspace Home open
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('try-first-onboarding')).toHaveCount(0);
  await expect(page.getByTestId('workspace-home-overlay')).toBeVisible();
});
