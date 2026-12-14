import { defaultTreeAdapter, parseFragment } from 'parse5';
import { describe, expect, it } from 'vitest';
import {
  buildArtboardSrcdoc,
  isExternalCdnTailwindOrLucideScript,
  renderArtboardDocument,
} from '../../src/shared/html-runtime.js';

describe('html-runtime performance optimizations (AC-4, AC-5)', () => {
  it('omits lucide.min.js and lucideInitScript for plain HTML without lucide references (AC-4)', () => {
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-plain',
      html: '<main class="p-6"><h1>Hello World</h1></main>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });

    expect(srcdoc).not.toContain('/vendor/lucide.min.js');
    expect(srcdoc).not.toContain('createIcons');
  });

  it('includes lucide.min.js and lucideInitScript when HTML uses data-lucide or lucide (AC-4)', () => {
    const withAttr = buildArtboardSrcdoc({
      artboardId: 'art-lucide-attr',
      html: '<button><i data-lucide="home"></i> Home</button>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    expect(withAttr).toContain('src="http://127.0.0.1:4321/vendor/lucide.min.js"');
    expect(withAttr).toContain('window.lucide.createIcons');

    const withScriptRef = buildArtboardSrcdoc({
      artboardId: 'art-lucide-ref',
      html: '<div id="icon"></div><script>lucide.createIcons();</script>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    expect(withScriptRef).toContain('src="http://127.0.0.1:4321/vendor/lucide.min.js"');
    expect(withScriptRef).toContain('window.lucide.createIcons');
  });

  it('injects precompiledTailwindCss after artboardStyles and before token overrides while omitting tailwindcss-browser.js (AC-5)', () => {
    const compiledCss =
      '.bg-card{background:url("/oc-assets/abc123.png")}.x{content:"</style><script>alert(1)</script>"}';

    const srcdoc = renderArtboardDocument({
      artboard: {
        id: 'art-compiled',
        html: '<style>.custom{color:red}</style><div class="bg-card custom">Hi</div>',
        tokensCss: ':root { --brand: #111; }',
        tweakControls: [],
      },
      boardTokensCss: ':root { --board: #222; }',
      vendorBaseUrl: 'https://app.example.com',
      assetBaseUrl: 'https://assets.example.com/',
      precompiledTailwindCss: compiledCss,
    });

    expect(srcdoc).not.toContain('/vendor/tailwindcss-browser.js');
    expect(srcdoc).toContain('<style data-open-canvas-layer="tailwind-compiled">');
    expect(srcdoc).toContain('url("https://assets.example.com/oc-assets/abc123.png")');
    expect(srcdoc).toContain('<\\/style>');
    expect(srcdoc).not.toContain('</style><script>alert(1)</script>');

    const artboardStyleIdx = srcdoc.indexOf('<style>.custom{color:red}</style>');
    const compiledLayerIdx = srcdoc.indexOf('<style data-open-canvas-layer="tailwind-compiled">');
    const tweakLayerIdx = srcdoc.indexOf(
      '<style data-open-canvas-layer="artboard-tweak-defaults">',
    );
    const boardTokensIdx = srcdoc.indexOf('<style data-open-canvas-layer="board-tokens">');
    const artboardTokensIdx = srcdoc.indexOf('<style data-open-canvas-layer="artboard-tokens">');

    expect(artboardStyleIdx).toBeGreaterThan(-1);
    expect(compiledLayerIdx).toBeGreaterThan(artboardStyleIdx);
    expect(tweakLayerIdx).toBeGreaterThan(compiledLayerIdx);
    expect(boardTokensIdx).toBeGreaterThan(tweakLayerIdx);
    expect(artboardTokensIdx).toBeGreaterThan(boardTokensIdx);
  });

  it('falls back to vendorBaseUrl for /oc-assets/* rewrite when assetBaseUrl is omitted', () => {
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-fallback-base',
      html: '<div class="bg-img"></div>',
      vendorBaseUrl: 'http://127.0.0.1:4321/',
      precompiledTailwindCss: ".bg-img{background-image:url('/oc-assets/hero.webp')}",
    });

    expect(srcdoc).toContain("url('http://127.0.0.1:4321/oc-assets/hero.webp')");
  });

  it('keeps tailwindcss-browser.js when precompiledTailwindCss is omitted', () => {
    const srcdoc = buildArtboardSrcdoc({
      artboardId: 'art-runtime-tw',
      html: '<div class="p-4">Runtime</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });

    expect(srcdoc).toContain('src="http://127.0.0.1:4321/vendor/tailwindcss-browser.js"');
    expect(srcdoc).not.toContain('data-open-canvas-layer="tailwind-compiled"');
  });

  it('exports isExternalCdnTailwindOrLucideScript and distinguishes CDN Tailwind/Lucide scripts', () => {
    const frag = parseFragment(
      [
        '<script src="https://cdn.tailwindcss.com"></script>',
        '<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>',
        '<script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js"></script>',
        '<script src="/app.js"></script>',
        '<script>console.log(1)</script>',
      ].join(''),
    );

    const elements = frag.childNodes.filter(defaultTreeAdapter.isElementNode);
    expect(elements).toHaveLength(5);
    expect(isExternalCdnTailwindOrLucideScript(elements[0]!)).toBe(true);
    expect(isExternalCdnTailwindOrLucideScript(elements[1]!)).toBe(true);
    expect(isExternalCdnTailwindOrLucideScript(elements[2]!)).toBe(true);
    expect(isExternalCdnTailwindOrLucideScript(elements[3]!)).toBe(false);
    expect(isExternalCdnTailwindOrLucideScript(elements[4]!)).toBe(false);
  });
});
