import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

export async function suppressQuickTour(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem('open-canvas:ui-prefs', JSON.stringify({ hasSeenQuickTour: true }));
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
