import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startCanvasServer } from '../../src/server/server.js';
import { listSupportFeedbackReports } from '../../src/server/support-feedback-store.js';
import { suppressQuickTour } from './helpers.js';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

test.describe('Help & Feedback modal and 4-tab Launchpad (AC-2, AC-3, AC-4, AC-7)', () => {
  test('switches all 4 Launchpad tabs and submits feedback with mailto link in local mode', async ({
    page,
  }) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-feedback-'));
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'canvas.db'),
      env: {
        OPEN_CANVAS_MODE: 'local',
        OPEN_CANVAS_SUPPORT_EMAIL: 'support@anycanvas.cloud',
      },
    });

    try {
      await suppressQuickTour(page);
      await page.goto(server.url);
      await expect(page.getByTestId('empty-board-prompt-stage')).toBeVisible();

      // Switch through all 4 Launchpad tabs
      await expect(page.getByTestId('empty-stage-tab-antigravity')).toBeVisible();
      await page.getByTestId('empty-stage-tab-grok-build').click();
      await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText('"anycanvas"');

      await page.getByTestId('empty-stage-tab-claude').click();
      await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText('anycanvas');

      await page.getByTestId('empty-stage-tab-codex').click();
      await expect(page.getByTestId('empty-stage-mcp-snippet')).toContainText(
        '[mcp_servers.anycanvas]',
      );

      // Open Help & Feedback from Studio sidebar footer
      await page.getByTestId('sidebar-help-feedback-btn').click();
      await expect(page.getByTestId('help-feedback-modal')).toBeVisible();

      // Mailto footer visible when OPEN_CANVAS_SUPPORT_EMAIL is set
      const mailto = page.getByTestId('help-feedback-mailto-link');
      await expect(mailto).toBeVisible();
      await expect(mailto).toHaveAttribute('href', 'mailto:support@anycanvas.cloud');

      // Empty message validation shows inline error
      await page.getByTestId('help-feedback-submit-btn').click();
      await expect(page.getByTestId('help-feedback-error')).toBeVisible();

      // Submit valid bug report with PNG screenshot
      await page.getByTestId('help-feedback-category-bug').click();
      await page
        .getByTestId('help-feedback-message-input')
        .fill('Local studio E2E feedback report with screenshot');
      await page.getByTestId('help-feedback-file-input').setInputFiles({
        name: 'bug.png',
        mimeType: 'image/png',
        buffer: PNG_BYTES,
      });
      await expect(page.getByTestId('help-feedback-screenshot-preview')).toContainText('bug.png');

      await page.getByTestId('help-feedback-submit-btn').click();
      await expect(page.getByTestId('help-feedback-confirmation')).toBeVisible();
      await page.getByTestId('help-feedback-done-btn').click();
      await expect(page.getByTestId('help-feedback-modal')).toBeHidden();

      // Verify persistence in local SQLite
      const stored = listSupportFeedbackReports(server.authStore.getDatabase());
      expect(stored.total).toBe(1);
      expect(stored.reports[0]?.category).toBe('bug');
      expect(stored.reports[0]?.hasScreenshot).toBe(true);
      expect(stored.reports[0]?.userEmail).toBeNull();
    } finally {
      await server.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('omits mailto footer cleanly when OPEN_CANVAS_SUPPORT_EMAIL is unset', async ({ page }) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'oc-e2e-feedback-nomail-'));
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'canvas.db'),
      env: {
        OPEN_CANVAS_MODE: 'local',
      },
    });

    try {
      await suppressQuickTour(page);
      await page.goto(server.url);
      await expect(page.getByTestId('empty-board-prompt-stage')).toBeVisible();

      await page.getByTestId('sidebar-help-feedback-btn').click();
      await expect(page.getByTestId('help-feedback-modal')).toBeVisible();
      await expect(page.getByTestId('help-feedback-email-footer')).toBeHidden();
    } finally {
      await server.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
