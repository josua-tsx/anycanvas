import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board, BoardSection } from '../../src/shared/types.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page }) => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-multi-spec-e2e-'));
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

test('AC-1: migrates legacy localStorage sections idempotently, syncs across tabs over WS, and supports SQLite Undo/Redo across reload', async ({
  context,
  page,
}) => {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Sections E2E' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  // Seed legacy localStorage section with undersized dimensions & blank title
  await page.addInitScript(
    ({ boardId }) => {
      window.localStorage.setItem(
        'open-canvas:ui-prefs',
        JSON.stringify({ hasSeenQuickTour: true }),
      );
      window.localStorage.setItem(
        `open-canvas:board-meta:${boardId}`,
        JSON.stringify({
          lockedIds: [],
          sections: [
            {
              id: 'legacy-sec-e2e',
              title: '   ',
              x: 360,
              y: 120,
              width: 100,
              height: 80,
              color: '#0ea5e9',
            },
          ],
          textNotes: [],
        }),
      );
    },
    { boardId: board.id },
  );

  await page.goto(`${server.url}/#board=${board.id}`);
  await page.getByRole('button', { name: 'Dismiss wizard' }).click();

  // Migrated section appears on canvas and in sidebar with clamped >= 240x200 and default title
  const migratedSec = page.getByTestId('canvas-section-legacy-sec-e2e');
  await expect(migratedSec).toBeVisible();
  await expect(migratedSec).toContainText('Section 1');

  // Verify localStorage was pruned and SQLite has 1 section with clamped dimensions
  await expect
    .poll(async () => {
      const listRes = await page.request.get(`${server.url}/api/boards/${board.id}/sections`);
      const { sections } = (await listRes.json()) as { sections: BoardSection[] };
      return sections.length;
    })
    .toBe(1);

  const listRes = await page.request.get(`${server.url}/api/boards/${board.id}/sections`);
  const { sections } = (await listRes.json()) as { sections: BoardSection[] };
  expect(sections[0]).toMatchObject({
    id: 'legacy-sec-e2e',
    title: 'Section 1',
    width: 240,
    height: 200,
  });

  const remainingLegacy = await page.evaluate((boardId) => {
    const raw = window.localStorage.getItem(`open-canvas:board-meta:${boardId}`);
    return raw ? (JSON.parse(raw) as { sections: unknown[] }).sections : [];
  }, board.id);
  expect(remainingLegacy).toHaveLength(0);

  // Open a second tab on the same board and verify WS live sync
  const page2 = await context.newPage();
  await page2.addInitScript(() => {
    window.localStorage.setItem('open-canvas:ui-prefs', JSON.stringify({ hasSeenQuickTour: true }));
  });
  await page2.goto(`${server.url}/#board=${board.id}`);
  await expect(page2.getByTestId('canvas-section-legacy-sec-e2e')).toBeVisible();

  // Create a new section via REST/API or UI -> appears in both tabs
  const createRes = await page.request.post(`${server.url}/api/boards/${board.id}/sections`, {
    headers: { Origin: server.url },
    data: { title: 'Spec B', x: 500, y: 40, width: 640, height: 520 },
  });
  const { section: secB } = (await createRes.json()) as { section: BoardSection };
  await expect(page.getByTestId(`canvas-section-${secB.id}`)).toBeVisible();
  await expect(page2.getByTestId(`canvas-section-${secB.id}`)).toBeVisible();

  // Rename legacy section in tab 1 via double-click + Enter -> syncs to tab 2, and Undo/Redo works
  await page.getByTestId('section-title-legacy-sec-e2e').dispatchEvent('dblclick');
  const titleInput = page.getByTestId('section-title-input-legacy-sec-e2e');
  await expect(titleInput).toBeVisible();
  await titleInput.fill('Spec A');
  const patchDone = page.waitForResponse(
    (res) =>
      res.url().includes('/api/sections/legacy-sec-e2e') && res.request().method() === 'PATCH',
  );
  await titleInput.press('Enter');
  await patchDone;

  await expect(page.getByTestId('canvas-section-legacy-sec-e2e')).toContainText('Spec A');
  await expect(page2.getByTestId('canvas-section-legacy-sec-e2e')).toContainText('Spec A');

  // Undo rename -> reverts to Section 1 in SQLite and tab 2
  await page.keyboard.press('Meta+z');
  await expect(page.getByTestId('canvas-section-legacy-sec-e2e')).toContainText('Section 1');
  await expect(page2.getByTestId('canvas-section-legacy-sec-e2e')).toContainText('Section 1');

  // Redo rename -> restores Spec A and persists across reload
  await page.keyboard.press('Meta+Shift+z');
  await expect(page.getByTestId('canvas-section-legacy-sec-e2e')).toContainText('Spec A');
  await page.reload();
  await expect(page.getByTestId('canvas-section-legacy-sec-e2e')).toContainText('Spec A');
  await expect(page.getByTestId(`canvas-section-${secB.id}`)).toBeVisible();

  await page2.close();
});

