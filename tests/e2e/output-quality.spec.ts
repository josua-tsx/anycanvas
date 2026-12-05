import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startCanvasServer, type CanvasServerHandle } from '../../src/server/server.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page, context }) => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-e2e-quality-'));
  server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'canvas.db'),
    assetsDir: join(tempDir, 'assets'),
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

test('supports offline presets, token import, references, bundled & custom fonts, audit badge/drawer, and upgraded SKILL.md (AC-1..AC-3, AC-5, AC-6, AC-8, AC-11)', async ({
  page,
}) => {
  const board = await server.store.createBoard({ name: 'Quality Studio' });
  const artboard = await server.store.createArtboard({
    boardId: board.id,
    title: 'Landing Draft',
    html: '<main style="font-family:\'Plus Jakarta Sans\',sans-serif;padding:24px;"><h1>Hello Studio</h1><p style="color:#d1d5db;background:#ffffff">Lorem ipsum</p></main>',
  });

  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  await page.goto(server.url);
  await expect(page.getByTestId('active-board-title')).toHaveText('Quality Studio');

  // 1. Audit badge & drawer appear for sloppy artboard, and Copy Feedback Prompt includes open audit issues
  const auditBadge = page.getByTestId(`artboard-audit-badge-${artboard.id}`);
  await expect(auditBadge).toBeVisible();
  await auditBadge.click();
  const auditDrawer = page.getByTestId(`artboard-audit-drawer-${artboard.id}`);
  await expect(auditDrawer).toContainText('LOREM_IPSUM');

  await page.getByRole('button', { name: 'Copy Feedback Prompt' }).click();
  const promptText = await page.evaluate(() => navigator.clipboard.readText());
  expect(promptText).toContain('Open audit issues');
  expect(promptText).toContain('LOREM_IPSUM');

  // 2. Open Design System panel -> apply preset -> verify persistence across reload
  await page.getByRole('button', { name: 'Design System' }).click();
  const dsPanel = page.getByTestId('design-system-panel');
  await expect(dsPanel).toBeVisible();

  await page.getByTestId('design-preset-select').selectOption('editorial-print');
  await page.getByTestId('apply-preset-btn').click();
  await expect(dsPanel.locator('#board-design-md')).toHaveValue(/Editorial Print/);
  await expect(dsPanel.locator('#board-tokens-css')).toHaveValue(/--accent-primary/);

  // 3. Import tokens via file input
  await page.getByTestId('import-tokens-file').setInputFiles({
    name: 'brand-tokens.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ custom: { highlight: { $value: '#0d9488', $type: 'color' } } }),
      'utf8',
    ),
  });
  await expect(dsPanel.locator('#board-tokens-css')).toHaveValue(/--custom-highlight: #0d9488;/);

  // 4. Upload markdown + PNG references
  await page.getByTestId('upload-reference-file').setInputFiles({
    name: 'brief.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Brand Brief\nKeep it minimal.', 'utf8'),
  });
  const tinyPngBuf = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  await page.getByTestId('upload-reference-file').setInputFiles({
    name: 'moodboard.png',
    mimeType: 'image/png',
    buffer: tinyPngBuf,
  });
  await expect(page.getByTestId('board-references-list')).toContainText('brief.md');
  await expect(page.getByTestId('board-references-list')).toContainText('moodboard.png');

  // 5. Upload custom .woff2 font -> verify inside sandboxed iframe offline -> delete font
  const woff2Buf = readFileSync(
    join(
      process.cwd(),
      'node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
    ),
  );
  await page.getByTestId('custom-font-family').fill('Studio Custom Serif');
  await page.getByTestId('upload-font-file').setInputFiles({
    name: 'studio-serif.woff2',
    mimeType: 'font/woff2',
    buffer: woff2Buf,
  });
  await expect(page.getByTestId('board-fonts-list')).toContainText('Studio Custom Serif');

  // Verify both bundled font and uploaded custom font load cleanly offline inside opaque-origin iframe
  const frameLoc = page.frameLocator(`iframe[data-artboard-id="${artboard.id}"]`);
  const fontStatus = await frameLoc.locator('body').evaluate(async () => {
    await document.fonts.load('400 16px "Plus Jakarta Sans"');
    await document.fonts.load('400 16px "Studio Custom Serif"');
    await document.fonts.ready;
    return Array.from(document.fonts).map((f) => `${f.family}:${f.status}`);
  });
  expect(fontStatus.some((entry) => entry.includes('Plus Jakarta Sans') && entry.endsWith(':loaded'))).toBe(true);
  expect(fontStatus.some((entry) => entry.includes('Studio Custom Serif') && entry.endsWith(':loaded'))).toBe(true);
  expect(consoleErrors).toEqual([]);

  // Reload and confirm preset + references + custom font persisted
  await page.reload();
  await page.getByRole('button', { name: 'Design System' }).click();
  await expect(page.getByTestId('design-system-panel').locator('#board-tokens-css')).toHaveValue(
    /--custom-highlight: #0d9488;/,
  );
  await expect(page.getByTestId('board-references-list')).toContainText('brief.md');
  await expect(page.getByTestId('board-fonts-list')).toContainText('Studio Custom Serif');

  // Delete custom font cleanly
  await page.getByRole('button', { name: 'Delete font Studio Custom Serif' }).click();
  await expect(page.getByTestId('board-fonts-list')).toHaveCount(0);

  // 6. Push clean update via API -> audit badge clears automatically over WebSocket
  const patchRes = await page.request.patch(`${server.url}/api/artboards/${artboard.id}`, {
    headers: { Origin: server.url },
    data: {
      html: '<main style="background:var(--surface-canvas);color:var(--ink-primary);font-family:var(--font-sans)"><h1>Clean Studio</h1></main>',
    },
  });
  expect(patchRes.status()).toBe(200);
  await expect(page.getByTestId(`artboard-audit-badge-${artboard.id}`)).toHaveCount(0);

  // 7. Connect Agent drawer includes upgraded 4-step SKILL.md
  await page.getByRole('button', { name: 'Connect Agent' }).click();
  await page.getByRole('button', { name: 'Copy SKILL.md' }).click();
  const skillText = await page.evaluate(() => navigator.clipboard.readText());
  expect(skillText).toContain('4-Step Anti-Slop Loop');
  expect(skillText).toContain('screenshot_artboard');
});
