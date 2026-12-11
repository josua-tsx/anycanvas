import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Board, BoardNote } from '../../src/shared/types.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page }) => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-spec-c-e2e-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
  });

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

test('AC-5 & AC-6: First-visit Quick Tour 4-step navigation, persistence, ? -> Quick Tour reopen, and First-Visit Mode Tips', async ({
  page,
}) => {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Tour Board' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  await page.goto(`${server.url}/#board=${board.id}`);
  const tour = page.getByTestId('quick-tour-modal');
  await expect(tour).toBeVisible();
  await expect(page.getByTestId('tour-scene-0')).toBeVisible();

  // Step through all 4 scenes
  await page.getByTestId('quick-tour-next-btn').click();
  await expect(page.getByTestId('tour-scene-1')).toBeVisible();
  await page.getByTestId('quick-tour-dot-3').click();
  await expect(page.getByTestId('tour-scene-3')).toBeVisible();
  await page.getByTestId('quick-tour-next-btn').click(); // Start designing
  await expect(tour).toHaveCount(0);

  // Reload -> Quick Tour stays dismissed
  await page.reload();
  await expect(page.getByTestId('dock-help-trigger')).toBeVisible();
  await expect(page.getByTestId('quick-tour-modal')).toHaveCount(0);

  // First entry into Flow (F) shows Flow Tip pill above dock; Got it persists
  await page.keyboard.press('f');
  const tip = page.getByTestId('first-visit-mode-tip');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveAttribute('data-mode', 'flow');
  await page.getByTestId('first-visit-tip-dismiss-btn').click();
  await expect(tip).toHaveCount(0);

  // Re-entering Flow (F) does not show Flow Tip again
  await page.keyboard.press('v');
  await page.keyboard.press('f');
  await expect(page.getByTestId('first-visit-mode-tip')).toHaveCount(0);

  // Re-open Quick Tour via ? -> Quick Tour
  await page.getByTestId('dock-help-trigger').click();
  await page.getByTestId('help-quick-tour-btn').click();
  await expect(page.getByTestId('quick-tour-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('quick-tour-modal')).toHaveCount(0);
});

test('AC-1 & AC-4: Note (N) create, swatch, resize W x H px, reload persistence, Undo, and 1280x720 Agent Hub Drawer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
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

  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Notes & Agent Board' },
  });
  const { board } = (await bRes.json()) as { board: Board };
  const seedRes = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: { title: 'Seeded Screen', x: 0, y: 0, width: 390, height: 800, html: '<div>Hi</div>' },
  });
  const { artboard: seeded } = (await seedRes.json()) as { artboard: { id: string } };

  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${seeded.id}`)).toBeVisible();

  // Press N and click empty canvas to drop a Note card
  await page.keyboard.press('n');
  await page.mouse.click(760, 200);

  const noteCard = page.locator('[data-testid^="board-note-"]').first();
  await expect(noteCard).toBeVisible();
  const noteTestId = await noteCard.getAttribute('data-testid');
  const noteId = noteTestId!.replace('board-note-', '');

  // Spec C AC-1: Toast Undo button is rendered on note creation and undoes cleanly
  const undoBtn = page.getByTestId('toast-action-btn');
  await expect(undoBtn).toHaveText('Undo');
  await undoBtn.click();
  await expect(page.getByTestId(`board-note-${noteId}`)).toHaveCount(0);

  // Drop a fresh Note card to test editing, swatch, resize, and reload persistence
  await page.keyboard.press('n');
  await page.mouse.click(760, 200);
  const noteCard2 = page.locator('[data-testid^="board-note-"]').first();
  await expect(noteCard2).toBeVisible();
  const noteId2 = (await noteCard2.getAttribute('data-testid'))!.replace('board-note-', '');

  // Type title & body and commit via Cmd/Ctrl+Enter
  await page.getByTestId(`note-title-input-${noteId2}`).fill('Hero CTA');
  await page.getByTestId(`note-body-input-${noteId2}`).fill('Keep above the fold.');
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+Enter`);

  // Switch paper tint to sky & verify W x H px badge
  await page.getByTestId(`note-swatch-${noteId2}-sky`).click();
  await expect(page.getByTestId(`note-size-badge-${noteId2}`)).toContainText('320 × 210 px');

  // Resize SE corner handle
  const seHandle = page.getByTestId(`note-resize-handle-${noteId2}-se`);
  const handleBox = await seHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    handleBox!.x + handleBox!.width / 2 + 60,
    handleBox!.y + handleBox!.height / 2 + 40,
    { steps: 4 },
  );
  await page.mouse.up();

  // Reload & verify SQLite persistence
  await page.reload();
  const persistedNotes = (await (
    await page.request.get(`${server.url}/api/boards/${board.id}/notes`)
  ).json()) as { notes: BoardNote[] };
  expect(persistedNotes.notes).toHaveLength(1);
  expect(persistedNotes.notes[0]?.color).toBe('sky');
  expect(persistedNotes.notes[0]?.width).toBeGreaterThan(320);

  // Open 2-tab Agent Hub Drawer at 1280x720 and check non-overlap + Activity <-> Setup tabs
  await page.getByTestId('agent-status-pill').click();
  const drawer = page.getByTestId('connect-agent-drawer');
  await expect(drawer).toBeVisible();
  await page.getByTestId('agent-hub-tab-activity').click();
  await expect(page.getByTestId('agent-hub-session-card')).toBeVisible();

  const drawerBox = await drawer.boundingBox();
  const dockBox = await page.getByTestId('canvas-bottom-dock').boundingBox();
  expect(drawerBox).not.toBeNull();
  expect(dockBox).not.toBeNull();
  expect(dockBox!.x + dockBox!.width).toBeLessThanOrEqual(drawerBox!.x + 2);

  await page.getByTestId('agent-hub-tab-setup').click();
  await expect(page.getByTestId('connect-agent-mcp-url')).toBeVisible();
  await expect(page.getByTestId('connect-agent-snippet')).toBeVisible();
});
