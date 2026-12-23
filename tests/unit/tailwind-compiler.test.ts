import { afterEach, describe, expect, it } from 'vitest';
import {
  clearCompiledCssCache,
  compileArtboardTailwindCss,
  configureTailwindCompilerPool,
  getCachedCompiledArtboardTailwindCss,
  getCompiledCssCacheSize,
  getCustomCompilerCacheSize,
  MAX_CACHE_ENTRIES,
  MAX_COMPILER_CACHE_ENTRIES,
  prewarmArtboardTailwindCss,
  prewarmTailwindCompiler,
  scheduleArtboardTailwindPrewarm,
  setCompiledCssCacheMaxEntriesForTest,
  shutdownTailwindCompilerPool,
} from '../../src/server/tailwind-compiler.js';
import {
  DEFAULT_TAILWIND_COMPILE_TIMEOUT_MS,
  MAX_PENDING_JOBS,
  TailwindWorkerPool,
} from '../../src/server/tailwind-worker-pool.js';

describe('tailwind-compiler (AC-2, AC-3, AC-5, AC-6)', () => {
  afterEach(async () => {
    setCompiledCssCacheMaxEntriesForTest(null);
    await shutdownTailwindCompilerPool();
    configureTailwindCompilerPool({ workerCount: 2 });
    clearCompiledCssCache();
  });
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

  it('shares cache entries across copy edits and reordered class lists, and bounds LRU at MAX_CACHE_ENTRIES (2000)', async () => {
    clearCompiledCssCache();
    expect(MAX_CACHE_ENTRIES).toBe(2000);
    setCompiledCssCacheMaxEntriesForTest(12);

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

    for (let i = 1; i <= 20; i += 1) {
      await compileArtboardTailwindCss(`<div class="p-2 m-[${i}px]">item-${i}</div>`);
    }
    expect(getCompiledCssCacheSize()).toBe(12);
    // Oldest entry evicted, newest entry retained synchronously
    expect(
      getCachedCompiledArtboardTailwindCss('<div class="p-1 text-white bg-blue-500">Hello</div>'),
    ).toBeUndefined();
    expect(
      getCachedCompiledArtboardTailwindCss('<div class="p-2 m-[20px]">item-20</div>')?.eligible,
    ).toBe(true);
  });

  it('caches custom @theme compilers in a bounded LRU (in-process mode) and deduplicates in-flight compiles', async () => {
    configureTailwindCompilerPool({ workerCount: 0 });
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

  it('produces identical CSS and SHA-256 hash between worker pool (2) and in-process mode (AC-2)', async () => {
    const html = `
      <style type="text/tailwindcss">
        @theme { --color-brand: #2563eb; }
      </style>
      <div class="bg-brand p-6 rounded-xl text-white md:grid hover:opacity-90">Parity</div>
    `;

    configureTailwindCompilerPool({ workerCount: 0 });
    clearCompiledCssCache();
    const inProcess = await compileArtboardTailwindCss(html);
    expect(inProcess.eligible).toBe(true);

    configureTailwindCompilerPool({ workerCount: 2 });
    clearCompiledCssCache();
    const pooled = await compileArtboardTailwindCss(html);
    expect(pooled).toEqual(inProcess);
    expect(getCachedCompiledArtboardTailwindCss(html)).toEqual(inProcess);
  });

  it('keeps main-thread timer ticks responsive during concurrent worker compiles and safely prewarms/clears (AC-2)', async () => {
    configureTailwindCompilerPool({ workerCount: 2 });
    clearCompiledCssCache();

    // Prewarm racing with shutdown must never reject
    const prewarmPromise = prewarmTailwindCompiler();
    await shutdownTailwindCompilerPool();
    await expect(prewarmPromise).resolves.toBeUndefined();

    configureTailwindCompilerPool({ workerCount: 2 });
    await prewarmTailwindCompiler();

    let maxLagMs = 0;
    let lastTick = performance.now();
    const interval = setInterval(() => {
      const now = performance.now();
      const lag = now - lastTick - 10;
      if (lag > maxLagMs) {
        maxLagMs = lag;
      }
      lastTick = now;
    }, 10);

    try {
      const jobs = Array.from({ length: 6 }, (_, idx) =>
        compileArtboardTailwindCss(
          `<style type="text/tailwindcss">@theme { --color-t${idx}: #0${idx}a5e9; }</style><div class="bg-t${idx} p-${idx + 1} m-[${idx}px]">${idx}</div>`,
        ),
      );
      const results = await Promise.all(jobs);
      expect(results.every((r) => r.eligible)).toBe(true);
      expect(getCompiledCssCacheSize()).toBe(6);
    } finally {
      clearInterval(interval);
    }

    // Event loop should not suffer a long synchronous stall from Tailwind compilation
    expect(maxLagMs).toBeLessThan(500);

    clearCompiledCssCache();
    expect(getCompiledCssCacheSize()).toBe(0);
    expect(
      getCachedCompiledArtboardTailwindCss(
        '<style type="text/tailwindcss">@theme { --color-t0: #00a5e9; }</style><div class="bg-t0 p-1 m-[0px]">0</div>',
      ),
    ).toBeUndefined();
  });

  it('resolves uncached compile_error on worker crash, timeout, and queue overflow and replaces workers lazily (AC-3)', async () => {
    expect(MAX_PENDING_JOBS).toBe(512);
    expect(DEFAULT_TAILWIND_COMPILE_TIMEOUT_MS).toBe(10_000);

    // Worker crash mid-job
    const crashScript = `data:text/javascript,${encodeURIComponent(`
      import { parentPort } from 'node:worker_threads';
      let count = 0;
      parentPort.on('message', (msg) => {
        if (msg.type === 'compile') {
          if (msg.candidates.includes('trigger-crash')) {
            process.exit(1);
          }
          parentPort.postMessage({ type: 'result', id: msg.id, ok: true, css: '.ok{}', hash: 'abc' });
        } else if (msg.type === 'reset') {
          parentPort.postMessage({ type: 'reset_done', id: msg.id });
        }
      });
    `)}`;
    const crashPool = new TailwindWorkerPool({
      workerCount: 1,
      workerScriptUrl: new URL(crashScript),
      inProcessCompile: async () => ({ eligible: true, css: '.fallback{}', hash: 'fb' }),
      inProcessPrewarm: async () => undefined,
    });
    try {
      const crashed = await crashPool.compile({
        styleInput: '',
        styleKey: 'base',
        candidates: ['trigger-crash'],
      });
      expect(crashed).toEqual({ eligible: false, reason: 'compile_error' });

      // Next job lazily spawns a replacement worker
      const recovered = await crashPool.compile({
        styleInput: '',
        styleKey: 'base',
        candidates: ['p-4'],
      });
      expect(recovered).toEqual({ eligible: true, css: '.ok{}', hash: 'abc' });
    } finally {
      await crashPool.shutdown();
    }

    // Compile timeout terminates hung worker and replaces lazily
    const hangScript = `data:text/javascript,${encodeURIComponent(`
      import { parentPort } from 'node:worker_threads';
      parentPort.on('message', (msg) => {
        if (msg.type === 'compile' && msg.candidates.includes('trigger-hang')) {
          return; // never reply
        }
        if (msg.type === 'compile') {
          parentPort.postMessage({ type: 'result', id: msg.id, ok: true, css: '.recovered{}', hash: 'rec' });
        }
      });
    `)}`;
    const timeoutPool = new TailwindWorkerPool({
      workerCount: 1,
      compileTimeoutMs: 60,
      workerScriptUrl: new URL(hangScript),
      inProcessCompile: async () => ({ eligible: true, css: '.fallback{}', hash: 'fb' }),
      inProcessPrewarm: async () => undefined,
    });
    try {
      const timedOut = await timeoutPool.compile({
        styleInput: '',
        styleKey: 'base',
        candidates: ['trigger-hang'],
      });
      expect(timedOut).toEqual({ eligible: false, reason: 'compile_error' });

      const recovered = await timeoutPool.compile({
        styleInput: '',
        styleKey: 'base',
        candidates: ['p-4'],
      });
      expect(recovered).toEqual({ eligible: true, css: '.recovered{}', hash: 'rec' });
    } finally {
      await timeoutPool.shutdown();
    }

    // Queue overflow when pending queue exceeds maxPendingJobs
    const slowScript = `data:text/javascript,${encodeURIComponent(`
      import { parentPort } from 'node:worker_threads';
      parentPort.on('message', (msg) => {
        if (msg.type === 'compile') {
          setTimeout(() => {
            parentPort.postMessage({ type: 'result', id: msg.id, ok: true, css: '.slow{}', hash: 'slw' });
          }, 80);
        }
      });
    `)}`;
    const overflowPool = new TailwindWorkerPool({
      workerCount: 1,
      maxPendingJobs: 1,
      workerScriptUrl: new URL(slowScript),
      inProcessCompile: async () => ({ eligible: true, css: '.fallback{}', hash: 'fb' }),
      inProcessPrewarm: async () => undefined,
    });
    try {
      const [j1, j2, j3] = await Promise.all([
        overflowPool.compile({ styleInput: '', styleKey: 'base', candidates: ['a'] }),
        overflowPool.compile({ styleInput: '', styleKey: 'base', candidates: ['b'] }),
        overflowPool.compile({ styleInput: '', styleKey: 'base', candidates: ['c'] }),
      ]);
      expect(j1.eligible).toBe(true);
      expect(j2.eligible).toBe(true);
      expect(j3).toEqual({ eligible: false, reason: 'compile_error' });
    } finally {
      await overflowPool.shutdown();
    }
  });

  it('falls back to in-process compilation when worker script path is unavailable and does not cache compile_error (AC-3)', async () => {
    const missingPool = new TailwindWorkerPool({
      workerCount: 1,
      workerScriptUrl: new URL('./does-not-exist-tailwind-worker.js', import.meta.url),
      inProcessCompile: async () => ({ eligible: true, css: '.in-process{}', hash: 'ip' }),
      inProcessPrewarm: async () => undefined,
    });
    try {
      const res = await missingPool.compile({
        styleInput: '',
        styleKey: 'base',
        candidates: ['p-4'],
      });
      expect(res).toEqual({ eligible: true, css: '.in-process{}', hash: 'ip' });
    } finally {
      await missingPool.shutdown();
    }

    configureTailwindCompilerPool({ workerCount: 2 });
    clearCompiledCssCache();
    const malformedHtml =
      '<style type="text/tailwindcss">@utility broken { ;;; {{{ </style><div class="p-4">Hi</div>';
    const malformed = await compileArtboardTailwindCss(malformedHtml);
    expect(malformed).toEqual({ eligible: false, reason: 'compile_error' });
    expect(getCompiledCssCacheSize()).toBe(0);
    expect(getCachedCompiledArtboardTailwindCss(malformedHtml)).toBeUndefined();
  });
});