test('AC-3: marks 2+ screens Decided simultaneously via "Set Decided only (keep Design System)" without overwriting board tokens', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('open-canvas:ui-prefs', JSON.stringify({ hasSeenQuickTour: true }));
  });

  const canonicalDesignMd = '# Canonical System\nKeep me intact.';
  const canonicalTokensCss = ':root { --brand: #111111; }';

  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: {
      name: 'Multi-Winner E2E',
      designMd: canonicalDesignMd,
      tokensCss: canonicalTokensCss,
    },
  });
  const { board } = (await bRes.json()) as { board: Board };

  const a1Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      title: 'Dashboard',
      html: '<style>:root { --brand: #ff0000; }</style><main>Dashboard</main>',
      x: 0,
      y: 0,
    },
  });
  const { artboard: art1 } = (await a1Res.json()) as { artboard: Artboard };

  const a2Res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
    headers: { Origin: server.url },
    data: {
      title: 'Settings',
      html: '<style>:root { --brand: #00ff00; }</style><main>Settings</main>',
      x: 1400,
      y: 0,
    },
  });
  const { artboard: art2 } = (await a2Res.json()) as { artboard: Artboard };

  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId(`artboard-frame-${art1.id}`)).toBeVisible();

  // Select art1, click Set as Decided, choose "Set Decided only (keep Design System)"
  await page.getByTestId(`outline-artboard-${art1.id}`).click();
  await page.getByTestId('set-decided-artboard-btn').click();
  await expect(page.getByTestId('decided-promote-preview')).toBeVisible();
  await page.getByTestId('decided-promote-only').click();

  await expect(page.getByTestId(`artboard-decided-badge-${art1.id}`)).toBeVisible();
  await expect(
    page
      .locator('.oc-tree-row', { has: page.getByTestId(`outline-artboard-${art1.id}`) })
      .getByLabel('Decided'),
  ).toBeVisible();

  // Select art2, click Set as Decided, choose "Set Decided only (keep Design System)"
  await page.getByTestId(`outline-artboard-${art2.id}`).click();
  await page.getByTestId('set-decided-artboard-btn').click();
  await expect(page.getByTestId('decided-promote-only')).toBeVisible();
  await page.getByTestId('decided-promote-only').click();

  // Both art1 and art2 show Decided badges on canvas and ✓ in sidebar simultaneously
  await expect(page.getByTestId(`artboard-decided-badge-${art1.id}`)).toBeVisible();
  await expect(page.getByTestId(`artboard-decided-badge-${art2.id}`)).toBeVisible();
  await expect(
    page
      .locator('.oc-tree-row', { has: page.getByTestId(`outline-artboard-${art1.id}`) })
      .getByLabel('Decided'),
  ).toBeVisible();
  await expect(
    page
      .locator('.oc-tree-row', { has: page.getByTestId(`outline-artboard-${art2.id}`) })
      .getByLabel('Decided'),
  ).toBeVisible();

  // Verify board DESIGN.md and tokensCss were NOT overwritten
  const boardAfter = (await (
    await page.request.get(`${server.url}/api/boards/${board.id}`)
  ).json()) as {
    board: Board;
  };
  expect(boardAfter.board.designMd).toBe(canonicalDesignMd);
  expect(boardAfter.board.tokensCss).toBe(canonicalTokensCss);

  // Reload and confirm both Decided badges persist
  await page.reload();
  await expect(page.getByTestId(`artboard-decided-badge-${art1.id}`)).toBeVisible();
  await expect(page.getByTestId(`artboard-decided-badge-${art2.id}`)).toBeVisible();
});
