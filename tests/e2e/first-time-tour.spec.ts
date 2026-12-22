import { expect, test } from '@playwright/test';
import {
  blockExternalNetwork,
  startTestCanvasServer,
  suppressQuickTour,
  trackPageErrors,
} from './helpers.js';

test.describe('First-Time Tour (AC-9)', () => {
  test('never collides with empty-board launchpad, traverses 4 steps, persists dismiss, and replays from HelpFeedbackModal', async ({
    page,
  }) => {
    const { server, cleanup } = await startTestCanvasServer('oc-tour-');
    const pageErrors = trackPageErrors(page);

    try {
      await blockExternalNetwork(page, server.url);
      await page.goto(server.url);
      await expect(page.getByTestId('dock-help-trigger')).toBeVisible();

      // Empty board: tour must NOT appear over Connect Agent launchpad.
      await expect(page.getByTestId('first-time-tour')).toHaveCount(0);

      // Seed a board with 1 screen so the board becomes non-empty.
      const board = await server.store.createBoard({ name: 'Tour Test Board' });
      await server.store.createArtboard({
        boardId: board.id,
        title: 'Welcome Screen',
        width: 1280,
        height: 800,
        html: '<main class="p-8"><h1>Hello Tour</h1></main>',
      });

      await page.goto(`${server.url}/boards/${board.id}`);
      const tour = page.getByTestId('first-time-tour');
      await expect(tour).toBeVisible();

      // Step 1
      await expect(page.getByTestId('first-time-tour-step-counter')).toHaveText('Step 1 of 4');
      await expect(page.getByTestId('first-time-tour-title')).toHaveText('Pages & Sections');

      // Step 2
      await page.getByTestId('first-time-tour-next-btn').click();
      await expect(page.getByTestId('first-time-tour-step-counter')).toHaveText('Step 2 of 4');
      await expect(page.getByTestId('first-time-tour-title')).toHaveText('Select vs. Interact');

      // Back to Step 1
      await page.getByTestId('first-time-tour-back-btn').click();
      await expect(page.getByTestId('first-time-tour-step-counter')).toHaveText('Step 1 of 4');

      // Traverse to Step 4
      await page.getByTestId('first-time-tour-next-btn').click();
      await page.getByTestId('first-time-tour-next-btn').click();
      await expect(page.getByTestId('first-time-tour-title')).toHaveText('Flows & Prototype');
      await page.getByTestId('first-time-tour-next-btn').click();
      await expect(page.getByTestId('first-time-tour-step-counter')).toHaveText('Step 4 of 4');
      await expect(page.getByTestId('first-time-tour-title')).toHaveText('Share & Handoff');
      await expect(page.getByTestId('first-time-tour-next-btn')).toHaveText('Done');

      // Dismiss via Done persists tourCompleted across reload
      await page.getByTestId('first-time-tour-next-btn').click();
      await expect(tour).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId('dock-help-trigger')).toBeVisible();
      await expect(tour).toHaveCount(0);

      const storedAfterDismiss = await page.evaluate(() => {
        return JSON.parse(window.localStorage.getItem('open-canvas:ui-prefs') ?? '{}') as Record<
          string,
          unknown
        >;
      });
      expect(storedAfterDismiss.prefsVersion).toBe(3);
      expect(storedAfterDismiss.tourCompleted).toBe(true);

      // Update unrelated prefs (theme + reduceMotion) before replaying tour
      await page.evaluate(() => {
        const current = JSON.parse(window.localStorage.getItem('open-canvas:ui-prefs') ?? '{}');
        window.localStorage.setItem(
          'open-canvas:ui-prefs',
          JSON.stringify({ ...current, theme: 'light', reduceMotion: true }),
        );
      });
      await page.reload();
      await expect(page.getByTestId('dock-help-trigger')).toBeVisible();

      // Open Help & Feedback modal and click Replay tour
      await page.getByTestId('sidebar-help-feedback-btn').click();
      await expect(page.getByTestId('help-feedback-modal')).toBeVisible();
      await page.getByTestId('help-feedback-replay-tour-btn').click();

      await expect(page.getByTestId('help-feedback-modal')).toHaveCount(0);
      await expect(tour).toBeVisible();
      await expect(page.getByTestId('first-time-tour-step-counter')).toHaveText('Step 1 of 4');

      // Unrelated preferences remain untouched
      const storedAfterReplay = await page.evaluate(() => {
        return JSON.parse(window.localStorage.getItem('open-canvas:ui-prefs') ?? '{}') as Record<
          string,
          unknown
        >;
      });
      expect(storedAfterReplay.theme).toBe('light');
      expect(storedAfterReplay.reduceMotion).toBe(true);

      // Skip dismisses in 1 click
      await page.getByTestId('first-time-tour-skip-btn').click();
      await expect(tour).toHaveCount(0);

      pageErrors.assertNoErrors();
    } finally {
      await cleanup();
    }
  });

  test('suppressQuickTour merges tourCompleted without clobbering theme or reduceMotion on reload', async ({
    page,
  }) => {
    const { server, cleanup } = await startTestCanvasServer('oc-tour-suppress-');
    try {
      await blockExternalNetwork(page, server.url);
      await suppressQuickTour(page);
      await page.goto(server.url);
      await expect(page.getByTestId('dock-help-trigger')).toBeVisible();

      await page.evaluate(() => {
        window.localStorage.setItem(
          'open-canvas:ui-prefs',
          JSON.stringify({ prefsVersion: 3, theme: 'light', reduceMotion: true }),
        );
      });

      await page.reload();
      await expect(page.getByTestId('dock-help-trigger')).toBeVisible();
      await expect(page.getByTestId('first-time-tour')).toHaveCount(0);

      const prefs = await page.evaluate(() => {
        return JSON.parse(window.localStorage.getItem('open-canvas:ui-prefs') ?? '{}') as Record<
          string,
          unknown
        >;
      });
      expect(prefs.theme).toBe('light');
      expect(prefs.reduceMotion).toBe(true);
      expect(prefs.tourCompleted).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
