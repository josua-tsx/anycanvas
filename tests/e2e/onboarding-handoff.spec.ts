import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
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
          hasSeenQuickTour: true,
          dismissedModeTips: ['flow', 'comment', 'edit'],
        }),
      );
    } catch {
      // Ignore sandboxed iframe origins
    }
  });
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-handoff-'));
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

test('1-click Export Handoff downloads .zip archive with DESIGN.md, tokens.css, disambiguated HTMLs, and manifest.json (FR-13)', async ({
  page,
}) => {
  const board = await server.store.createBoard({
    name: 'Release Handoff',
    designMd: '# Release System\nUse slate + indigo',
    tokensCss: ':root { --brand: #4f46e5; }',
  });

  const hero1 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Hero',
    html: '<section>Hero A</section>',
    source: { agent: 'antigravity', model: 'gemini' },
  });
  const hero2 = await server.store.createArtboard({
    boardId: board.id,
    title: 'Hero',
    html: '<section>Hero B</section>',
    source: { agent: 'cursor', model: 'claude' },
  });
  await server.store.createArtboard({
    boardId: board.id,
    title: 'Pricing',
    html: '<section>Pricing</section>',
  });

  const comment = await server.store.createComment({
    artboardId: hero1.id,
    selector: 'section',
    elementSnippet: 'Hero A',
    xPct: 50,
    yPct: 50,
    body: 'Ship this variant',
  });
  await server.store.resolveComment(comment.id);

  await page.goto(server.url);
  await expect(page.getByTestId('active-board-title')).toHaveText('Release Handoff');

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('handoff-dropdown-trigger').click();
  await page.getByTestId('handoff-export-zip-btn').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('release-handoff-handoff.zip');

  const zipPath = await download.path();
  expect(zipPath).toBeTruthy();
  const files = unzipSync(new Uint8Array(readFileSync(zipPath!)));

  expect(strFromU8(files['DESIGN.md']!)).toBe('# Release System\nUse slate + indigo');
  expect(strFromU8(files['tokens.css']!)).toBe(':root { --brand: #4f46e5; }');
  expect(strFromU8(files['pricing.html']!)).toBe('<section>Pricing</section>');

  const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as {
    board: { id: string };
    artboards: Array<{ id: string; filename: string }>;
    resolvedComments: Array<{ id: string }>;
  };
  expect(manifest.board.id).toBe(board.id);
  expect(manifest.resolvedComments.map((c) => c.id)).toEqual([comment.id]);
  expect(manifest.artboards).toHaveLength(3);

  const heroEntries = manifest.artboards.filter((a) => a.id === hero1.id || a.id === hero2.id);
  expect(heroEntries.map((e) => e.filename).some((f) => f === 'hero.html')).toBe(true);
  expect(heroEntries.map((e) => e.filename).some((f) => /^hero-[a-zA-Z0-9]+\.html$/.test(f))).toBe(
    true,
  );
  for (const entry of heroEntries) {
    const expectedHtml =
      entry.id === hero1.id ? '<section>Hero A</section>' : '<section>Hero B</section>';
    expect(strFromU8(files[entry.filename]!)).toBe(expectedHtml);
  }
});

test('Connect Agent drawer shows dynamic MCP URL, client configs, and SKILL.md copy/download (FR-16, NFR-Port)', async ({
  page,
}) => {
  await server.store.createBoard({ name: 'Empty Source Board' });
  await page.goto(server.url);

  // Empty board shows E01 Prompt Stage (3-step wizard retired in v5)
  const stage = page.getByTestId('empty-board-prompt-stage');
  await expect(stage).toBeVisible();

  await page.getByTestId('agent-status-pill').click();
  const drawer = page.getByTestId('connect-agent-drawer');
  await expect(drawer).toBeVisible();

  const expectedMcpUrl = `${server.url}/mcp`;

  // Antigravity
  await drawer.getByTestId('agent-hub-choose-antigravity').click();
  await expect(drawer.getByTestId('connect-agent-mcp-url')).toHaveText(expectedMcpUrl);
  await drawer.locator('summary', { hasText: 'Advanced configuration' }).click();
  await expect(drawer.getByTestId('connect-agent-snippet')).toContainText(expectedMcpUrl);
  await drawer.getByRole('button', { name: 'Copy Antigravity config' }).click();
  const antigravityClip = await page.evaluate(() => navigator.clipboard.readText());
  expect(antigravityClip).toContain('"serverUrl"');
  expect(antigravityClip).toContain(expectedMcpUrl);

  // Cursor
  await drawer.getByRole('button', { name: 'Back' }).click();
  await drawer.getByTestId('agent-hub-choose-cursor').click();
  await drawer.locator('summary', { hasText: 'Advanced configuration' }).click();
  await expect(drawer.getByTestId('connect-agent-snippet')).toContainText('"url"');
  await expect(drawer.getByTestId('connect-agent-snippet')).toContainText(expectedMcpUrl);

  // Claude Code
  await drawer.getByRole('button', { name: 'Back' }).click();
  await drawer.getByTestId('agent-hub-choose-claudeCode').click();
  await drawer.locator('summary', { hasText: 'Advanced configuration' }).click();
  await expect(drawer.getByTestId('connect-agent-snippet')).toContainText(
    `claude mcp add --transport http open-canvas ${expectedMcpUrl}`,
  );

  // Generic stdio (Other MCP client)
  await drawer.getByRole('button', { name: 'Back' }).click();
  await drawer.getByTestId('agent-hub-choose-stdio').click();
  await drawer.locator('summary', { hasText: 'Advanced configuration' }).click();
  await expect(drawer.getByTestId('connect-agent-snippet')).toContainText('stdio-bridge.ts');
  await drawer.getByRole('button', { name: 'Copy Other MCP client config' }).click();
  const stdioClip = await page.evaluate(() => navigator.clipboard.readText());
  expect(stdioClip).toContain('--url');
  expect(stdioClip).toContain(expectedMcpUrl);

  // Step 3 -> Optional agent instructions -> Copy SKILL.md
  await drawer.getByTestId('agent-hub-setup-continue-btn').click();
  await drawer.locator('summary', { hasText: 'Optional agent instructions' }).click();
  await drawer.getByRole('button', { name: 'Copy SKILL.md' }).click();
  const skillClip = await page.evaluate(() => navigator.clipboard.readText());
  expect(skillClip).toContain('name: open-canvas');
  expect(skillClip).toContain('export_handoff');
  expect(skillClip).toContain(expectedMcpUrl);

  // Download SKILL.md
  const skillDownloadPromise = page.waitForEvent('download');
  await drawer.getByRole('button', { name: 'Download SKILL.md' }).click();
  const skillDownload = await skillDownloadPromise;
  expect(skillDownload.suggestedFilename()).toBe('SKILL.md');
  const skillPath = await skillDownload.path();
  const skillContent = readFileSync(skillPath!, 'utf8');
  expect(skillContent).toContain('name: open-canvas');
  expect(skillContent).toContain(expectedMcpUrl);
});
