import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

let tempDir = '';
let server: CanvasServerHandle;

test.beforeEach(async ({ page, context }) => {
  await page.addInitScript(() => {
    try {
      if (window.self !== window.top) return;
      const raw = window.localStorage.getItem('open-canvas:ui-prefs');
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        'open-canvas:ui-prefs',
        JSON.stringify({
          ...existing,
          tourCompleted:
            typeof existing.tourCompleted === 'boolean' ? existing.tourCompleted : true,
          hasSeenQuickTour: true,
          dismissedModeTips: ['flow', 'comment', 'edit'],
        }),
      );
    } catch {
      // Ignore sandboxed iframe origins
    }
  });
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

  await page.getByTestId('handoff-dropdown-trigger').click();
  await page.getByTestId('handoff-copy-feedback-btn').click();
  const promptText = await page.evaluate(() => navigator.clipboard.readText());
  expect(promptText).toContain('Open audit issues: ');
  expect(promptText).toContain('board_feedback');

  // 2. Open Design System panel -> Design Skill tab -> stage curated skill & save
  await page.getByTestId('sidebar-design-system-btn').click();
  const dsPanel = page.getByTestId('design-system-panel');
  await expect(dsPanel).toBeVisible();
  await dsPanel.getByTestId('ds-tab-skill').click();
  await expect(dsPanel.getByTestId('ds-skill-neutral')).toBeVisible();
  await expect(dsPanel.getByTestId('ds-skill-apple-hig')).toBeVisible();
  await expect(dsPanel.getByTestId('ds-skill-mobile-native')).toBeVisible();

  await dsPanel.getByTestId('ds-apply-mode-replace').click();
  await dsPanel.getByTestId('ds-skill-apple-hig').click();
  await expect(dsPanel.getByTestId('ds-tokens-tab')).toBeVisible();
  await dsPanel.getByTestId('ds-save-btn').click();
  await expect(dsPanel.getByTestId('ds-save-btn')).toBeDisabled();

  await expect(dsPanel.getByTestId('ds-design-md-textarea')).toHaveValue(
    /Apple HIG \/ Liquid Craft/,
  );

  await dsPanel.getByTestId('ds-tab-skill').click();
  await dsPanel.getByTestId('ds-skill-neutral').click();
  await expect(dsPanel.getByTestId('ds-skill-neutral')).toHaveAttribute('aria-pressed', 'true');
  await dsPanel.getByTestId('ds-tab-tokens').click();
  await expect(dsPanel.getByTestId('ds-design-md-textarea')).toHaveValue(
    /Apple HIG \/ Liquid Craft/,
  );
  await expect(dsPanel.getByTestId('ds-tokens-css-textarea')).toHaveValue(/--accent: #0071e3;/);

  // 2b. Scan local codebase on populated board -> Merge keeps existing tokens
  const repoDir = join(tempDir, 'sample-codebase');
  mkdirSync(repoDir, { recursive: true });
  writeFileSync(join(repoDir, 'tokens.css'), ':root { --repo-brand: #0ea5e9; }', 'utf8');
  await dsPanel.getByTestId('ds-tab-skill').click();
  await dsPanel.getByTestId('ds-apply-mode-merge').click();
  await dsPanel.getByTestId('ds-tab-tokens').click();
  await dsPanel.getByTestId('ds-scan-path-input').fill(repoDir);
  await dsPanel.getByTestId('ds-scan-codebase-btn').click();
  await dsPanel.getByTestId('ds-save-btn').click();
  await expect(dsPanel.getByTestId('ds-tokens-css-textarea')).toHaveValue(/--repo-brand: #0ea5e9;/);

  // 3. Import tokens via JSON paste -> Save
  await dsPanel
    .getByTestId('ds-import-tokens-textarea')
    .fill(JSON.stringify({ custom: { highlight: { $value: '#0d9488', $type: 'color' } } }));
  await dsPanel.getByTestId('ds-import-tokens-btn').click();
  await dsPanel.getByTestId('ds-save-btn').click();
  await expect(dsPanel.getByTestId('ds-tokens-css-textarea')).toHaveValue(
    /--custom-highlight: #0d9488;/,
  );

  // 4. Upload markdown + PNG references on References & Fonts tab
  await dsPanel.getByTestId('ds-tab-references').click();
  await expect(dsPanel.getByTestId('board-references-section')).toBeVisible();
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
  await dsPanel.getByTestId('ds-assets-tab-fonts').click();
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
  await dsPanel.getByTestId('ds-panel-close-btn').click();

  // Verify both bundled font and uploaded custom font load cleanly offline inside opaque-origin iframe
  const frameLoc = page.frameLocator(`iframe[data-artboard-id="${artboard.id}"]`);
  const fontStatus = await frameLoc.locator('body').evaluate(async () => {
    await document.fonts.load('400 16px "Plus Jakarta Sans"');
    await document.fonts.load('400 16px "Studio Custom Serif"');
    await document.fonts.ready;
    return Array.from(document.fonts).map((f) => `${f.family}:${f.status}`);
  });
  expect(
    fontStatus.some((entry) => entry.includes('Plus Jakarta Sans') && entry.endsWith(':loaded')),
  ).toBe(true);
  expect(
    fontStatus.some((entry) => entry.includes('Studio Custom Serif') && entry.endsWith(':loaded')),
  ).toBe(true);
  expect(consoleErrors).toEqual([]);

  // Reload and confirm preset + references + custom font persisted
  await page.reload();
  await page.getByTestId('sidebar-design-system-btn').click();
  await page.getByTestId('ds-tab-tokens').click();
  await expect(
    page.getByTestId('design-system-panel').getByTestId('ds-tokens-css-textarea'),
  ).toHaveValue(/--custom-highlight: #0d9488;/);
  await page.getByTestId('ds-tab-references').click();
  await expect(page.getByTestId('board-references-list')).toContainText('brief.md');
  await page.getByTestId('ds-assets-tab-fonts').click();
  await expect(page.getByTestId('board-fonts-list')).toContainText('Studio Custom Serif');

  // Delete custom font cleanly (two-tap Remove -> Confirm)
  await page.getByRole('button', { name: 'Remove Studio Custom Serif' }).click();
  await page.getByRole('button', { name: 'Confirm remove Studio Custom Serif' }).click();
  await expect(page.getByTestId('board-fonts-list')).toHaveCount(0);
  await page.getByTestId('ds-panel-close-btn').click();

  // 6. Push clean update via API -> audit badge clears automatically over WebSocket
  const patchRes = await page.request.patch(`${server.url}/api/artboards/${artboard.id}`, {
    headers: { Origin: server.url },
    data: {
      html: '<main style="background:var(--surface-canvas);color:var(--ink-primary);font-family:var(--font-sans)"><h1>Clean Studio</h1></main>',
    },
  });
  expect(patchRes.status()).toBe(200);
  await expect(page.getByTestId(`artboard-audit-badge-${artboard.id}`)).toHaveCount(0);

  // 6b. Select single artboard -> Set as Decided via SelectionActionBar -> Merge & Set Decided -> badge renders
  await page.getByTestId(`artboard-drag-handle-${artboard.id}`).click();
  await expect(page.getByTestId('selection-action-bar')).toBeVisible();
  await page.getByTestId('set-decided-artboard-btn').click();
  const promoteModal = page.getByTestId('decided-promote-preview');
  await expect(promoteModal).toBeVisible();
  await promoteModal.getByTestId('decided-promote-merge').click();
  await expect(page.getByTestId(`artboard-decided-badge-${artboard.id}`)).toBeVisible();

  // 7. Connect Agent drawer includes concise v3.4 SKILL.md
  await page.getByTestId('agent-status-pill').click();
  await page.getByTestId('agent-hub-choose-grokBuild').click();
  await page.getByTestId('agent-hub-setup-continue-btn').click();
  await page.locator('summary', { hasText: 'Optional agent instructions' }).click();
  await page.getByRole('button', { name: 'Copy SKILL.md' }).click();
  const skillText = await page.evaluate(() => navigator.clipboard.readText());
  expect(skillText.length).toBeLessThanOrEqual(2_800);
  expect(skillText).toContain('design_system');
  expect(skillText).toContain('inspect_artboard');
  expect(skillText).toContain('board_feedback');
});
