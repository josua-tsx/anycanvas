import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { type DefaultTreeAdapterTypes, defaultTreeAdapter, parse, parseFragment } from 'parse5';
import { compile } from 'tailwindcss';
import { extractGoogleFontImports } from '../shared/google-fonts.js';
import { isExternalCdnTailwindOrLucideScript } from '../shared/html-runtime.js';

export const MAX_CACHE_ENTRIES = 256;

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
let baseCompilerPromise: ReturnType<typeof compile> | null = null;

export function getCompiledCssCacheSize(): number {
  return cache.size;
}

export function clearCompiledCssCache(): void {
  cache.clear();
}

function getCached(key: string): CompiledTailwindResult | undefined {
  const hit = cache.get(key);
  if (!hit) {
    return undefined;
  }
  // Refresh LRU order
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function setCached(key: string, value: CompiledTailwindResult): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    cache.delete(oldestKey);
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

function computeCompileKey(
  html: string,
  tailwindCssBlocks: readonly string[],
): {
  styleInput: string;
  cacheKey: string;
} {
  const styleInput =
    tailwindCssBlocks.length > 0 ? `@import "tailwindcss";\n${tailwindCssBlocks.join('\n')}` : '';
  const cacheKey = createHash('sha256').update(html).update('\0').update(styleInput).digest('hex');
  return { styleInput, cacheKey };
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
  const { cacheKey } = computeCompileKey(html, info.tailwindCssBlocks);
  return getCached(cacheKey);
}

export async function compileArtboardTailwindCss(html: string): Promise<CompiledTailwindResult> {
  const info = extractHtmlInfo(html);
  if (info.ineligibleReason) {
    return { eligible: false, reason: info.ineligibleReason };
  }

  const { styleInput, cacheKey } = computeCompileKey(html, info.tailwindCssBlocks);

  const cached = getCached(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const compiler =
      styleInput.length > 0
        ? await compile(styleInput, { loadStylesheet: loadTailwindStylesheet })
        : await getBaseCompiler();
    const css = compiler.build(info.candidates);
    const hash = createHash('sha256').update(css).digest('hex');
    const result: CompiledTailwindResult = { eligible: true, css, hash };
    setCached(cacheKey, result);
    return result;
  } catch {
    return { eligible: false, reason: 'compile_error' };
  }
}
