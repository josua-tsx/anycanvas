import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { startCanvasServer } from '../src/server/server.ts';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const distIndex = join(repoRoot, 'dist', 'client', 'index.html');

if (!existsSync(distIndex)) {
  console.error('dist/client/index.html not found. Run `pnpm build` before `pnpm visual-check`.');
  process.exit(1);
}

function parseOutDir(argv) {
  const idx = argv.indexOf('--out');
  if (idx !== -1 && argv[idx + 1]) {
    return resolve(argv[idx + 1]);
  }
  return join(repoRoot, '.scratch', 'visual-check');
}

const outDir = parseOutDir(process.argv.slice(2));
mkdirSync(outDir, { recursive: true });

const LIGHT_EDITORIAL_HTML = `<!doctype html>
<html>
<head>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
      background: #ffffff;
      color: #18181b;
      padding: 48px 56px;
    }
    .nav { display: flex; justify-content: space-between; font-size: 13px; color: #71717a; margin-bottom: 56px; }
    .brand { font-weight: 700; color: #18181b; letter-spacing: 0.08em; }
    h1 { font-family: Georgia, serif; font-size: 56px; line-height: 1.05; max-width: 680px; margin-bottom: 20px; }
    .lead { font-size: 17px; color: #52525b; max-width: 520px; line-height: 1.55; margin-bottom: 36px; }
    .hero-box {
      background: #111114;
      color: #e4e4e7;
      border-radius: 16px;
      padding: 36px;
      height: 280px;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
    }
    .meta { display: flex; justify-content: space-between; font-family: monospace; font-size: 12px; color: #a1a1aa; }
  </style>
</head>
<body>
  <div class="nav"><span class="brand">KURO STUDIO</span><span>Index · Essays · Contact</span></div>
  <h1 class="ed-hero">Interfaces that dissolve softly at the edges.</h1>
  <p class="lead">High-contrast dark media inside a light artboard verifies light-mode chrome and fog transitions.</p>
  <div class="hero-box">
    <div class="meta"><span>FIG. 01 — LIGHT FOG DISSOLVE</span><span>04 / 12</span></div>
  </div>
</body>
</html>`;

const DARK_DASHBOARD_HTML = `<!doctype html>
<html>
<head>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
      background: #0a0a0d;
      color: #f4f4f5;
      padding: 48px;
    }
    .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 40px; }
    .pill { background: #e85d04; color: #ffffff; padding: 6px 14px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    h1 { font-size: 36px; margin-bottom: 12px; }
    p { color: #a1a1aa; font-size: 15px; margin-bottom: 32px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }
    .card { background: #141419; border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; padding: 24px; }
    .label { font-size: 12px; color: #71717a; text-transform: uppercase; letter-spacing: 0.06em; }
    .value { font-size: 32px; font-weight: 700; margin-top: 10px; color: #6ea8ff; }
  </style>
</head>
<body>
  <div class="top"><strong>NOCTURNE TELEMETRY</strong><span class="pill">Live Cluster</span></div>
  <h1>High-Contrast Dark Artboard</h1>
  <p>Verifies crisp edge dissolve and zero blur smudge against Light and Dark studio chrome.</p>
  <div class="grid">
    <div class="card"><div class="label">P99 Latency</div><div class="value">14ms</div></div>
    <div class="card"><div class="label">Throughput</div><div class="value">98.4k/s</div></div>
    <div class="card"><div class="label">Uptime</div><div class="value">99.99%</div></div>
  </div>
</body>
</html>`;

const MOBILE_HTML = `<!doctype html>
<html>
<head>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
      background: #fafafa;
      color: #18181b;
      padding: 28px 24px;
    }
    h2 { font-size: 26px; margin-bottom: 10px; }
    p { font-size: 14px; color: #52525b; line-height: 1.5; margin-bottom: 24px; }
    .cta { background: #18181b; color: #ffffff; border-radius: 10px; padding: 14px; text-align: center; font-weight: 600; }
  </style>
</head>
<body>
  <h2>Mobile Breakpoint — 390px</h2>
  <p>Positioned below the primary desktop frame to verify bottom dock and fog stacking.</p>
  <div class="cta">Continue</div>
</body>
</html>`;

