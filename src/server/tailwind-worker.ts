import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { parentPort } from 'node:worker_threads';
import { compile } from 'tailwindcss';

/**
 * Self-contained Tailwind v4 worker thread entrypoint.
 *
 * IMPORTANT: Keep ZERO runtime relative imports in this file so both compiled
 * `dist/server/tailwind-worker.js` and Node 24 native TS execution of
 * `src/server/tailwind-worker.ts` work without relative `.js` specifier errors.
 */

export const MAX_COMPILER_CACHE_ENTRIES = 32;

export type TailwindWorkerRequest =
  | {
      type: 'compile';
      id: number;
      styleInput: string;
      styleKey: string;
      candidates: string[];
    }
  | { type: 'prewarm'; id: number }
  | { type: 'reset'; id: number };

export type TailwindWorkerResponse =
  | { type: 'result'; id: number; ok: true; css: string; hash: string }
  | { type: 'result'; id: number; ok: false; reason: 'compile_error' }
  | { type: 'prewarmed'; id: number }
  | { type: 'reset_done'; id: number };

const require = createRequire(import.meta.url);
const TAILWIND_INDEX_PATH = require.resolve('tailwindcss/index.css');
const TAILWIND_DIR = dirname(TAILWIND_INDEX_PATH);
const TAILWIND_DIR_PREFIX = TAILWIND_DIR.endsWith(sep) ? TAILWIND_DIR : `${TAILWIND_DIR}${sep}`;

const customCompilerCache = new Map<string, ReturnType<typeof compile>>();
let baseCompilerPromise: ReturnType<typeof compile> | null = null;

function getLruEntry<T>(map: Map<string, T>, key: string): T | undefined {
  const hit = map.get(key);
  if (hit === undefined) {
    return undefined;
  }
  map.delete(key);
  map.set(key, hit);
  return hit;
}

function setLruEntry<T>(map: Map<string, T>, key: string, value: T, maxEntries: number): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    map.delete(oldestKey);
  }
}

async function loadTailwindStylesheet(
  id: string,
  base: string,
): Promise<{ path: string; base: string; content: string }> {
  if (id === 'tailwindcss' || id === 'tailwindcss/index.css') {
    return {
      path: TAILWIND_INDEX_PATH,
      base: TAILWIND_DIR,
      content: await readFile(TAILWIND_INDEX_PATH, 'utf8'),
    };
  }
  if (id.startsWith('tailwindcss/')) {
    const rel = id.slice('tailwindcss/'.length);
    const resolved = resolve(TAILWIND_DIR, rel);
    if (!resolved.startsWith(TAILWIND_DIR_PREFIX)) {
      throw new Error(`Disallowed stylesheet path: ${id}`);
    }
    return {
      path: resolved,
      base: dirname(resolved),
      content: await readFile(resolved, 'utf8'),
    };
  }
  if (id.startsWith('./') || id.startsWith('../')) {
    const resolved = resolve(base, id);
    if (resolved.startsWith(TAILWIND_DIR_PREFIX)) {
      return {
        path: resolved,
        base: dirname(resolved),
        content: await readFile(resolved, 'utf8'),
      };
    }
  }
  throw new Error(`External stylesheet import not allowed: ${id}`);
}

function getBaseCompiler(): ReturnType<typeof compile> {
  if (!baseCompilerPromise) {
    baseCompilerPromise = compile('@import "tailwindcss";', {
      loadStylesheet: loadTailwindStylesheet,
    }).catch((err) => {
      baseCompilerPromise = null;
      throw err;
    });
  }
  return baseCompilerPromise;
}

function getCustomCompiler(styleInput: string, styleKey: string): ReturnType<typeof compile> {
  const cached = getLruEntry(customCompilerCache, styleKey);
  if (cached) {
    return cached;
  }
  const promise = compile(styleInput, {
    loadStylesheet: loadTailwindStylesheet,
  }).catch((err) => {
    if (customCompilerCache.get(styleKey) === promise) {
      customCompilerCache.delete(styleKey);
    }
    throw err;
  });
  setLruEntry(customCompilerCache, styleKey, promise, MAX_COMPILER_CACHE_ENTRIES);
  return promise;
}

if (parentPort) {
  const port = parentPort;
  port.on('message', (msg: TailwindWorkerRequest) => {
    if (msg.type === 'reset') {
      customCompilerCache.clear();
      baseCompilerPromise = null;
      const reply: TailwindWorkerResponse = { type: 'reset_done', id: msg.id };
      port.postMessage(reply);
      return;
    }

    if (msg.type === 'prewarm') {
      void getBaseCompiler()
        .catch(() => undefined)
        .finally(() => {
          const reply: TailwindWorkerResponse = { type: 'prewarmed', id: msg.id };
          port.postMessage(reply);
        });
      return;
    }

    void (async () => {
      try {
        const compiler =
          msg.styleInput.length > 0
            ? await getCustomCompiler(msg.styleInput, msg.styleKey)
            : await getBaseCompiler();
        const css = compiler.build(msg.candidates);
        const hash = createHash('sha256').update(css).digest('hex');
        const reply: TailwindWorkerResponse = { type: 'result', id: msg.id, ok: true, css, hash };
        port.postMessage(reply);
      } catch {
        const reply: TailwindWorkerResponse = {
          type: 'result',
          id: msg.id,
          ok: false,
          reason: 'compile_error',
        };
        port.postMessage(reply);
      }
    })();
  });
}
