import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { Artboard, Board, BoardSection } from '../../src/shared/types.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page, context }) => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-handoff-ui-e2e-'));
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

test('AC-7: Handoff split button copies Implement Prompt by scope precedence, Section header/sidebar trigger section handoff, Handoff ▾ keeps Feedback & .zip, and SelectionActionBar Prompt stays feedback', async ({
  page,
}) => {
  const bRes = await page.request.post(`${server.url}/api/boards`, {
    headers: { Origin: server.url },
    data: { name: 'Multi Spec Studio' },
  });
  const { board } = (await bRes.json()) as { board: Board };

  const secARes = await page.request.post(`${server.url}/api/boards/${board.id}/sections`, {
    headers: { Origin: server.url },
    data: { title: 'Spec A', x: 0, y: 0, width: 900, height: 900 },
  });
  const { section: secA } = (await secARes.json()) as { section: BoardSection };

  const secBRes = await page.request.post(`${server.url}/api/boards/${board.id}/sections`, {
    headers: { Origin: server.url },
    data: { title: 'Spec B', x: 1200, y: 0, width: 1200, height: 900 },
  });
  const { section: secB } = (await secBRes.json()) as { section: BoardSection };

  const createArtboard = async (payload: {
    title: string;
    x: number;
    y: number;
    status: 'draft' | 'decided';
  }) => {
    const res = await page.request.post(`${server.url}/api/boards/${board.id}/artboards`, {
      headers: { Origin: server.url },
      data: {
        title: payload.title,
        x: payload.x,
        y: payload.y,
        width: 390,
        height: 700,
        viewport: 'mobile',
        html: `<main><h1>${payload.title}</h1></main>`,
        status: payload.status,
      },
    });
    return ((await res.json()) as { artboard: Artboard }).artboard;
  };

  const a1 = await createArtboard({ title: 'Login', x: 60, y: 60, status: 'decided' });
  const b1 = await createArtboard({ title: 'Feed', x: 1260, y: 60, status: 'decided' });
  const b2 = await createArtboard({ title: 'Settings', x: 1700, y: 60, status: 'decided' });
  await createArtboard({ title: 'Feed Alt', x: 2050, y: 60, status: 'draft' });

  await page.addInitScript(() => {
    window.localStorage.setItem('open-canvas:ui-prefs', JSON.stringify({ hasSeenQuickTour: true }));
  });
  await page.goto(`${server.url}/#board=${board.id}`);
  await expect(page.getByTestId('active-board-title')).toHaveText('Multi Spec Studio');
  await expect(page.getByTestId(`canvas-section-${secB.id}`)).toBeVisible();

  // 1. Primary Handoff click with nothing selected -> board Decided (3 Decided)
  await page.getByTestId('handoff-primary-cta').click();
  await expect(page.getByTestId('canvas-toast')).toContainText(
    'Copied Implement Prompt · Multi Spec Studio (3 Decided)',
  );
  let clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain(
    `export_handoff({ boardId: "${board.id}", includePreviews: true })`,
  );
  expect(clipboardText).toContain('Login');
  expect(clipboardText).toContain('Feed');
  expect(clipboardText).toContain('Settings');
  expect(clipboardText).not.toContain('Feed Alt');

  // 2. Section Pill Header 1-click Handoff -> Spec B (2 Decided)
  await page.getByTestId(`section-handoff-btn-${secB.id}`).click();
  await expect(page.getByTestId('canvas-toast')).toContainText(
    'Copied Implement Prompt · Spec B (2 Decided)',
  );
  clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain(`sectionId: "${secB.id}"`);
  expect(clipboardText).toContain(b1.id);
  expect(clipboardText).toContain(b2.id);

  // 3. Sidebar Section 1-click Handoff -> Spec A (1 Decided)
  await page.getByTestId(`sidebar-handoff-section-${secA.id}`).click({ force: true });
  await expect(page.getByTestId('canvas-toast')).toContainText(
    'Copied Implement Prompt · Spec A (1 Decided)',
  );
  clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain(`sectionId: "${secA.id}"`);
  expect(clipboardText).toContain(a1.id);

  // 4. Selecting an artboard: Handoff primary scopes to selection, SelectionActionBar Prompt stays feedback
  await page.getByTestId(`outline-artboard-${a1.id}`).click();
  await expect(page.getByTestId('selection-action-bar')).toBeVisible();
  await page.getByTestId('handoff-primary-cta').click();
  await expect(page.getByTestId('canvas-toast')).toContainText(
    'Copied Implement Prompt · 1 selected screen',
  );
  clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain(`artboardIds: ["${a1.id}"]`);

  await page.getByTestId('selection-prompt-btn').click();
  clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain('get_board_feedback');
  expect(clipboardText).toContain(`artboardId: "${a1.id}"`);

  // 5. Handoff ▾ offers Copy Feedback Prompt and Export Handoff (.zip)
  await page.getByRole('button', { name: 'Handoff options' }).click();
  await expect(page.getByTestId('handoff-menu')).toBeVisible();
  await page.getByTestId('handoff-copy-feedback-btn').click();
  clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toContain('get_board_feedback');

  await page.getByRole('button', { name: 'Handoff options' }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('handoff-export-zip-btn').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('handoff.zip');
});