async function ensureTheme(page, targetTheme) {
  const current = await page.locator(':root').getAttribute('data-theme');
  if (current !== targetTheme) {
    await page.getByTestId('local-preferences-trigger').click();
    await page.getByTestId(`theme-option-${targetTheme}`).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  }
}

async function run() {
  const tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-visual-'));
  const server = await startCanvasServer({
    port: 0,
    dbPath: join(tempDir, 'visual.db'),
  });
  const liveFixtureServer = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(LIGHT_EDITORIAL_HTML);
  });
  await new Promise((resolve) => liveFixtureServer.listen(0, '127.0.0.1', () => resolve()));
  const liveAddr = liveFixtureServer.address();
  const liveFixtureUrl =
    liveAddr && typeof liveAddr === 'object' ? `http://127.0.0.1:${liveAddr.port}` : '';

  let browser;
  try {
    const board = await server.store.createBoard({
      name: 'Visual Smoke Studio',
      designMd: '# Visual Smoke\nVerify Light and Dark chrome contrast.',
      tokensCss: ':root { --brand: #e85d04; --accent: #2563eb; }',
    });

    const lightArtboard = await server.store.createArtboard({
      boardId: board.id,
      title: 'Editorial Light',
      html: LIGHT_EDITORIAL_HTML,
      width: 1280,
      height: 800,
      x: 80,
      y: 80,
    });
    await server.store.createArtboard({
      boardId: board.id,
      title: 'Dark Dashboard',
      html: DARK_DASHBOARD_HTML,
      width: 1280,
      height: 800,
      x: 1420,
      y: 80,
    });
    await server.store.createArtboard({
      boardId: board.id,
      title: 'Mobile Breakpoint',
      html: MOBILE_HTML,
      width: 390,
      height: 780,
      x: 80,
      y: 940,
    });
    await server.store.createComment({
      artboardId: lightArtboard.id,
      selector: '.ed-hero',
      elementSnippet: '<h1 class="ed-hero">Interfaces that dissolve softly at the edges.</h1>',
      body: 'Tighten spacing between the serif headline and the intro paragraph by 6px.',
      tag: 'spacing',
      xPct: 8,
      yPct: 16,
      wPct: 58,
      hPct: 24,
    });

    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(() => {
      try {
        if (window.self !== window.top) return;
        const raw = window.localStorage.getItem('open-canvas:ui-prefs');
        const existing = raw ? JSON.parse(raw) : {};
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
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (
        url.startsWith(`${server.url}/`) ||
        (liveFixtureUrl && url.startsWith(`${liveFixtureUrl}/`)) ||
        url.startsWith('data:') ||
        url.startsWith('blob:')
      ) {
        return route.continue();
      }
      return route.abort('failed');
    });

    await page.goto(server.url);
    await page.getByTestId('board-switcher-button').click();
    await page.getByTestId(`board-item-${board.id}`).click();
    await page.getByTestId(`artboard-frame-${lightArtboard.id}`).waitFor({ state: 'visible' });
    await page.waitForTimeout(300);

    const saved = [];

    // 1. Light theme canvas + open Comments drawer
    await ensureTheme(page, 'light');
    await page.getByTestId('sidebar-comments-btn').click();
    await page.waitForTimeout(250);
    const lightCanvasPath = join(outDir, 'light-canvas.png');
    await page.screenshot({ path: lightCanvasPath });
    saved.push(lightCanvasPath);

    // 2. Light theme Board Switcher open (verifies portal above Cloud Crest)
    await page.getByTestId('board-switcher-button').click();
    await page.getByTestId('board-switcher-menu').waitFor({ state: 'visible' });
    await page.waitForTimeout(150);
    const lightSwitcherPath = join(outDir, 'light-board-switcher.png');
    await page.screenshot({ path: lightSwitcherPath });
    saved.push(lightSwitcherPath);
    await page.getByTestId('board-switcher-button').click();
    await page.getByTestId('board-switcher-menu').waitFor({ state: 'hidden' });

    // 3. Light theme Single View (catches dark-on-dark modal chrome regressions)
    await page.getByTestId(`outline-artboard-${lightArtboard.id}`).click();
    await page.getByTestId('selection-action-bar').waitFor({ state: 'visible' });
    await page.getByLabel('Selection Single View').click();
    await page.getByTestId('single-view-modal').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    const lightSinglePath = join(outDir, 'light-single-view.png');
    await page.screenshot({ path: lightSinglePath });
    saved.push(lightSinglePath);
    await page.keyboard.press('Escape');
    await page.getByTestId('single-view-modal').waitFor({ state: 'hidden' });

    // 4. Light theme Prototype Mode
    await page.getByTestId('mode-prototype-btn').click();
    await page.waitForTimeout(200);
    const lightProtoPath = join(outDir, 'light-prototype.png');
    await page.screenshot({ path: lightProtoPath });
    saved.push(lightProtoPath);
    await page.getByTestId('mode-design-btn').click();
    await page.waitForTimeout(150);

    // 5. Dark theme canvas + Comments drawer
    await ensureTheme(page, 'dark');
    await page.waitForTimeout(250);
    const darkCanvasPath = join(outDir, 'dark-canvas.png');
    await page.screenshot({ path: darkCanvasPath });
    saved.push(darkCanvasPath);

    // 6. Dark theme Radial + quick-add arc
    await page.getByTestId('dock-radial-add-btn').click();
    await page.waitForTimeout(200);
    const darkRadialPath = join(outDir, 'dark-radial-plus.png');
    await page.screenshot({ path: darkRadialPath });
    saved.push(darkRadialPath);
    await page.keyboard.press('Escape');

    // 7. Dark theme Single View
    await page.getByTestId(`outline-artboard-${lightArtboard.id}`).click();
    await page.getByLabel('Selection Single View').click();
    await page.getByTestId('single-view-modal').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    const darkSinglePath = join(outDir, 'dark-single-view.png');
    await page.screenshot({ path: darkSinglePath });
    saved.push(darkSinglePath);

    // 8. Dark theme Live Compare
    await page.getByTestId('single-view-mode-live').click();
    await page.getByTestId('live-compare-base-url').fill(liveFixtureUrl);
    await page.getByTestId('live-compare-apply').click();
    await page.getByTestId('live-app-iframe').waitFor({ state: 'visible' });
    await page.waitForTimeout(250);
    const darkLivePath = join(outDir, 'dark-live-compare.png');
    await page.screenshot({ path: darkLivePath });
    saved.push(darkLivePath);
    await page.keyboard.press('Escape');
    await page.getByTestId('single-view-modal').waitFor({ state: 'hidden' });

    // 9. Light theme Live Compare
    await ensureTheme(page, 'light');
    await page.getByTestId(`outline-artboard-${lightArtboard.id}`).click();
    await page.getByTestId('selection-more-btn').click();
    await page.getByTestId('selection-live-compare-btn').click();
    await page.getByTestId('single-view-live-compare').waitFor({ state: 'visible' });
    await page.getByTestId('live-app-iframe').waitFor({ state: 'visible' });
    await page.waitForTimeout(250);
    const lightLivePath = join(outDir, 'light-live-compare.png');
    await page.screenshot({ path: lightLivePath });
    saved.push(lightLivePath);

    console.log('Visual smoke screenshots saved:');
    for (const file of saved) {
      console.log(`  - ${file}`);
    }
  } finally {
    await browser?.close();
    await new Promise((resolve) => liveFixtureServer.close(() => resolve()));
    await server.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
