import { describe, expect, it } from 'vitest';
import {
  type ArtboardRenderInputs,
  createCommittedArtboardState,
  parseArtboardStructure,
  planArtboardUpdate,
} from '../../src/client/lib/artboard-patch-plan.js';
import { buildIframeBridgeScript } from '../../src/client/lib/iframe-bridge.js';

function makeInputs(overrides: Partial<ArtboardRenderInputs> = {}): ArtboardRenderInputs {
  return {
    artboardId: overrides.artboardId ?? 'art-1',
    html:
      overrides.html ??
      `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Dashboard</title>
  <style>.card { color: red; }</style>
</head>
<body class="bg-slate-950 text-white">
  <main id="app" class="p-6">
    <h1 class="text-2xl">Hello World</h1>
    <img src="/oc-assets/hero.png" alt="Hero" />
    <i data-lucide="activity" class="w-4 h-4"></i>
  </main>
</body>
</html>`,
    boardTokensCss: overrides.boardTokensCss ?? ':root { --brand: #0ea5e9; }',
    artboardTokensCss: overrides.artboardTokensCss ?? ':root { --radius: 8px; }',
    tweakControls: overrides.tweakControls ?? [],
    boardFonts: overrides.boardFonts,
    vendorBaseUrl: overrides.vendorBaseUrl ?? 'http://127.0.0.1:4100',
    assetBaseUrl: overrides.assetBaseUrl ?? null,
    cloudCsp: overrides.cloudCsp ?? false,
    precompiledTailwindCss:
      'precompiledTailwindCss' in overrides
        ? overrides.precompiledTailwindCss
        : '.p-6 { padding: 1.5rem; }',
  };
}

describe('iframe-bridge live patch script generation', () => {
  it('compiles bridge script including patch helpers as valid JavaScript', () => {
    const script = buildIframeBridgeScript('art-1');
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain('oc:patch-document');
    expect(script).toContain('oc:patch-applied');
    expect(script).toContain('ocApplyPatchDocument');
    expect(script).toContain('ocMorphChildren');
    expect(script).toContain('ocIsMatchingLucideIcon');
    expect(script).toContain('ocSyncArtboardStyles');
  });

  it('protects overlays and scripts while patching body and styles', () => {
    const script = buildIframeBridgeScript('art-1');
    expect(script).toContain('data-open-canvas-overlay');
    expect(script).toContain('ocIsProtectedBodyChild');
    expect(script).toContain("layerName !== 'tailwind-compiled'");
    expect(script).toContain("name.indexOf('data-open-canvas-') === 0");
  });
});

