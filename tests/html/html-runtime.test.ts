import { describe, expect, it } from 'vitest';
import {
  extractRootCssVariables,
  resolveEffectiveTokens,
  resolveEffectiveTweakValue,
  serializeRootTokensCss,
  upsertRootCssVariables,
} from '../../src/shared/css-tokens.js';
import { buildArtboardSrcdoc, layerBoardCss } from '../../src/shared/html-runtime.js';
import type { TweakControl } from '../../src/shared/types.js';

describe('Sandboxed artboard HTML runtime shell (FR-6, FR-9)', () => {
  it('wraps a body fragment into a full offline-capable document without mutating input', () => {
    const sourceFragment = '<main class="p-6"><i data-lucide="sparkles"></i><h1>Hello</h1></main>';
    const snapshot = sourceFragment;

    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-1',
      html: sourceFragment,
      boardTokensCss: ':root { --brand: #4f46e5; }',
      artboardTokensCss: ':root { --radius: 12px; }',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });

    expect(sourceFragment).toBe(snapshot);
    expect(srcdoc).toContain('<!DOCTYPE html>');
    expect(srcdoc).toContain('http://127.0.0.1:4321/vendor/tailwindcss-browser.js');
    expect(srcdoc).toContain('http://127.0.0.1:4321/vendor/lucide.min.js');
    expect(srcdoc).toContain('lucide.createIcons');
    expect(srcdoc).toContain('<main class="p-6">');
    expect(srcdoc).toContain('--brand: #4f46e5;');
    expect(srcdoc).toContain('--radius: 12px;');
  });

  it('extracts head styles/links, strips external Tailwind/Lucide CDN scripts, preserves inline scripts, and enforces token cascade order', () => {
    const fullDoc = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Landing</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap">
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://unpkg.com/@tailwindcss/browser@4"></script>
  <script src="https://cdn.jsdelivr.net/npm/lucide@latest/dist/umd/lucide.min.js"></script>
  <style>:root { --brand: #111111; --gap: 16px; }</style>
</head>
<body class="bg-slate-50 text-slate-900">
  <div id="hero">Hero</div>
  <script src="https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js"></script>
  <script>window.__inlineRan = true;</script>
</body>
</html>`;

    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-2',
      html: fullDoc,
      boardTokensCss: ':root { --brand: #4f46e5; }',
      artboardTokensCss: ':root { --brand: #ec4899; }',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      bridgeScript: 'window.__bridgeLoaded = true;',
    });

    // External CDN Tailwind/Lucide scripts stripped
    expect(srcdoc).not.toContain('cdn.tailwindcss.com');
    expect(srcdoc).not.toContain('unpkg.com/@tailwindcss/browser');
    expect(srcdoc).not.toContain('cdn.jsdelivr.net/npm/lucide');
    expect(srcdoc).not.toContain('unpkg.com/lucide');

    // Local vendor scripts, Google Font link, body attributes, inline script, and bridge script preserved
    expect(srcdoc).toContain('http://127.0.0.1:4321/vendor/tailwindcss-browser.js');
    expect(srcdoc).toContain('http://127.0.0.1:4321/vendor/lucide.min.js');
    expect(srcdoc).toContain('fonts.googleapis.com');
    expect(srcdoc).toContain('class="bg-slate-50 text-slate-900"');
    expect(srcdoc).toContain('window.__inlineRan = true;');
    expect(srcdoc).toContain('window.__bridgeLoaded = true;');

    // Deterministic cascade order: base -> artboard <style> -> Board.tokensCss -> Artboard.tokensCss
    const artStyleIdx = srcdoc.indexOf('--brand: #111111');
    const boardLayerIdx = srcdoc.indexOf('data-open-canvas-layer="board-tokens"');
    const artLayerIdx = srcdoc.indexOf('data-open-canvas-layer="artboard-tokens"');
    const baseLayerIdx = srcdoc.indexOf('data-open-canvas-layer="base"');
    expect(baseLayerIdx).toBeGreaterThan(-1);
    expect(artStyleIdx).toBeGreaterThan(baseLayerIdx);
    expect(boardLayerIdx).toBeGreaterThan(artStyleIdx);
    expect(artLayerIdx).toBeGreaterThan(boardLayerIdx);
  });

  it('layers board component rules under artboard styles but keeps board :root variables winning', () => {
    const boardCss =
      ':root { --ink: #111; }\n:root[data-theme="dark"] { --ink: #eee; }\n.card { padding: 4px; }';
    const layered = layerBoardCss(boardCss);
    expect(layered).toMatch(/^@layer oc-board \{[\s\S]*\.card \{ padding: 4px; \}[\s\S]*\}/);
    const unlayeredTail = layered.slice(layered.indexOf('\n}\n') + 3);
    expect(unlayeredTail).toContain(':root { --ink: #111; }');
    expect(unlayeredTail).toContain(':root[data-theme="dark"] { --ink: #eee; }');
    expect(unlayeredTail).not.toContain('.card');
    expect(layerBoardCss('  ')).toBe('  ');

    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'layered',
      html: '<div class="card">x</div>',
      boardTokensCss: boardCss,
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    const declareIdx = srcdoc.indexOf('@layer oc-board;');
    expect(declareIdx).toBeGreaterThan(-1);
    expect(declareIdx).toBeLessThan(srcdoc.indexOf('@layer oc-board {'));
  });
});

describe(':root CSS token parsing, cascade resolution, and serialization (FR-9)', () => {
  it('parses :root variables ignoring comments and classifies token kinds', () => {
    const css = `
      /* Brand palette */
      :root {
        --brand: #4f46e5;
        --accent: rgb(14, 165, 233);
        --surface: oklch(0.98 0.01 250);
        --radius-md: 12px;
        --space-lg: 1.5rem;
        --font-scale: 1.125;
        --font-display: "Inter", sans-serif;
      }
      .ignored { --not-root: 99px; }
    `;

    const parsed = extractRootCssVariables(css);
    expect(parsed.map((t) => [t.name, t.value, t.kind])).toEqual([
      ['--brand', '#4f46e5', 'color'],
      ['--accent', 'rgb(14, 165, 233)', 'color'],
      ['--surface', 'oklch(0.98 0.01 250)', 'color'],
      ['--radius-md', '12px', 'length'],
      ['--space-lg', '1.5rem', 'length'],
      ['--font-scale', '1.125', 'number'],
      ['--font-display', '"Inter", sans-serif', 'string'],
    ]);
  });

  it('merges artboard <style>, Board.tokensCss, and Artboard.tokensCss in cascade order and updates tokens cleanly', () => {
    const html = `
      <style>
        :root {
          --brand: #111111;
          --radius: 4px;
          --gap: 8px;
        }
      </style>
      <div>Hello</div>
    `;
    const boardTokens = ':root { --brand: #4f46e5; --radius: 8px; }';
    const artboardTokens = ':root { --radius: 16px; }';

    const effective = resolveEffectiveTokens(html, boardTokens, artboardTokens);
    const byName = new Map(effective.map((t) => [t.name, t]));

    expect(byName.get('--gap')).toMatchObject({ value: '8px', source: 'artboard-style' });
    expect(byName.get('--brand')).toMatchObject({ value: '#4f46e5', source: 'board-tokens' });
    expect(byName.get('--radius')).toMatchObject({ value: '16px', source: 'artboard-tokens' });

    const serialized = serializeRootTokensCss({ '--brand': '#0ea5e9', '--radius': '12px' });
    expect(serialized).toContain(':root {');
    expect(serialized).toContain('--brand: #0ea5e9;');
    expect(serialized).toContain('--radius: 12px;');

    const upserted = upsertRootCssVariables(boardTokens, {
      '--radius': '14px',
      '--font-scale': '1.2',
    });
    const reparsed = new Map(extractRootCssVariables(upserted).map((t) => [t.name, t.value]));
    expect(reparsed.get('--brand')).toBe('#4f46e5');
    expect(reparsed.get('--radius')).toBe('14px');
    expect(reparsed.get('--font-scale')).toBe('1.2');
  });

  it('hoists validated Google css2 @import into head links and strips them from inline style', () => {
    const googleCss2 = 'https://fonts.googleapis.com/css2?family=Fraunces:wght@400;700';
    const evilImport = '@import url("https://evil.example/css2?family=Inter");';
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-google-fonts',
      html: `<style>@import url("${googleCss2}");${evilImport}:root { --gap: 8px; }</style><h1>Hi</h1>`,
      boardTokensCss: `@import url("${googleCss2}");\n:root { --brand: #111; }`,
      artboardTokensCss:
        '@import url("https://fonts.googleapis.com/css?family=Inter");\n:root { --radius: 4px; }',
      vendorBaseUrl: 'http://127.0.0.1:4399',
    });

    expect(srcdoc).toContain(`<link rel="stylesheet" href="${googleCss2}">`);
    expect(srcdoc.match(new RegExp(googleCss2.replace(/[?]/g, '\\?'), 'g'))?.length).toBe(1);
    expect(srcdoc).not.toMatch(
      /<style[^>]*>[\s\S]*@import url\("https:\/\/fonts\.googleapis\.com\/css2/,
    );
    expect(srcdoc).toContain(evilImport);
    expect(srcdoc).not.toContain(
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=Inter">',
    );
  });

  it('preserves validated Google css2 @import above :root when upserting tokens', () => {
    const existing = `@import url("https://fonts.googleapis.com/css2?family=Newsreader");\n:root {\n  --brand: #111;\n}`;
    const upserted = upsertRootCssVariables(existing, { '--radius': '12px' });
    expect(
      upserted.indexOf('@import url("https://fonts.googleapis.com/css2?family=Newsreader");'),
    ).toBe(0);
    expect(upserted).toContain('--brand: #111;');
    expect(upserted).toContain('--radius: 12px;');
    expect(upserted).not.toContain('@import url("https://evil.example/x");');
  });

  it('injects bundled offline fonts, board custom fonts, and rewrites /oc-assets URLs against vendorBaseUrl', () => {
    const rawHtml = `
      <style>.hero { background-image: url('/oc-assets/111111111111111111111111.png'); }</style>
      <img src="/oc-assets/222222222222222222222222.png" alt="Hero" />
    `;
    const snapshot = rawHtml;
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-fonts',
      html: rawHtml,
      vendorBaseUrl: 'http://127.0.0.1:4399',
      boardFonts: [
        {
          id: 'font-1',
          boardId: 'board-1',
          family: 'Acme Sans',
          format: 'woff2',
          weight: '400',
          style: 'normal',
          assetKey: '333333333333333333333333.woff2',
          bytes: 1200,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });

    expect(rawHtml).toBe(snapshot);
    expect(srcdoc).toContain('data-open-canvas-layer="bundled-fonts"');
    expect(srcdoc).toContain(
      'http://127.0.0.1:4399/vendor/fonts/plus-jakarta-sans-latin-400-normal.woff2',
    );
    expect(srcdoc).toContain(
      'http://127.0.0.1:4399/vendor/fonts/instrument-serif-latin-400-normal.woff2',
    );
    expect(srcdoc).toContain(
      'http://127.0.0.1:4399/vendor/fonts/jetbrains-mono-latin-400-normal.woff2',
    );
    expect(srcdoc).toContain('http://127.0.0.1:4399/vendor/fonts/dm-sans-latin-400-normal.woff2');
    expect(srcdoc).toContain(
      'http://127.0.0.1:4399/vendor/fonts/geist-sans-latin-400-normal.woff2',
    );
    expect(srcdoc).toContain(
      'http://127.0.0.1:4399/vendor/fonts/ibm-plex-mono-latin-400-normal.woff2',
    );
    expect(srcdoc).toContain('data-open-canvas-layer="board-fonts"');
    expect(srcdoc).toContain("font-family: 'Acme Sans'");
    expect(srcdoc).toContain('http://127.0.0.1:4399/oc-assets/333333333333333333333333.woff2');
    expect(srcdoc).toContain('http://127.0.0.1:4399/oc-assets/111111111111111111111111.png');
    expect(srcdoc).toContain('src="http://127.0.0.1:4399/oc-assets/222222222222222222222222.png"');
  });

  it('resolves 4-layer css-var cascade and injects artboard-tweak-defaults + escaped data-attr on <html>', () => {
    const controls: TweakControl[] = [
      {
        id: 'gap',
        label: 'Gap',
        kind: 'slider',
        target: { type: 'css-var', name: '--gap' },
        min: 4,
        max: 48,
        step: 4,
        unit: 'px',
        value: '20px',
        defaultValue: '16px',
      },
      {
        id: 'accent',
        label: 'Accent',
        kind: 'color',
        target: { type: 'css-var', name: '--accent' },
        value: '#10b981',
        defaultValue: '#3b82f6',
      },
      {
        id: 'density',
        label: 'Density',
        kind: 'select',
        target: { type: 'data-attr', name: 'data-density' },
        options: [
          { label: 'Compact', value: 'compact' },
          { label: 'Wide', value: 'wide"x<>' },
        ],
        value: 'wide"x<>',
        defaultValue: 'compact',
      },
    ];

    const html = `<!doctype html><html lang="en" data-density="old" data-theme="light"><head><style>:root { --gap: 8px; --accent: #111111; --base-only: 2px; }</style></head><body><main>Hi</main></body></html>`;
    const boardTokens = ':root { --accent: #4f46e5; --board-only: 1px; }';
    const artboardTokens = ':root { --gap: 32px; }';

    const effective = resolveEffectiveTokens(html, boardTokens, artboardTokens, controls);
    const byName = new Map(effective.map((t) => [t.name, t]));
    expect(byName.get('--base-only')).toMatchObject({ value: '2px', source: 'artboard-style' });
    expect(byName.get('--gap')).toMatchObject({ value: '32px', source: 'artboard-tokens' });
    expect(byName.get('--accent')).toMatchObject({ value: '#4f46e5', source: 'board-tokens' });
    expect(resolveEffectiveTweakValue(controls[0]!, byName)).toBe('32px');
    expect(resolveEffectiveTweakValue(controls[1]!, byName)).toBe('#4f46e5');
    expect(resolveEffectiveTweakValue(controls[2]!, byName)).toBe('wide"x<>');

    // Also verify artboard-tweak-defaults wins over artboard <style> when board/artboard tokens omit it
    const effectiveNoOverrides = resolveEffectiveTokens(html, '', null, controls);
    const byNameNoOverrides = new Map(effectiveNoOverrides.map((t) => [t.name, t]));
    expect(byNameNoOverrides.get('--gap')).toMatchObject({
      value: '20px',
      source: 'artboard-tweak-defaults',
    });

    const snapshot = html;
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-tweaks',
      html,
      boardTokensCss: boardTokens,
      artboardTokensCss: artboardTokens,
      tweakControls: controls,
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });

    expect(html).toBe(snapshot);
    expect(srcdoc).toContain('data-open-canvas-layer="artboard-tweak-defaults"');
    const styleIdx = srcdoc.indexOf('--base-only: 2px;');
    const tweakDefaultsIdx = srcdoc.indexOf('data-open-canvas-layer="artboard-tweak-defaults"');
    const boardIdx = srcdoc.indexOf('data-open-canvas-layer="board-tokens"');
    const artIdx = srcdoc.indexOf('data-open-canvas-layer="artboard-tokens"');
    expect(styleIdx).toBeLessThan(tweakDefaultsIdx);
    expect(tweakDefaultsIdx).toBeLessThan(boardIdx);
    expect(boardIdx).toBeLessThan(artIdx);

    // data-attr merged onto <html> overriding pre-existing data-density and preserving data-theme
    expect(srcdoc).toContain('data-theme="light"');
    expect(srcdoc).toContain('data-density="wide&quot;x&lt;&gt;"');
    expect(srcdoc).not.toContain('data-density="old"');

    // Fragment HTML also gets data-attr merged onto <html>
    const fragSrcdoc = buildArtboardSrcdoc({
      artboardId: 'art-frag',
      html: '<div>Fragment</div>',
      tweakControls: controls,
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    expect(fragSrcdoc).toContain('<html lang="en" data-density="wide&quot;x&lt;&gt;">');
  });

  it('resolves /oc-assets/* and board fonts against assetBaseUrl while keeping /vendor/* on vendorBaseUrl (AC-5)', () => {
    const html = `
      <style>.bg { background-image: url('/oc-assets/111111111111111111111111.png'); }</style>
      <img src="/oc-assets/222222222222222222222222.png" alt="Rel" />
      <img src="https://assets.example.com/oc-assets/333333333333333333333333.png" alt="Abs" />
      <i data-lucide="sparkles"></i>
    `;
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-cloud-assets',
      html,
      vendorBaseUrl: 'https://app.example.com',
      assetBaseUrl: 'https://assets.example.com/',
      boardFonts: [
        {
          id: 'font-1',
          boardId: 'board-1',
          family: 'Cloud Sans',
          format: 'woff2',
          weight: '400',
          style: 'normal',
          assetKey: '444444444444444444444444.woff2',
          bytes: 1024,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    expect(srcdoc).toContain('src="https://app.example.com/vendor/tailwindcss-browser.js"');
    expect(srcdoc).toContain('src="https://app.example.com/vendor/lucide.min.js"');
    expect(srcdoc).toContain(
      "url('https://app.example.com/vendor/fonts/plus-jakarta-sans-latin-400-normal.woff2')",
    );
    expect(srcdoc).toContain(
      "url('https://assets.example.com/oc-assets/111111111111111111111111.png')",
    );
    expect(srcdoc).toContain(
      'src="https://assets.example.com/oc-assets/222222222222222222222222.png"',
    );
    expect(srcdoc).toContain(
      'src="https://assets.example.com/oc-assets/333333333333333333333333.png"',
    );
    expect(srcdoc).not.toContain('https://assets.example.comhttps://');
    expect(srcdoc).toContain(
      "url('https://assets.example.com/oc-assets/444444444444444444444444.woff2')",
    );
    expect(srcdoc).not.toContain('Content-Security-Policy');
  });

  it('injects strict cloud CSP meta tag right after charset when cloudCsp is true (AC-6)', () => {
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-cloud-csp',
      html: '<div class="p-4">Cloud</div>',
      vendorBaseUrl: 'https://app.example.com',
      assetBaseUrl: 'https://assets.example.com',
      cloudCsp: true,
    });

    expect(srcdoc).toContain(
      '<meta charset="UTF-8" />\n  <meta http-equiv="Content-Security-Policy"',
    );
    expect(srcdoc).toContain("default-src 'none'");
    expect(srcdoc).toContain("script-src 'unsafe-inline' https://app.example.com");
    expect(srcdoc).toContain(
      'img-src data: blob: https://assets.example.com https://app.example.com https:',
    );
    expect(srcdoc).toContain(
      'font-src data: https://app.example.com https://assets.example.com https://fonts.gstatic.com',
    );
    expect(srcdoc).toContain("connect-src 'none'");
    expect(srcdoc).toContain("form-action 'none'");
    expect(srcdoc).toContain("frame-src 'none'");
  });

  it('injects preview-nav-guard script only when previewNavigationGuard is true (AC-1, AC-2, AC-4)', () => {
    const defaultSrcdoc = buildArtboardSrcdoc({
      artboardId: 'art-default-nav',
      html: '<a href="/pricing">Pricing</a><a href="#features">Features</a>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    expect(defaultSrcdoc).not.toContain('data-open-canvas-layer="preview-nav-guard"');

    const disabledSrcdoc = buildArtboardSrcdoc({
      artboardId: 'art-disabled-nav',
      html: '<a href="/pricing">Pricing</a>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      previewNavigationGuard: false,
    });
    expect(disabledSrcdoc).not.toContain('data-open-canvas-layer="preview-nav-guard"');

    const guardedSrcdoc = buildArtboardSrcdoc({
      artboardId: 'art-guarded-nav',
      html: '<a href="/pricing">Pricing</a><a href="#features">Features</a>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      previewNavigationGuard: true,
    });
    expect(guardedSrcdoc).toContain('data-open-canvas-layer="preview-nav-guard"');
    expect(guardedSrcdoc).not.toContain('data-open-canvas-artboard=');
    expect(guardedSrcdoc).toContain('a[href], area[href]');
    expect(guardedSrcdoc).toContain('scrollIntoView');
    expect(guardedSrcdoc).toContain("addEventListener('submit'");
  });

  it('injects scrollbar-control CSS for hidden and thin modes while keeping default untouched and layering light canvas ground', () => {
    const defaultSrcdoc = buildArtboardSrcdoc({
      artboardId: 'art-sb-default',
      html: '<div>Default</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    expect(defaultSrcdoc).not.toContain('data-open-canvas-layer="scrollbar-control"');
    expect(defaultSrcdoc).toContain('@layer oc-default;\n@layer oc-board;');
    expect(defaultSrcdoc).toContain('@layer oc-default { :root { color-scheme: light; } }');
    expect(defaultSrcdoc).not.toContain(':where(html)');

    const hiddenSrcdoc = buildArtboardSrcdoc({
      artboardId: 'art-sb-hidden',
      html: '<div>Hidden</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      scrollbarMode: 'hidden',
    });
    expect(hiddenSrcdoc).toContain('data-open-canvas-layer="scrollbar-control"');
    expect(hiddenSrcdoc).toContain('scrollbar-width: none;');
    expect(hiddenSrcdoc).toContain('::-webkit-scrollbar');

    const thinSrcdoc = buildArtboardSrcdoc({
      artboardId: 'art-sb-thin',
      html: '<div>Thin</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      scrollbarMode: 'thin',
    });
    expect(thinSrcdoc).toContain('data-open-canvas-layer="scrollbar-control"');
    expect(thinSrcdoc).toContain('scrollbar-width: thin;');
    expect(thinSrcdoc).toContain('width: 6px;');
  });
});
