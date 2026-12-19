import { describe, expect, it } from 'vitest';
import {
  clearCompiledCssCache,
  compileArtboardTailwindCss,
  getCompiledCssCacheSize,
  getCustomCompilerCacheSize,
  MAX_CACHE_ENTRIES,
  MAX_COMPILER_CACHE_ENTRIES,
  prewarmArtboardTailwindCss,
  prewarmTailwindCompiler,
  scheduleArtboardTailwindPrewarm,
} from '../../src/server/tailwind-compiler.js';

describe('tailwind-compiler (AC-5, AC-6)', () => {
  it('compiles utility classes, responsive/hover variants, and arbitrary values', async () => {
    clearCompiledCssCache();
    const html = `
      <div class="bg-blue-500 p-4 text-white md:flex hover:bg-slate-900 bg-[#123456]">
        Hello
      </div>
    `;
    const result = await compileArtboardTailwindCss(html);
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;

    expect(result.css).toContain('bg-blue-500');
    expect(result.css).toContain('padding');
    expect(result.css).toContain('md\\:flex');
    expect(result.css).toContain('hover\\:bg-slate-900');
    expect(result.css).toContain('#123456');
    expect(result.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('supports inline <style type="text/tailwindcss"> custom theme tokens', async () => {
    clearCompiledCssCache();
    const html = `
      <style type="text/tailwindcss">
        @theme {
          --color-brand: #ff00aa;
        }
      </style>
      <div class="bg-brand p-2">Branded</div>
    `;
    const result = await compileArtboardTailwindCss(html);
    expect(result.eligible).toBe(true);
    if (!result.eligible) return;

    expect(result.css).toContain('#ff00aa');
    expect(result.css).toContain('bg-brand');
  });

  it('allows external CDN Tailwind and Lucide script tags while rejecting non-CDN scripts', async () => {
    clearCompiledCssCache();
    const cdnHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <script src="https://cdn.tailwindcss.com"></script>
          <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js"></script>
        </head>
        <body>
          <div class="p-4 text-emerald-500"><i data-lucide="check"></i></div>
        </body>
      </html>
    `;
    const ok = await compileArtboardTailwindCss(cdnHtml);
    expect(ok.eligible).toBe(true);

    const inlineScript = await compileArtboardTailwindCss(
      '<div class="p-4">Hi</div><script>window.x = 1;</script>',
    );
    expect(inlineScript).toEqual({ eligible: false, reason: 'has_script' });

    const localSrcScript = await compileArtboardTailwindCss(
      '<div class="p-4">Hi</div><script src="/vendor/custom.js"></script>',
    );
    expect(localSrcScript).toEqual({ eligible: false, reason: 'has_script' });
  });

  it('stays eligible when Google css2 @import is present and rejects other external CSS @import', async () => {
    clearCompiledCssCache();
    const googleCss2 = await compileArtboardTailwindCss(
      '<style type="text/tailwindcss">@import url("https://fonts.googleapis.com/css2?family=Inter"); @theme { --color-brand: #111; }</style><div class="bg-brand p-4">Hi</div>',
    );
    expect(googleCss2.eligible).toBe(true);
    if (googleCss2.eligible) {
      expect(googleCss2.css).toContain('#111');
    }

    const extImport = await compileArtboardTailwindCss(
      '<style>@import url("https://evil.example/theme.css");</style><div class="p-4">Hi</div>',
    );
    expect(extImport).toEqual({ eligible: false, reason: 'external_css_import' });

    const malformed = await compileArtboardTailwindCss(
      '<style type="text/tailwindcss">@utility broken { ;;; {{{ </style><div class="p-4">Hi</div>',
    );
    expect(malformed.eligible).toBe(false);
    if (!malformed.eligible) {
      expect(malformed.reason).toBe('compile_error');
    }

    const siblingTraversal = await compileArtboardTailwindCss(
      '<style type="text/tailwindcss">@import "tailwindcss/../tailwindcss-sibling/file.css";</style><div class="p-4">Hi</div>',
    );
    expect(siblingTraversal).toEqual({ eligible: false, reason: 'compile_error' });
  });

  it('shares cache entries across copy edits and reordered class lists, and bounds LRU at MAX_CACHE_ENTRIES (256)', async () => {
    clearCompiledCssCache();
    expect(MAX_CACHE_ENTRIES).toBe(256);

    const first = await compileArtboardTailwindCss(
      '<div class="p-1 text-white bg-blue-500">Hello</div>',
    );
    const copyEdit = await compileArtboardTailwindCss(
      '<div class="p-1 text-white bg-blue-500">Completely different copy!</div>',
    );
    const reordered = await compileArtboardTailwindCss(
      '<div class="bg-blue-500 p-1 text-white p-1">Reordered & duped</div>',
    );
    expect(copyEdit).toEqual(first);
    expect(reordered).toEqual(first);
    expect(getCompiledCssCacheSize()).toBe(1);

    for (let i = 1; i <= MAX_CACHE_ENTRIES + 10; i += 1) {
      await compileArtboardTailwindCss(`<div class="p-2 m-[${i}px]">item-${i}</div>`);
    }
    expect(getCompiledCssCacheSize()).toBe(MAX_CACHE_ENTRIES);
  });

  it('caches custom @theme compilers in a bounded LRU and deduplicates in-flight compiles', async () => {
    clearCompiledCssCache();
    expect(MAX_COMPILER_CACHE_ENTRIES).toBe(32);

    // Whitespace-only text/tailwindcss block reuses base compiler
    const emptyStyle = await compileArtboardTailwindCss(
      '<style type="text/tailwindcss">   </style><div class="p-3">Empty</div>',
    );
    expect(emptyStyle.eligible).toBe(true);
    expect(getCustomCompilerCacheSize()).toBe(0);

    // Same @theme with different classes/whitespace reuses 1 custom compiler
    const themedA = await compileArtboardTailwindCss(
      '<style type="text/tailwindcss">\n  @theme { --color-brand: #0ea5e9; }\n</style><div class="bg-brand p-2">A</div>',
    );
    const themedB = await compileArtboardTailwindCss(
      '<style type="text/tailwindcss">@theme { --color-brand: #0ea5e9; }</style><div class="text-brand p-4">B</div>',
    );
    expect(themedA.eligible).toBe(true);
    expect(themedB.eligible).toBe(true);
    expect(getCustomCompilerCacheSize()).toBe(1);

    // Bound custom compiler LRU at MAX_COMPILER_CACHE_ENTRIES
    for (let i = 0; i < MAX_COMPILER_CACHE_ENTRIES + 5; i += 1) {
      await compileArtboardTailwindCss(
        `<style type="text/tailwindcss">@theme { --color-c${i}: #${i.toString(16).padStart(6, '0')}; }</style><div class="p-1">x</div>`,
      );
    }
    expect(getCustomCompilerCacheSize()).toBe(MAX_COMPILER_CACHE_ENTRIES);

    // Concurrent identical compiles dedupe and populate a single cache entry
    clearCompiledCssCache();
    const [r1, r2, r3] = await Promise.all([
      compileArtboardTailwindCss('<div class="flex gap-2 p-5">One</div>'),
      compileArtboardTailwindCss('<div class="p-5 flex gap-2">Two</div>'),
      compileArtboardTailwindCss('<div class="gap-2 p-5 flex">Three</div>'),
    ]);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
    expect(getCompiledCssCacheSize()).toBe(1);
  });

  it('prewarms base compiler and artboard HTML safely without throwing on ineligible input', async () => {
    clearCompiledCssCache();
    await prewarmTailwindCompiler();
    await prewarmArtboardTailwindCss('<div class="p-6 rounded-xl bg-slate-900">Warm</div>');
    expect(getCompiledCssCacheSize()).toBe(1);

    // Ineligible HTML and empty strings resolve silently
    await expect(prewarmArtboardTailwindCss('')).resolves.toBeUndefined();
    await expect(
      prewarmArtboardTailwindCss('<div class="p-1"></div><script>alert(1)</script>'),
    ).resolves.toBeUndefined();
    expect(getCompiledCssCacheSize()).toBe(1);

    scheduleArtboardTailwindPrewarm([
      '<div class="p-7 text-emerald-600">Scheduled 1</div>',
      '<div class="p-7 text-emerald-600">Scheduled 1</div>',
      '',
    ]);
    await new Promise((r) => setTimeout(r, 25));
    expect(getCompiledCssCacheSize()).toBe(2);
  });
});
