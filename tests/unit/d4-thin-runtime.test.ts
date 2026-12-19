import { beforeEach, describe, expect, it } from 'vitest';
import {
  type CachedAuditEntry,
  computeIncrementalAudits,
} from '../../src/client/hooks/useBoardWorkflow.js';
import { buildIframeBridgeScript } from '../../src/client/lib/iframe-bridge.js';
import {
  auditArtboardStatic,
  clearAuditStaticCache,
  getAuditStaticCacheStats,
} from '../../src/shared/artboard-audit.js';
import {
  buildArtboardSrcdoc,
  clearHtmlRuntimeCaches,
  getHtmlRuntimeCacheStats,
} from '../../src/shared/html-runtime.js';
import type { Artboard, TweakControl } from '../../src/shared/types.js';

function makeArtboard(overrides: Partial<Artboard> = {}): Artboard {
  return {
    id: overrides.id ?? 'art-1',
    boardId: 'board-1',
    title: overrides.title ?? 'Screen 1',
    html:
      overrides.html ??
      '<!DOCTYPE html><html lang="en"><head><style>.card{color:var(--ink)}</style></head><body><main class="p-4"><h1>Revenue</h1><p>Quarterly earnings summary for Acme Studio.</p></main></body></html>',
    tokensCss: overrides.tokensCss ?? null,
    tweakControls: overrides.tweakControls ?? [],
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    width: overrides.width ?? 1280,
    height: overrides.height ?? 800,
    status: 'draft',
    currentVersionId: 'ver-1',
    idempotencyKey: null,
    viewportPreset: 'desktop',
    source: overrides.source ?? { agent: 'codex' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Design 4: cached thin srcdoc runtime, compact bridge template, and memoized audit', () => {
  beforeEach(() => {
    clearHtmlRuntimeCaches();
    clearAuditStaticCache();
  });

  it('hits full srcdoc LRU cache on identical inputs and reuses parsed HTML shell across token/CSS/bridge/pause changes', () => {
    const html =
      '<!DOCTYPE html><html lang="en"><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader"><style>.hero{background:url("/oc-assets/hero.png")}</style></head><body><main><i data-lucide="sparkles"></i><h1>Launch</h1></main></body></html>';

    const first = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      boardTokensCss: ':root { --brand: #111111; }',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      bridgeScript: 'window.__b = 1;',
      pauseAnimations: true,
      previewNavigationGuard: true,
      scrollbarMode: 'hidden',
    });

    const statsAfterFirst = getHtmlRuntimeCacheStats();
    expect(statsAfterFirst.srcdocMisses).toBe(1);
    expect(statsAfterFirst.srcdocHits).toBe(0);
    expect(statsAfterFirst.shellMisses).toBe(1);
    expect(statsAfterFirst.shellHits).toBe(0);
    expect(statsAfterFirst.originEntries).toBe(1);

    // Exact repeat hits full srcdoc cache without touching shell parser
    const second = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      boardTokensCss: ':root { --brand: #111111; }',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      bridgeScript: 'window.__b = 1;',
      pauseAnimations: true,
      previewNavigationGuard: true,
      scrollbarMode: 'hidden',
    });
    expect(second).toBe(first);
    const statsAfterSecond = getHtmlRuntimeCacheStats();
    expect(statsAfterSecond.srcdocHits).toBe(1);
    expect(statsAfterSecond.shellMisses).toBe(1);

    // Changing boardTokensCss, precompiledTailwindCss, bridgeScript, and pauseAnimations
    // MUST reuse the parsed HTML shell (no new parse5 parse!)
    const third = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      boardTokensCss: ':root { --brand: #2563eb; }',
      precompiledTailwindCss: '.p-4{padding:1rem}',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      bridgeScript: 'window.__b = 2;',
      pauseAnimations: false,
      previewNavigationGuard: true,
      scrollbarMode: 'hidden',
    });
    expect(third).toContain('--brand: #2563eb;');
    expect(third).toContain('.p-4{padding:1rem}');
    expect(third).toContain('window.__b = 2;');
    expect(third).not.toContain('data-open-canvas-layer="animation-control-js"');
    const statsAfterThird = getHtmlRuntimeCacheStats();
    expect(statsAfterThird.srcdocMisses).toBe(2);
    expect(statsAfterThird.shellMisses).toBe(1);
    expect(statsAfterThird.shellHits).toBe(1);

    // Changing assetBaseUrl MUST invalidate the parsed shell because /oc-assets/* URLs are rewritten
    const fourth = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      vendorBaseUrl: 'http://127.0.0.1:4321',
      assetBaseUrl: 'https://assets.example.com',
    });
    expect(fourth).toContain('https://assets.example.com/oc-assets/hero.png');
    expect(getHtmlRuntimeCacheStats().shellMisses).toBe(2);
  });

  it('distinguishes precompiledTailwindCss undefined vs empty string and caches cloud CSP meta', () => {
    const html = '<div class="p-4">Test</div>';
    const withBrowserTw = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      vendorBaseUrl: 'https://app.example.com',
      assetBaseUrl: 'https://assets.example.com',
      cloudCsp: true,
    });
    const withEmptyCompiled = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      vendorBaseUrl: 'https://app.example.com',
      assetBaseUrl: 'https://assets.example.com',
      cloudCsp: true,
      precompiledTailwindCss: '',
    });

    expect(withBrowserTw).toContain('/vendor/tailwindcss-browser.js');
    expect(withEmptyCompiled).not.toContain('/vendor/tailwindcss-browser.js');
    expect(withEmptyCompiled).toContain('data-open-canvas-layer="tailwind-compiled"');
    expect(getHtmlRuntimeCacheStats().cspEntries).toBe(1);
    expect(getHtmlRuntimeCacheStats().shellMisses).toBe(1);
    expect(getHtmlRuntimeCacheStats().shellHits).toBe(1);
  });

  it('does not mutate cached shell htmlAttrs when tweakControls data-attrs are toggled', () => {
    const html = '<!DOCTYPE html><html lang="en"><body><main>Hi</main></body></html>';
    const controls: TweakControl[] = [
      {
        id: 'theme',
        label: 'Theme',
        kind: 'select',
        target: { type: 'data-attr', name: 'data-theme' },
        options: [{ label: 'Dark', value: 'dark' }],
        value: 'dark',
        defaultValue: 'light',
      },
    ];

    const withAttr = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      tweakControls: controls,
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });
    const withoutAttr = buildArtboardSrcdoc({
      artboardId: 'a1',
      html,
      vendorBaseUrl: 'http://127.0.0.1:4321',
    });

    expect(withAttr).toContain('data-theme="dark"');
    expect(withoutAttr).not.toContain('data-theme="dark"');
    expect(getHtmlRuntimeCacheStats().shellMisses).toBe(1);
    expect(getHtmlRuntimeCacheStats().shellHits).toBe(1);
  });

  it('reuses cached compact bridge script template with safe artboardId escaping', () => {
    const trickyId = 'art"1\n</script>\u2028\u2029\\end';
    const script1 = buildIframeBridgeScript('art-alpha');
    const script2 = buildIframeBridgeScript(trickyId);
    const protoScript = buildIframeBridgeScript('art-proto', { initialMode: 'prototype' });

    expect(() => new Function(script1)).not.toThrow();
    expect(() => new Function(script2)).not.toThrow();
    expect(() => new Function(protoScript)).not.toThrow();

    expect(script1).toContain('var artboardId = "art-alpha";');
    expect(script1).toContain('var mode = "select";');
    expect(script2).toContain(
      `var artboardId = ${JSON.stringify('art"1\n</script>')}`.slice(0, 30),
    );
    expect(script2).not.toContain('\u2028');
    expect(script2).not.toContain('\u2029');
    expect(protoScript).toContain('var mode = "prototype";');

    // Compact output has no blank lines or leading indentation
    expect(script1).not.toMatch(/^\s+$/m);
    expect(script1).not.toMatch(/^ {2}/m);

    // Escaped inside srcdoc tag cannot break out of <script>
    const srcdoc = buildArtboardSrcdoc({
      artboardId: trickyId,
      html: '<div>Safe</div>',
      vendorBaseUrl: 'http://127.0.0.1:4321',
      bridgeScript: script2,
    });
    expect(srcdoc).not.toContain('</script>\u2028');
  });

  it('memoizes auditArtboardStatic in bounded LRU cache and preserves report identity across fresh tweakControls arrays', () => {
    const art = makeArtboard({
      id: 'a1',
      tweakControls: [
        {
          id: 'accent',
          label: 'Accent',
          kind: 'color',
          target: { type: 'css-var', name: '--accent' },
          value: '#2563eb',
          defaultValue: '#2563eb',
        },
      ],
    });
    const boardTokens = ':root { --ink: #111827; --font-sans: "Plus Jakarta Sans", sans-serif; }';

    const r1 = auditArtboardStatic(art, boardTokens);
    const r2 = auditArtboardStatic(
      { ...art, tweakControls: art.tweakControls.map((c) => ({ ...c })) },
      boardTokens,
    );
    expect(r2).toBe(r1);
    expect(getAuditStaticCacheStats().misses).toBe(1);
    expect(getAuditStaticCacheStats().hits).toBe(1);

    // Changing css-var tweak value invalidates audit cache
    const r3 = auditArtboardStatic(
      {
        ...art,
        tweakControls: [{ ...art.tweakControls[0]!, value: '#ef4444' }],
      },
      boardTokens,
    );
    expect(r3).not.toBe(r1);
    expect(getAuditStaticCacheStats().misses).toBe(2);

    // Changing neutralSkill invalidates audit cache
    const r4 = auditArtboardStatic(art, boardTokens, { neutralSkill: true });
    expect(r4).not.toBe(r1);
    expect(getAuditStaticCacheStats().misses).toBe(3);

    // computeIncrementalAudits preserves object identity even when tweakControls is a fresh equal array
    const incCache = new Map<string, CachedAuditEntry>();
    const firstMap = computeIncrementalAudits(incCache, [art], boardTokens);
    const secondMap = computeIncrementalAudits(
      incCache,
      [{ ...art, tweakControls: art.tweakControls.map((c) => ({ ...c })) }],
      boardTokens,
    );
    expect(secondMap.a1).toBe(firstMap.a1);
  });

  it('bounds auditStaticCache and parsedShellCache sizes', () => {
    for (let i = 0; i < 280; i += 1) {
      auditArtboardStatic(
        makeArtboard({
          id: `a-${i}`,
          html: `<main><h1>Screen ${i}</h1><p>Content ${i}</p></main>`,
        }),
        ':root { --ink: #111; }',
      );
    }
    expect(getAuditStaticCacheStats().entries).toBe(256);

    for (let i = 0; i < 150; i += 1) {
      buildArtboardSrcdoc({
        artboardId: `s-${i}`,
        html: `<main><h1>Doc ${i}</h1></main>`,
        vendorBaseUrl: 'http://127.0.0.1:4321',
      });
    }
    const runtimeStats = getHtmlRuntimeCacheStats();
    expect(runtimeStats.shellEntries).toBe(128);
    expect(runtimeStats.srcdocEntries).toBe(64);
  });
});
