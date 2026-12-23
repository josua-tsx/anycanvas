import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { type DefaultTreeAdapterTypes, defaultTreeAdapter, parse, parseFragment } from 'parse5';
import { compile } from 'tailwindcss';
import { extractGoogleFontImports } from '../shared/google-fonts.js';
import { isExternalCdnTailwindOrLucideScript } from '../shared/html-runtime.js';
import {
  DEFAULT_TAILWIND_WORKERS,
  type PoolCompileResult,
  type TailwindCompileJob,
  TailwindWorkerPool,
  type TailwindWorkerPoolOptions,
} from './tailwind-worker-pool.js';

export const MAX_CACHE_ENTRIES = 2000;
export const MAX_COMPILER_CACHE_ENTRIES = 32;

export type CompiledTailwindResult =
  | { eligible: true; css: string; hash: string }
  | { eligible: false; reason: string };

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const require = createRequire(import.meta.url);
const TAILWIND_INDEX_PATH = require.resolve('tailwindcss/index.css');
const TAILWIND_DIR = dirname(TAILWIND_INDEX_PATH);
const TAILWIND_DIR_PREFIX = TAILWIND_DIR.endsWith(sep) ? TAILWIND_DIR : `${TAILWIND_DIR}${sep}`;
const FULL_DOC_RE = /^\s*(?:<!doctype\b|<html[\s>])/i;
const EXTERNAL_IMPORT_RE = /@import\s+(?:url\(\s*['"]?([^)'"\s]+)['"]?\s*\)|['"]([^'"]+)['"])/gi;

const cache = new Map<string, CompiledTailwindResult>();
const customCompilerCache = new Map<string, ReturnType<typeof compile>>();
const inFlightCompiles = new Map<string, Promise<CompiledTailwindResult>>();
let baseCompilerPromise: ReturnType<typeof compile> | null = null;
let maxCacheEntriesOverride: number | null = null;

async function compileInProcess(job: TailwindCompileJob): Promise<PoolCompileResult> {
  try {
    const compiler =
      job.styleInput.length > 0
        ? await getCustomCompiler(job.styleInput, job.styleKey)
        : await getBaseCompiler();
    const css = compiler.build(job.candidates);
    const hash = createHash('sha256').update(css).digest('hex');
    return { eligible: true, css, hash };
  } catch {
    return { eligible: false, reason: 'compile_error' };
  }
}

function prewarmInProcess(): Promise<void> {
  return getBaseCompiler()
    .then(() => undefined)
    .catch(() => undefined);
}

const workerPool = new TailwindWorkerPool({
  workerCount: DEFAULT_TAILWIND_WORKERS,
  inProcessCompile: compileInProcess,
  inProcessPrewarm: prewarmInProcess,
});

export function configureTailwindCompilerPool(options: TailwindWorkerPoolOptions): void {
  workerPool.configure(options);
}

export function shutdownTailwindCompilerPool(): Promise<void> {
  return workerPool.shutdown();
}

export function getTailwindCompilerPoolWorkerCount(): number {
  return workerPool.getLiveWorkerCount();
}

export function setCompiledCssCacheMaxEntriesForTest(maxEntries: number | null): void {
  maxCacheEntriesOverride = maxEntries;
}

export function getCompiledCssCacheSize(): number {
  return cache.size;
}

export function getCustomCompilerCacheSize(): number {
  return customCompilerCache.size;
}

export function clearCompiledCssCache(): void {
  cache.clear();
  customCompilerCache.clear();
  inFlightCompiles.clear();
  workerPool.resetCaches();
}