describe('artboard-patch-plan', () => {
  it('parses full document structure, extracts styles, rewrites /oc-assets/, and strips scripts from bodyHtml', () => {
    const html = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <title>Test</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>.a { background: url('/oc-assets/bg.png'); }</style>
</head>
<body class="p-4">
  <img src="/oc-assets/pic.png" alt="pic" />
  <style>.b { color: blue; }</style>
  <script>console.log('hi');</script>
  <i data-lucide="home"></i>
</body>
</html>`;
    const structure = parseArtboardStructure(html, 'http://127.0.0.1:4100');
    expect(structure.needsLucide).toBe(true);
    expect(structure.bodyAttrs).toEqual({ class: 'p-4' });
    expect(structure.bodyHtml).toContain('http://127.0.0.1:4100/oc-assets/pic.png');
    expect(structure.bodyHtml).not.toContain('<script');
    expect(structure.bodyHtml).not.toContain('<style');
    expect(structure.artboardStyles).toHaveLength(2);
    expect(structure.artboardStyles[0]?.css).toContain('http://127.0.0.1:4100/oc-assets/bg.png');
    expect(structure.artboardStyles[1]?.css).toContain('.b { color: blue; }');
    expect(structure.scriptsSignature).toContain("console.log('hi')");
    expect(structure.scriptsSignature).not.toContain('cdn.tailwindcss.com');
  });

  it('returns noop when nothing changed', () => {
    const inputs = makeInputs();
    const committed = createCommittedArtboardState(inputs);
    const plan = planArtboardUpdate(committed, inputs, {
      isReady: true,
      isVirtualized: false,
      patchId: 'p-1',
    });
    expect(plan.kind).toBe('noop');
  });

  it('plans mode: styles patch for tokensCss, boardTokensCss, precompiledTailwindCss, and tweakControls edits', () => {
    const base = makeInputs();
    const committed = createCommittedArtboardState(base);

    const tokenPlan = planArtboardUpdate(
      committed,
      makeInputs({ artboardTokensCss: ':root { --radius: 16px; }' }),
      { isReady: true, isVirtualized: false, patchId: 'p-1' },
    );
    expect(tokenPlan.kind).toBe('patch');
    if (tokenPlan.kind !== 'patch') return;
    expect(tokenPlan.mode).toBe('styles');
    expect(tokenPlan.message.mode).toBe('styles');
    expect(tokenPlan.message.styles).toEqual({
      'artboard-tokens': ':root { --radius: 16px; }',
    });

    const boardPlan = planArtboardUpdate(
      tokenPlan.nextState,
      makeInputs({
        artboardTokensCss: ':root { --radius: 16px; }',
        boardTokensCss: ':root { --brand: #10b981; }',
        precompiledTailwindCss: '.p-6 { padding: 1.5rem; } .p-8 { padding: 2rem; }',
      }),
      { isReady: true, isVirtualized: false, patchId: 'p-2' },
    );
    expect(boardPlan.kind).toBe('patch');
    if (boardPlan.kind !== 'patch') return;
    expect(boardPlan.mode).toBe('styles');
    expect(boardPlan.message.styles?.['board-tokens']).toContain('@layer oc-board');
    expect(boardPlan.message.styles?.['board-tokens']).toContain('--brand: #10b981');
    expect(boardPlan.message.styles?.['tailwind-compiled']).toContain('.p-8');

    // Add and then remove a data-attr tweak control
    const tweakAddPlan = planArtboardUpdate(
      boardPlan.nextState,
      makeInputs({
        artboardTokensCss: ':root { --radius: 16px; }',
        boardTokensCss: ':root { --brand: #10b981; }',
        precompiledTailwindCss: '.p-6 { padding: 1.5rem; } .p-8 { padding: 2rem; }',
        tweakControls: [
          {
            id: 'theme',
            label: 'Theme',
            kind: 'select',
            value: 'ocean',
            defaultValue: 'default',
            options: [
              { label: 'Default', value: 'default' },
              { label: 'Ocean', value: 'ocean' },
            ],
            target: { type: 'data-attr', name: 'data-theme' },
          },
          {
            id: 'accent',
            label: 'Accent',
            kind: 'color',
            value: '#ff0055',
            defaultValue: '#0ea5e9',
            target: { type: 'css-var', name: '--accent' },
          },
        ],
      }),
      { isReady: true, isVirtualized: false, patchId: 'p-3' },
    );
    expect(tweakAddPlan.kind).toBe('patch');
    if (tweakAddPlan.kind !== 'patch') return;
    expect(tweakAddPlan.mode).toBe('styles');
    expect(tweakAddPlan.message.dataAttrs).toEqual({ 'data-theme': 'ocean' });
    expect(tweakAddPlan.message.styles?.['artboard-tweak-defaults']).toContain('--accent: #ff0055');

    const tweakRemovePlan = planArtboardUpdate(
      tweakAddPlan.nextState,
      makeInputs({
        artboardTokensCss: ':root { --radius: 16px; }',
        boardTokensCss: ':root { --brand: #10b981; }',
        precompiledTailwindCss: '.p-6 { padding: 1.5rem; } .p-8 { padding: 2rem; }',
        tweakControls: [],
      }),
      { isReady: true, isVirtualized: false, patchId: 'p-4' },
    );
    expect(tweakRemovePlan.kind).toBe('patch');
    if (tweakRemovePlan.kind !== 'patch') return;
    expect(tweakRemovePlan.message.dataAttrs).toEqual({ 'data-theme': null });
  });

  it('plans mode: body patch for copy edits, class edits, and inline style edits without reloading', () => {
    const base = makeInputs();
    const committed = createCommittedArtboardState(base);

    const copyHtml = base.html.replace('Hello World', 'Updated Headline');
    const copyPlan = planArtboardUpdate(committed, makeInputs({ html: copyHtml }), {
      isReady: true,
      isVirtualized: false,
      patchId: 'p-1',
    });
    expect(copyPlan.kind).toBe('patch');
    if (copyPlan.kind !== 'patch') return;
    expect(copyPlan.mode).toBe('body');
    if (copyPlan.message.mode !== 'body') return;
    expect(copyPlan.message.bodyHtml).toContain('Updated Headline');
    expect(copyPlan.message.artboardStyles).toBeUndefined();
    expect(copyPlan.message.styles).toBeUndefined();

    const classAndStyleHtml = copyHtml
      .replace('class="p-6"', 'class="p-8"')
      .replace('.card { color: red; }', '.card { color: green; }');
    const classPlan = planArtboardUpdate(
      copyPlan.nextState,
      makeInputs({
        html: classAndStyleHtml,
        precompiledTailwindCss: '.p-8 { padding: 2rem; }',
      }),
      { isReady: true, isVirtualized: false, patchId: 'p-2' },
    );
    expect(classPlan.kind).toBe('patch');
    if (classPlan.kind !== 'patch' || classPlan.message.mode !== 'body') return;
    expect(classPlan.message.bodyHtml).toContain('class="p-8"');
    expect(classPlan.message.artboardStyles?.[0]?.css).toContain('color: green');
    expect(classPlan.message.prevArtboardStyles).toEqual(['.card { color: red; }']);
    expect(classPlan.message.styles?.['tailwind-compiled']).toContain('.p-8');
  });

  it('supports live patching when both prev and next stay in browser-JIT fallback mode', () => {
    const base = makeInputs({ precompiledTailwindCss: undefined });
    const committed = createCommittedArtboardState(base);
    const plan = planArtboardUpdate(
      committed,
      makeInputs({
        html: base.html.replace('Hello World', 'No Reload Fallback'),
        precompiledTailwindCss: undefined,
      }),
      { isReady: true, isVirtualized: false, patchId: 'p-1' },
    );
    expect(plan.kind).toBe('patch');
    if (plan.kind === 'patch') {
      expect(plan.mode).toBe('body');
    }
  });

  it('falls back to reload on incompatible changes', () => {
    const base = makeInputs();
    const committed = createCommittedArtboardState(base);

    // Not ready yet
    expect(
      planArtboardUpdate(committed, makeInputs({ artboardTokensCss: ':root{--a:1}' }), {
        isReady: false,
        isVirtualized: false,
        patchId: 'p-1',
      }),
    ).toEqual({ kind: 'reload', reason: 'not-ready' });

    // Switching tailwind compiled -> browser JIT
    expect(
      planArtboardUpdate(committed, makeInputs({ precompiledTailwindCss: undefined }), {
        isReady: true,
        isVirtualized: false,
        patchId: 'p-2',
      }),
    ).toEqual({ kind: 'reload', reason: 'tailwind-mode-switch' });

    // Script added in body
    expect(
      planArtboardUpdate(
        committed,
        makeInputs({ html: base.html.replace('</main>', '<script>window.x=1</script></main>') }),
        { isReady: true, isVirtualized: false, patchId: 'p-3' },
      ),
    ).toEqual({ kind: 'reload', reason: 'scripts-changed' });

    // Head link changed
    expect(
      planArtboardUpdate(
        committed,
        makeInputs({
          html: base.html.replace(
            '<title>Dashboard</title>',
            '<title>Dashboard</title><link rel="stylesheet" href="https://example.com/a.css" />',
          ),
        }),
        { isReady: true, isVirtualized: false, patchId: 'p-4' },
      ),
    ).toEqual({ kind: 'reload', reason: 'head-changed' });

    // Lucide added when not previously loaded
    const noLucide = makeInputs({
      html: '<!DOCTYPE html><html lang="en"><head></head><body><h1>Hi</h1></body></html>',
    });
    const noLucideCommitted = createCommittedArtboardState(noLucide);
    expect(
      planArtboardUpdate(
        noLucideCommitted,
        makeInputs({
          html: '<!DOCTYPE html><html lang="en"><head></head><body><h1>Hi</h1><i data-lucide="star"></i></body></html>',
        }),
        { isReady: true, isVirtualized: false, patchId: 'p-5' },
      ),
    ).toEqual({ kind: 'reload', reason: 'lucide-added' });

    // Google font URL hoisted from tokensCss changed
    expect(
      planArtboardUpdate(
        committed,
        makeInputs({
          artboardTokensCss:
            "@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap');\n:root { --radius: 8px; }",
        }),
        { isReady: true, isVirtualized: false, patchId: 'p-6' },
      ),
    ).toEqual({ kind: 'reload', reason: 'google-fonts' });

    // CSP changed
    expect(
      planArtboardUpdate(committed, makeInputs({ cloudCsp: true }), {
        isReady: true,
        isVirtualized: false,
        patchId: 'p-7',
      }),
    ).toEqual({ kind: 'reload', reason: 'csp' });
  });

  it('reloads on body HTML edits when the artboard contains inline scripts so JS-generated DOM survives', () => {
    const scripted = makeInputs({
      html: `<main><h1 id="headline">Original</h1><div id="dyn-root"></div></main><script>document.getElementById('dyn-root').innerHTML='<p id="dyn-copy">Generated by JS</p>';</script>`,
      precompiledTailwindCss: undefined,
    });
    const committed = createCommittedArtboardState(scripted);

    // HTML edit on scripted artboard must reload so inline script re-runs cleanly
    expect(
      planArtboardUpdate(
        committed,
        makeInputs({
          html: scripted.html.replace('Original', 'Updated'),
          precompiledTailwindCss: undefined,
        }),
        { isReady: true, isVirtualized: false, patchId: 'p-script-html' },
      ),
    ).toEqual({ kind: 'reload', reason: 'has-scripts' });

    // Token-only edits on scripted artboards still live-patch with zero reload
    const stylePlan = planArtboardUpdate(
      committed,
      makeInputs({
        html: scripted.html,
        precompiledTailwindCss: undefined,
        artboardTokensCss: ':root { --brand: #be123c; }',
      }),
      { isReady: true, isVirtualized: false, patchId: 'p-script-tokens' },
    );
    expect(stylePlan.kind).toBe('patch');
    if (stylePlan.kind === 'patch') {
      expect(stylePlan.mode).toBe('styles');
    }
  });
});
