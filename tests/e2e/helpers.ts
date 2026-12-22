import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

export async function suppressQuickTour(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      const key = 'open-canvas:ui-prefs';
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        window.localStorage.setItem(key, JSON.stringify({ prefsVersion: 3, tourCompleted: true }));
        return;
      }
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (typeof parsed.tourCompleted !== 'boolean') {
          window.localStorage.setItem(key, JSON.stringify({ ...parsed, tourCompleted: true }));
        }
      } else {
        window.localStorage.setItem(key, JSON.stringify({ prefsVersion: 3, tourCompleted: true }));
      }
    } catch {
      // Ignore storage access errors in restricted contexts.
    }
  });
}

export async function blockExternalNetwork(page: Page, serverUrl: string): Promise<void> {
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(`${serverUrl}/`) || url.startsWith('data:') || url.startsWith('blob:')) {
      return route.continue();
    }
    return route.abort('failed');
  });
}

export function trackPageErrors(page: Page): {
  errors: string[];
  assertNoErrors: () => void;
} {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });
  return {
    errors,
    assertNoErrors: () => {
      expect(errors).toEqual([]);
    },
  };
}

export async function reloadAndWaitForApp(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId('dock-help-trigger')).toBeVisible();
}

export async function startTestCanvasServer(prefix: string): Promise<{
  server: CanvasServerHandle;
  tempDir: string;
  cleanup: () => Promise<void>;
}> {
  const tempDir = mkdtempSync(join(tmpdir(), prefix));
  const server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });
  return {
    server,
    tempDir,
    cleanup: async () => {
      await server.close();
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}