function getLruEntry<T>(map: Map<string, T>, key: string): T | undefined {
  const hit = map.get(key);
  if (hit === undefined) {
    return undefined;
  }
  // Refresh LRU order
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

function getCached(key: string): CompiledTailwindResult | undefined {
  return getLruEntry(cache, key);
}

function setCached(key: string, value: CompiledTailwindResult): void {
  setLruEntry(cache, key, value, maxCacheEntriesOverride ?? MAX_CACHE_ENTRIES);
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

function normalizeStyleInput(blocks: readonly string[]): string {
  const nonEmpty: string[] = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    if (trimmed.length > 0) {
      nonEmpty.push(trimmed);
    }
  }
  return nonEmpty.length > 0 ? `@import "tailwindcss";\n${nonEmpty.join('\n')}` : '';
}

function buildCandidateCacheKey(candidates: readonly string[], styleInput: string): string {
  const hasher = createHash('sha256');
  hasher.update(styleInput);
  hasher.update('\0');
  for (const candidate of candidates) {
    hasher.update(String(candidate.length));
    hasher.update(':');
    hasher.update(candidate);
    hasher.update('\n');
  }
  return hasher.digest('hex');
}

function getAttr(el: Element, name: string): string | undefined {
  const lower = name.toLowerCase();
  return el.attrs.find((a) => a.name.toLowerCase() === lower)?.value;
}

function getTextContent(el: Element): string {
  let out = '';
  for (const child of el.childNodes) {
    if (defaultTreeAdapter.isTextNode(child)) {
      out += child.value;
    }
  }
  return out;
}

function hasExternalCssImport(css: string): boolean {
  EXTERNAL_IMPORT_RE.lastIndex = 0;
  for (const match of css.matchAll(EXTERNAL_IMPORT_RE)) {
    const target = (match[1] ?? match[2] ?? '').trim();
    if (!target) {
      continue;
    }
    if (target !== 'tailwindcss' && !target.startsWith('tailwindcss/')) {
      return true;
    }
  }
  return false;
}

function addCandidateTokens(raw: string, out: Set<string>): void {
  for (const token of raw.split(/\s+/)) {
    const trimmed = token.trim();
    if (trimmed.length > 0 && trimmed.length <= 200) {
      out.add(trimmed);
    }
  }
}

interface ExtractedHtmlInfo {
  ineligibleReason?: string;
  tailwindCssBlocks: string[];
  candidates: string[];
}

function extractHtmlInfo(html: string): ExtractedHtmlInfo {
  const root: ParentNode = FULL_DOC_RE.test(html) ? parse(html) : parseFragment(html);
  const tailwindCssBlocks: string[] = [];
  const candidateSet = new Set<string>();

  const stack: ParentNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    for (let i = node.childNodes.length - 1; i >= 0; i -= 1) {
      const child = node.childNodes[i]!;
      if (!defaultTreeAdapter.isElementNode(child)) {
        continue;
      }
      const tag = child.tagName.toLowerCase();
      if (tag === 'script') {
        if (isExternalCdnTailwindOrLucideScript(child)) {
          continue;
        }
        const src = getAttr(child, 'src');
        if (
          (src !== undefined && src.trim().length > 0) ||
          getTextContent(child).trim().length > 0
        ) {
          return { ineligibleReason: 'has_script', tailwindCssBlocks: [], candidates: [] };
        }
        continue;
      }
      if (tag === 'style') {
        const cssText = getTextContent(child);
        const { cleanedCss } = extractGoogleFontImports(cssText);
        if (hasExternalCssImport(cleanedCss)) {
          return { ineligibleReason: 'external_css_import', tailwindCssBlocks: [], candidates: [] };
        }
        const type = getAttr(child, 'type')?.trim().toLowerCase();
        if (type === 'text/tailwindcss') {
          tailwindCssBlocks.push(cleanedCss);
        }
        continue;
      }

      const classAttr = getAttr(child, 'class');
      if (classAttr) {
        addCandidateTokens(classAttr, candidateSet);
      }

      stack.push(child);
    }
  }

  return {
    tailwindCssBlocks,
    candidates: Array.from(candidateSet),
  };
}

function computeCompileKey(info: ExtractedHtmlInfo): {
  styleInput: string;
  styleKey: string;
  cacheKey: string;
} {
  info.candidates.sort();
  const styleInput = normalizeStyleInput(info.tailwindCssBlocks);
  const styleKey =
    styleInput.length > 0 ? createHash('sha256').update(styleInput).digest('hex') : 'base';
  const cacheKey = buildCandidateCacheKey(info.candidates, styleInput);
  return { styleInput, styleKey, cacheKey };
}

/**
 * Cache-only lookup for already-compiled Tailwind CSS matching `html`.
 * Returns `undefined` on cache miss or ineligibility without invoking the compiler.
 */
export function getCachedCompiledArtboardTailwindCss(
  html: string,
): CompiledTailwindResult | undefined {
  const info = extractHtmlInfo(html);
  if (info.ineligibleReason) {
    return undefined;
  }
  const { cacheKey } = computeCompileKey(info);
  return getCached(cacheKey);
}

export async function compileArtboardTailwindCss(html: string): Promise<CompiledTailwindResult> {
  const info = extractHtmlInfo(html);
  if (info.ineligibleReason) {
    return { eligible: false, reason: info.ineligibleReason };
  }

  const { styleInput, styleKey, cacheKey } = computeCompileKey(info);

  const cached = getCached(cacheKey);
  if (cached) {
    return cached;
  }

  const existing = inFlightCompiles.get(cacheKey);
  if (existing) {
    return existing;
  }

  const promise: Promise<CompiledTailwindResult> = workerPool
    .compile({ styleInput, styleKey, candidates: info.candidates })
    .then((result): CompiledTailwindResult => {
      if (result.eligible) {
        setCached(cacheKey, result);
      }
      return result;
    })
    .catch((): CompiledTailwindResult => ({ eligible: false, reason: 'compile_error' }))
    .finally(() => {
      if (inFlightCompiles.get(cacheKey) === promise) {
        inFlightCompiles.delete(cacheKey);
      }
    });

  inFlightCompiles.set(cacheKey, promise);
  return promise;
}

/**
 * Non-blocking warm-up of the active Tailwind v4 compiler pool during server startup.
 * Never rejects so callers can safely invoke it fire-and-forget.
 */
export function prewarmTailwindCompiler(): Promise<void> {
  return workerPool.prewarm().catch(() => undefined);
}

/**
 * Warms the candidate-keyed Tailwind cache for a single artboard HTML string.
 * Never rejects so callers can safely invoke it fire-and-forget.
 */
export function prewarmArtboardTailwindCss(html: string): Promise<void> {
  if (!html) {
    return Promise.resolve();
  }
  return compileArtboardTailwindCss(html)
    .then(() => undefined)
    .catch(() => undefined);
}

/**
 * Schedules background pre-warming for one or more committed artboard HTML strings.
 * Yields to the event loop before and between compiles so tool responses flush first.
 */
export function scheduleArtboardTailwindPrewarm(htmlList: readonly string[]): void {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const html of htmlList) {
    if (html && !seen.has(html)) {
      seen.add(html);
      unique.push(html);
    }
  }
  if (unique.length === 0) {
    return;
  }

  let index = 0;
  const step = () => {
    const html = unique[index++];
    if (!html) {
      return;
    }
    void prewarmArtboardTailwindCss(html).finally(() => {
      if (index < unique.length) {
        const next = setTimeout(step, 0);
        next.unref?.();
      }
    });
  };

  const timer = setTimeout(step, 0);
  timer.unref?.();
}
