import {
  type DefaultTreeAdapterTypes,
  defaultTreeAdapter,
  parse,
  parseFragment,
  serialize,
  serializeOuter,
} from 'parse5';
import { BUNDLED_FONT_FACES } from './bundled-fonts.js';
import { buildTweakControlCss } from './css-tokens.js';
import { extractGoogleFontImports } from './google-fonts.js';
import type { Artboard, BoardFont, TweakControl } from './types.js';

type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

export type ArtboardScrollbarMode = 'default' | 'hidden' | 'thin';

export interface BuildArtboardSrcdocOptions {
  artboardId: string;
  html: string;
  boardTokensCss?: string;
  artboardTokensCss?: string | null;
  tweakControls?: readonly TweakControl[];
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl?: string | null;
  cloudCsp?: boolean;
  bridgeScript?: string;
  pauseAnimations?: boolean;
  precompiledTailwindCss?: string;
  previewNavigationGuard?: boolean;
  scrollbarMode?: ArtboardScrollbarMode;
}

export interface RenderArtboardDocumentOptions {
  artboard: Pick<Artboard, 'id' | 'html' | 'tokensCss' | 'tweakControls'>;
  htmlOverride?: string;
  boardTokensCss?: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl?: string | null;
  cloudCsp?: boolean;
  bridgeScript?: string;
  pauseAnimations?: boolean;
  precompiledTailwindCss?: string;
  previewNavigationGuard?: boolean;
  scrollbarMode?: ArtboardScrollbarMode;
}

export const ANIMATION_PAUSE_CSS =
  '*, *::before, *::after { animation-play-state: paused !important; animation-delay: -0.0001s !important; transition-duration: 0s !important; }';

export const ANIMATION_PAUSE_SCRIPT = `(function() {
  if (typeof window === 'undefined' || window.__ocSetAnimationsPaused) return;
  var nativeRaf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : null;
  var nativeCancelRaf = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : null;
  var nativeSetInterval = window.setInterval ? window.setInterval.bind(window) : null;
  window.__ocNativeRaf = nativeRaf;

  var paused = true;
  var startupFramesLeft = 2;
  var pendingRafs = new Map();
  var nextRafId = 1;

  function syncDomAnimations(isPaused) {
    try {
      if (typeof document.getAnimations === 'function') {
        var anims = document.getAnimations();
        for (var i = 0; i < anims.length; i += 1) {
          try {
            if (isPaused) anims[i].pause();
            else anims[i].play();
          } catch {}
        }
      }
    } catch {}
    try {
      var svgs = document.querySelectorAll('svg');
      for (var j = 0; j < svgs.length; j += 1) {
        try {
          if (isPaused && typeof svgs[j].pauseAnimations === 'function') {
            svgs[j].pauseAnimations();
          } else if (!isPaused && typeof svgs[j].unpauseAnimations === 'function') {
            svgs[j].unpauseAnimations();
          }
        } catch {}
      }
    } catch {}
  }

  if (nativeRaf) {
    window.requestAnimationFrame = function(cb) {
      if (!paused) {
        return nativeRaf(cb);
      }
      if (startupFramesLeft > 0) {
        var frameIdx = startupFramesLeft;
        startupFramesLeft -= 1;
        if (frameIdx === 1) {
          return nativeRaf(function(ts) {
            cb(ts + 4500);
          });
        }
        return nativeRaf(cb);
      }
      var syntheticId = -(nextRafId++);
      pendingRafs.set(syntheticId, cb);
      return syntheticId;
    };
    window.cancelAnimationFrame = function(id) {
      if (pendingRafs.has(id)) {
        pendingRafs.delete(id);
        return;
      }
      if (nativeCancelRaf) {
        nativeCancelRaf(id);
      }
    };
  }

  if (nativeSetInterval) {
    window.setInterval = function(fn, delay) {
      var extraArgs = Array.prototype.slice.call(arguments, 2);
      return nativeSetInterval(function() {
        if (paused) return;
        if (typeof fn === 'function') {
          fn.apply(window, extraArgs);
        } else if (typeof fn === 'string') {
          // biome-ignore lint/security/noGlobalEval: string-callback compatibility
          (0, eval)(fn);
        }
      }, delay);
    };
  }

  window.__ocSetAnimationsPaused = function(nextPaused) {
    paused = Boolean(nextPaused);
    syncDomAnimations(paused);
    if (!paused && nativeRaf && pendingRafs.size > 0) {
      var queued = Array.from(pendingRafs.values());
      pendingRafs.clear();
      for (var k = 0; k < queued.length; k += 1) {
        nativeRaf(queued[k]);
      }
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function() {
      if (paused) syncDomAnimations(true);
    });
  }
  window.addEventListener('load', function() {
    if (paused) syncDomAnimations(true);
  });
})();`;

/**
 * Lightweight bubble-phase guard injected into interactive preview iframes so unwired links and
 * form submissions never navigate an opaque-origin srcdoc iframe to a blank white page, while
 * preserving valid `#id` smooth-scrolls and custom `e.preventDefault()` handlers.
 */
export const PREVIEW_NAVIGATION_GUARD_SCRIPT = `(function() {
  if (typeof document === 'undefined' || window.__ocPreviewNavGuardInstalled) return;
  window.__ocPreviewNavGuardInstalled = true;
  function resolveHashTarget(rawHref) {
    if (!rawHref || rawHref.charAt(0) !== '#' || rawHref.length <= 1) return null;
    var rawId = rawHref.slice(1);
    var id = rawId;
    try {
      id = decodeURIComponent(rawId);
    } catch (_err) {}
    if (!id) return null;
    var byId = document.getElementById(id);
    if (byId) return byId;
    var byName = document.getElementsByName(id);
    return byName && byName.length > 0 ? byName[0] : null;
  }
  document.addEventListener('click', function(e) {
    if (e.defaultPrevented) return;
    var raw = e.target;
    var el = raw instanceof Element ? raw : (raw && raw.parentElement ? raw.parentElement : null);
    if (!el || !el.closest) return;
    var link = el.closest('a[href], area[href]');
    if (!link) return;
    e.preventDefault();
    var href = (link.getAttribute('href') || '').trim();
    var target = resolveHashTarget(href);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  document.addEventListener('submit', function(e) {
    if (e.defaultPrevented) return;
    e.preventDefault();
  });
})();`;

const FULL_DOC_RE = /^\s*(?:<!doctype\b|<html[\s>])/i;
const LUCIDE_REF_RE = /\bdata-lucide\b|\blucide\b/i;

const MAX_CACHE_HTML_CHARS = 512_000;
const MAX_ORIGIN_CHUNK_CACHE = 32;
const MAX_CLOUD_CSP_CACHE = 64;
const MAX_PARSED_SHELL_CACHE = 128;
const MAX_SRCDOC_CACHE = 64;

function compactIndentedScript(script: string): string {
  const lines = script.split('\n');
  const out: string[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('//')) {
      continue;
    }
    out.push(trimmed);
  }
  return out.join('\n');
}

const BASE_STYLE_TAG = `<style data-open-canvas-layer="base">
@layer oc-default;
@layer oc-board;
@layer oc-default { :root { color-scheme: light; } }
html, body { height: 100%; margin: 0; }
</style>`;

const LUCIDE_INIT_SCRIPT = `(function(){function initIcons(){if(window.lucide&&typeof window.lucide.createIcons==='function'){window.lucide.createIcons();}}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',initIcons);}else{initIcons();}})();`;
const LUCIDE_BODY_INIT_TAG = `\n<script>${LUCIDE_INIT_SCRIPT}</script>`;

const PREVIEW_NAV_GUARD_TAG = `\n<script data-open-canvas-layer="preview-nav-guard">\n${escapeInlineScript(compactIndentedScript(PREVIEW_NAVIGATION_GUARD_SCRIPT))}\n</script>`;
const ANIMATION_CONTROL_PAUSED_TAIL = `\n<style data-open-canvas-layer="animation-control">\n${ANIMATION_PAUSE_CSS}\n</style>\n<script data-open-canvas-layer="animation-control-js">\n${escapeInlineScript(compactIndentedScript(ANIMATION_PAUSE_SCRIPT))}\n</script>`;
const ANIMATION_CONTROL_IDLE_TAIL = `\n<style data-open-canvas-layer="animation-control"></style>`;

const SCROLLBAR_CONTROL_TAG_BY_MODE: Record<ArtboardScrollbarMode, string> = {
  default: '',
  hidden: `\n<style data-open-canvas-layer="scrollbar-control">\nhtml, body { scrollbar-width: none; }\nhtml::-webkit-scrollbar, body::-webkit-scrollbar { display: none; width: 0; height: 0; }\n</style>`,
  thin: `\n<style data-open-canvas-layer="scrollbar-control">\nhtml, body { scrollbar-width: thin; scrollbar-color: rgba(128, 138, 155, 0.38) transparent; }\nhtml::-webkit-scrollbar, body::-webkit-scrollbar { width: 6px; height: 6px; }\nhtml::-webkit-scrollbar-track, body::-webkit-scrollbar-track { background: transparent; }\nhtml::-webkit-scrollbar-thumb, body::-webkit-scrollbar-thumb { background: rgba(128, 138, 155, 0.38); border-radius: 9999px; }\nhtml::-webkit-scrollbar-thumb:hover, body::-webkit-scrollbar-thumb:hover { background: rgba(128, 138, 155, 0.62); }\n</style>`,
};

interface OriginRuntimeChunks {
  bundledFontsStyleTag: string;
  tailwindScriptTag: string;
  lucideScriptTag: string;
}

interface ParsedHtmlShell {
  htmlAttrsList: Array<{ name: string; value: string }>;
  bodyAttrs: string;
  headMetaAndLinksBlock: string;
  headScriptsBlock: string;
  artboardStylesBlock: string;
  shellGoogleFontUrls: readonly string[];
  bodyInnerHtml: string;
  needsLucide: boolean;
}

const originChunksCache = new Map<string, OriginRuntimeChunks>();
const cloudCspMetaCache = new Map<string, string>();
const parsedShellCache = new Map<string, ParsedHtmlShell>();
const srcdocCache = new Map<string, string>();

let shellCacheHits = 0;
let shellCacheMisses = 0;
let srcdocCacheHits = 0;
let srcdocCacheMisses = 0;

function lruGet<V>(cache: Map<string, V>, key: string): V | undefined {
  const value = cache.get(key);
  if (value === undefined) {
    return undefined;
  }
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function lruSet<V>(cache: Map<string, V>, key: string, value: V, maxSize: number): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(key, value);
}

export function clearHtmlRuntimeCaches(): void {
  originChunksCache.clear();
  cloudCspMetaCache.clear();
  parsedShellCache.clear();
  srcdocCache.clear();
  shellCacheHits = 0;
  shellCacheMisses = 0;
  srcdocCacheHits = 0;
  srcdocCacheMisses = 0;
}

export function getHtmlRuntimeCacheStats(): {
  originEntries: number;
  cspEntries: number;
  shellEntries: number;
  srcdocEntries: number;
  shellHits: number;
  shellMisses: number;
  srcdocHits: number;
  srcdocMisses: number;
} {
  return {
    originEntries: originChunksCache.size,
    cspEntries: cloudCspMetaCache.size,
    shellEntries: parsedShellCache.size,
    srcdocEntries: srcdocCache.size,
    shellHits: shellCacheHits,
    shellMisses: shellCacheMisses,
    srcdocHits: srcdocCacheHits,
    srcdocMisses: srcdocCacheMisses,
  };
}

function getOriginRuntimeChunks(baseUrl: string): OriginRuntimeChunks {
  const cached = lruGet(originChunksCache, baseUrl);
  if (cached) {
    return cached;
  }
  const escapedBase = escapeAttr(baseUrl);
  const bundledFontsCss = buildBundledFontsCss(baseUrl);
  const chunks: OriginRuntimeChunks = {
    bundledFontsStyleTag: `<style data-open-canvas-layer="bundled-fonts">\n${escapeCssForStyleTag(bundledFontsCss)}\n</style>`,
    tailwindScriptTag: `\n<script src="${escapedBase}/vendor/tailwindcss-browser.js"></script>`,
    lucideScriptTag: `\n<script src="${escapedBase}/vendor/lucide.min.js"></script>`,
  };
  lruSet(originChunksCache, baseUrl, chunks, MAX_ORIGIN_CHUNK_CACHE);
  return chunks;
}

function getCachedCloudCspMeta(vendorBaseUrl: string, assetBaseUrl: string): string {
  const key = `${vendorBaseUrl}\0${assetBaseUrl}`;
  const cached = lruGet(cloudCspMetaCache, key);
  if (cached !== undefined) {
    return cached;
  }
  const tag = buildCloudCspMeta(vendorBaseUrl, assetBaseUrl);
  lruSet(cloudCspMetaCache, key, tag, MAX_CLOUD_CSP_CACHE);
  return tag;
}

function parseHtmlShell(html: string, assetBaseUrl: string): ParsedHtmlShell {
  const canCache = html.length <= MAX_CACHE_HTML_CHARS;
  const cacheKey = canCache ? frameCacheKey([assetBaseUrl, html]) : '';
  if (canCache) {
    const cached = lruGet(parsedShellCache, cacheKey);
    if (cached) {
      shellCacheHits += 1;
      return cached;
    }
  }

  shellCacheMisses += 1;
  let htmlAttrsList: Array<{ name: string; value: string }> = [{ name: 'lang', value: 'en' }];
  let bodyAttrs = '';
  let headMetaAndLinks: string[] = [];
  let artboardStyles: string[] = [];
  let headScripts: string[] = [];
  let bodyInnerHtml = '';

  if (FULL_DOC_RE.test(html)) {
    const doc = parse(html);
    const htmlEl = findDirectElement(doc, 'html');
    if (htmlEl) {
      if (htmlEl.attrs.length > 0) {
        htmlAttrsList = htmlEl.attrs;
      }
      const headEl = findDirectElement(htmlEl, 'head');
      if (headEl) {
        const extracted = filterAndSerializeHeadNodes(headEl.childNodes);
        headMetaAndLinks = extracted.headMetaAndLinks;
        artboardStyles = extracted.artboardStyles;
        headScripts = extracted.headScripts;
      }
      const bodyEl = findDirectElement(htmlEl, 'body');
      if (bodyEl) {
        rewriteOcAssetUrlsInElement(bodyEl, assetBaseUrl);
        bodyAttrs = serializeAttrs(bodyEl);
        stripCdnScriptsRecursive(bodyEl, artboardStyles, assetBaseUrl);
        bodyInnerHtml = serialize(bodyEl);
      }
    }
  } else {
    const fragment = parseFragment(html);
    stripCdnScriptsRecursive(fragment, artboardStyles, assetBaseUrl);
    bodyInnerHtml = serialize(fragment);
  }

  const shellGoogleFontUrls: string[] = [];
  const normalizedStyles = artboardStyles.map((s) =>
    hoistGoogleFontsFromStyleMarkup(rewriteOcAssetUrlsInCss(s, assetBaseUrl), shellGoogleFontUrls),
  );

  const shell: ParsedHtmlShell = {
    htmlAttrsList,
    bodyAttrs,
    headMetaAndLinksBlock: headMetaAndLinks.length > 0 ? `\n${headMetaAndLinks.join('\n')}` : '',
    headScriptsBlock: headScripts.length > 0 ? `\n${headScripts.join('\n')}` : '',
    artboardStylesBlock: normalizedStyles.length > 0 ? `\n${normalizedStyles.join('\n')}` : '',
    shellGoogleFontUrls,
    bodyInnerHtml,
    needsLucide: LUCIDE_REF_RE.test(html),
  };

  if (canCache) {
    lruSet(parsedShellCache, cacheKey, shell, MAX_PARSED_SHELL_CACHE);
  }
  return shell;
}

function getTweakDataAttrsSignature(tweakControls?: readonly TweakControl[]): string {
  if (!tweakControls || tweakControls.length === 0) {
    return '';
  }
  let out = '';
  for (const control of tweakControls) {
    if (control.target.type === 'data-attr') {
      out += `${control.target.name.length}:${control.target.name}=${control.value.length}:${control.value}|`;
    }
  }
  return out;
}

function frameCacheKey(parts: readonly string[]): string {
  let out = '';
  for (const part of parts) {
    out += `${part.length}:${part};`;
  }
  return out;
}

function isElement(node: ChildNode): node is Element {
  return defaultTreeAdapter.isElementNode(node);
}

function getAttr(el: Element, name: string): string | undefined {
  const lower = name.toLowerCase();
  return el.attrs.find((a) => a.name.toLowerCase() === lower)?.value;
}

export function isExternalCdnTailwindOrLucideScript(el: Element): boolean {
  if (el.tagName.toLowerCase() !== 'script') {
    return false;
  }
  const src = getAttr(el, 'src');
  if (!src) {
    return false;
  }
  const trimmed = src.trim();
  const isRemote = /^https?:\/\//i.test(trimmed) || trimmed.startsWith('//');
  if (!isRemote) {
    return false;
  }
  return /(?:cdn\.tailwindcss\.com|@tailwindcss\/browser|tailwindcss|\/lucide\b|lucide(?:\.min)?\.js)/i.test(
    trimmed,
  );
}

function escapeAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeCssForStyleTag(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeInlineScript(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

function serializeAttrsList(attrs: Array<{ name: string; value: string }>): string {
  if (attrs.length === 0) {
    return '';
  }
  return (
    ' ' +
    attrs
      .map((attr) => (attr.value === '' ? attr.name : `${attr.name}="${escapeAttr(attr.value)}"`))
      .join(' ')
  );
}

function serializeAttrs(el: Element | undefined): string {
  return el ? serializeAttrsList(el.attrs) : '';
}

function mergeHtmlDataAttrs(
  baseAttrs: Array<{ name: string; value: string }>,
  tweakControls?: readonly TweakControl[],
): Array<{ name: string; value: string }> {
  const attrs = baseAttrs.map((a) => ({ name: a.name, value: a.value }));
  if (!tweakControls || tweakControls.length === 0) {
    return attrs;
  }
  for (const control of tweakControls) {
    if (control.target.type !== 'data-attr') {
      continue;
    }
    const attrName = control.target.name;
    const lower = attrName.toLowerCase();
    const existing = attrs.find((a) => a.name.toLowerCase() === lower);
    if (existing) {
      existing.value = control.value;
    } else {
      attrs.push({ name: attrName, value: control.value });
    }
  }
  return attrs;
}

function findDirectElement(parent: ParentNode, tagName: string): Element | undefined {
  const lower = tagName.toLowerCase();
  for (const child of parent.childNodes) {
    if (isElement(child) && child.tagName.toLowerCase() === lower) {
      return child;
    }
  }
  return undefined;
}

function filterAndSerializeHeadNodes(nodes: ChildNode[]): {
  headMetaAndLinks: string[];
  artboardStyles: string[];
  headScripts: string[];
} {
  const headMetaAndLinks: string[] = [];
  const artboardStyles: string[] = [];
  const headScripts: string[] = [];

  for (const node of nodes) {
    if (!isElement(node)) {
      continue;
    }
    const tag = node.tagName.toLowerCase();
    if (tag === 'script') {
      if (!isExternalCdnTailwindOrLucideScript(node)) {
        headScripts.push(serializeOuter(node));
      }
      continue;
    }
    if (tag === 'style') {
      artboardStyles.push(serializeOuter(node));
      continue;
    }
    if (tag === 'meta' && getAttr(node, 'charset') !== undefined) {
      continue;
    }
    if (tag === 'link' || tag === 'meta' || tag === 'title' || tag === 'base') {
      headMetaAndLinks.push(serializeOuter(node));
    }
  }

  return { headMetaAndLinks, artboardStyles, headScripts };
}

function escapeCssString(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replace(/[\r\n]/g, '');
}

export function rewriteOcAssetUrlsInCss(css: string, baseUrl: string): string {
  return css.replace(/url\(\s*(['"]?)(\/oc-assets\/[^)'"\s]+)\1\s*\)/gi, (_m, quote, path) => {
    return `url(${quote}${baseUrl}${path}${quote})`;
  });
}

function hoistGoogleFontCss(css: string, urls: string[]): string {
  const { cleanedCss, googleFontUrls } = extractGoogleFontImports(css);
  for (const url of googleFontUrls) {
    if (!urls.includes(url)) {
      urls.push(url);
    }
  }
  return cleanedCss;
}

function hoistGoogleFontsFromStyleMarkup(markup: string, urls: string[]): string {
  return markup.replace(
    /<style\b([^>]*)>([\s\S]*?)<\/style>/gi,
    (_full, attrs: string, inner: string) => {
      return `<style${attrs}>${hoistGoogleFontCss(inner, urls)}</style>`;
    },
  );
}

function buildGoogleFontLinkTags(urls: readonly string[]): string {
  if (urls.length === 0) {
    return '';
  }
  return `\n  ${urls.map((url) => `<link rel="stylesheet" href="${escapeAttr(url)}">`).join('\n  ')}`;
}

export function rewriteOcAssetUrlsInElement(el: Element, baseUrl: string): void {
  for (const attr of el.attrs) {
    const lower = attr.name.toLowerCase();
    if (
      (lower === 'src' || lower === 'href' || lower === 'poster') &&
      attr.value.startsWith('/oc-assets/')
    ) {
      attr.value = `${baseUrl}${attr.value}`;
    } else if (lower === 'style' && attr.value.includes('/oc-assets/')) {
      attr.value = rewriteOcAssetUrlsInCss(attr.value, baseUrl);
    }
  }
}

function buildBundledFontsCss(baseUrl: string): string {
  return BUNDLED_FONT_FACES.map(
    (f) =>
      `@font-face { font-family: '${escapeCssString(f.family)}'; font-style: ${f.style}; font-weight: ${f.weight}; font-display: swap; src: url('${baseUrl}/vendor/fonts/${f.filename}') format('woff2'); }`,
  ).join('\n');
}

function buildBoardFontsCss(fonts: BoardFont[] | undefined, baseUrl: string): string {
  if (!fonts || fonts.length === 0) {
    return '';
  }
  const formatName: Record<BoardFont['format'], string> = {
    woff2: 'woff2',
    ttf: 'truetype',
    otf: 'opentype',
  };
  return fonts
    .map(
      (f) =>
        `@font-face { font-family: '${escapeCssString(f.family)}'; font-style: ${f.style === 'italic' ? 'italic' : 'normal'}; font-weight: ${f.weight.replace(/[^a-zA-Z0-9 ]/g, '') || '400'}; font-display: swap; src: url('${baseUrl}/oc-assets/${f.assetKey}') format('${formatName[f.format] ?? 'woff2'}'); }`,
    )
    .join('\n');
}

function stripCdnScriptsRecursive(
  parent: ParentNode,
  extractedStyles: string[],
  baseUrl: string,
): void {
  const kept: ChildNode[] = [];
  for (const child of parent.childNodes) {
    if (isElement(child)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'script' && isExternalCdnTailwindOrLucideScript(child)) {
        continue;
      }
      if (tag === 'style') {
        extractedStyles.push(rewriteOcAssetUrlsInCss(serializeOuter(child), baseUrl));
        continue;
      }
      rewriteOcAssetUrlsInElement(child, baseUrl);
      stripCdnScriptsRecursive(child, extractedStyles, baseUrl);
    }
    kept.push(child);
  }
  parent.childNodes = kept;
}

/**
 * Convenience wrapper around `buildArtboardSrcdoc` that extracts all persisted
 * render inputs from an `Artboard` record so new artboard fields propagate
 * uniformly across every renderer.
 */
export function renderArtboardDocument(options: RenderArtboardDocumentOptions): string {
  const {
    artboard,
    htmlOverride,
    boardTokensCss,
    boardFonts,
    vendorBaseUrl,
    assetBaseUrl,
    cloudCsp,
    bridgeScript,
    pauseAnimations,
    precompiledTailwindCss,
    previewNavigationGuard,
    scrollbarMode,
  } = options;
  return buildArtboardSrcdoc({
    artboardId: artboard.id,
    html: htmlOverride ?? artboard.html,
    boardTokensCss,
    artboardTokensCss: artboard.tokensCss,
    tweakControls: artboard.tweakControls,
    boardFonts,
    vendorBaseUrl,
    assetBaseUrl,
    cloudCsp,
    bridgeScript,
    pauseAnimations,
    precompiledTailwindCss,
    previewNavigationGuard,
    scrollbarMode,
  });
}

function resolveOriginForCsp(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed;
  }
}

function buildCloudCspMeta(vendorBaseUrl: string, assetBaseUrl: string): string {
  const vendorOrigin = resolveOriginForCsp(vendorBaseUrl);
  const assetOrigin = resolveOriginForCsp(assetBaseUrl);
  const mediaOrigins =
    assetOrigin === vendorOrigin ? vendorOrigin : `${assetOrigin} ${vendorOrigin}`;
  const fontOrigins =
    vendorOrigin === assetOrigin ? vendorOrigin : `${vendorOrigin} ${assetOrigin}`;
  const policy = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${vendorOrigin}`,
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    `img-src data: blob: ${mediaOrigins} https:`,
    `font-src data: ${fontOrigins} https://fonts.gstatic.com`,
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');
  return `\n  <meta http-equiv="Content-Security-Policy" content="${escapeAttr(policy)}" />`;
}

/** Matches `:root { ... }` and `:root[data-*] { ... }` blocks; shared with the iframe bridge. */
export const ROOT_VAR_BLOCK_SOURCE = String.raw`:root(?:\[[^\]]*\])*\s*\{[^}]*\}`;

/**
 * Puts board CSS in the `oc-board` cascade layer so unlayered artboard styles can override shared
 * component rules, then repeats its `:root` variable blocks unlayered so board tokens still win.
 */
export function layerBoardCss(css: string): string {
  if (css.trim().length === 0) {
    return css;
  }
  const rootBlocks = css.match(new RegExp(ROOT_VAR_BLOCK_SOURCE, 'g')) ?? [];
  return `@layer oc-board {\n${css}\n}\n${rootBlocks.join('\n')}`;
}

/**
 * Normalizes a full HTML document or `<body>` fragment into a sandboxed offline-capable
 * runtime srcdoc without mutating stored `Artboard.html` (FR-6, FR-9).
 */
export function buildArtboardSrcdoc(options: BuildArtboardSrcdocOptions): string {
  const baseUrl = options.vendorBaseUrl.replace(/\/+$/, '');
  const assetBaseUrl = (options.assetBaseUrl?.trim() || options.vendorBaseUrl).replace(/\/+$/, '');
  const rawBoardTokens = options.boardTokensCss ?? '';
  const rawArtboardTokens = options.artboardTokensCss ?? '';
  const artboardTweakDefaultsCss = rewriteOcAssetUrlsInCss(
    buildTweakControlCss(options.tweakControls),
    assetBaseUrl,
  );
  const tweakDataAttrsSig = getTweakDataAttrsSignature(options.tweakControls);
  const boardFontsCss = buildBoardFontsCss(options.boardFonts, assetBaseUrl);
  const scrollbarMode: ArtboardScrollbarMode = options.scrollbarMode ?? 'default';
  const hasPrecompiledTailwind = options.precompiledTailwindCss !== undefined;
  const rawPrecompiledCss = hasPrecompiledTailwind ? (options.precompiledTailwindCss ?? '') : '';
  const bridgeScript = options.bridgeScript ?? '';
  const pauseAnimations = Boolean(options.pauseAnimations);
  const cloudCsp = Boolean(options.cloudCsp);
  const previewNavigationGuard = Boolean(options.previewNavigationGuard);

  const canCacheSrcdoc = options.html.length <= MAX_CACHE_HTML_CHARS;
  const srcdocCacheKey = canCacheSrcdoc
    ? frameCacheKey([
        options.artboardId,
        baseUrl,
        assetBaseUrl,
        cloudCsp ? '1' : '0',
        pauseAnimations ? '1' : '0',
        previewNavigationGuard ? '1' : '0',
        scrollbarMode,
        hasPrecompiledTailwind ? '1' : '0',
        rawBoardTokens,
        rawArtboardTokens,
        artboardTweakDefaultsCss,
        tweakDataAttrsSig,
        boardFontsCss,
        rawPrecompiledCss,
        bridgeScript,
        options.html,
      ])
    : '';

  if (canCacheSrcdoc) {
    const cachedSrcdoc = lruGet(srcdocCache, srcdocCacheKey);
    if (cachedSrcdoc !== undefined) {
      srcdocCacheHits += 1;
      return cachedSrcdoc;
    }
  }
  srcdocCacheMisses += 1;

  const googleFontUrls: string[] = [];
  const boardTokensCss = layerBoardCss(
    hoistGoogleFontCss(rewriteOcAssetUrlsInCss(rawBoardTokens, assetBaseUrl), googleFontUrls),
  );
  const artboardTokensCss = hoistGoogleFontCss(
    rewriteOcAssetUrlsInCss(rawArtboardTokens, assetBaseUrl),
    googleFontUrls,
  );

  const shell = parseHtmlShell(options.html, assetBaseUrl);
  for (const url of shell.shellGoogleFontUrls) {
    if (!googleFontUrls.includes(url)) {
      googleFontUrls.push(url);
    }
  }

  const originChunks = getOriginRuntimeChunks(baseUrl);
  const htmlAttrs = serializeAttrsList(
    tweakDataAttrsSig
      ? mergeHtmlDataAttrs(shell.htmlAttrsList, options.tweakControls)
      : shell.htmlAttrsList,
  );

  const lucideScriptTag = shell.needsLucide ? originChunks.lucideScriptTag : '';
  const lucideBodyInitTag = shell.needsLucide ? LUCIDE_BODY_INIT_TAG : '';

  const tailwindTag = hasPrecompiledTailwind ? '' : originChunks.tailwindScriptTag;
  const compiledTailwindLayer = hasPrecompiledTailwind
    ? `\n<style data-open-canvas-layer="tailwind-compiled">\n${escapeCssForStyleTag(rewriteOcAssetUrlsInCss(rawPrecompiledCss, assetBaseUrl))}\n</style>`
    : '';

  const bridgeTag = bridgeScript
    ? `\n<script data-open-canvas-artboard="${escapeAttr(options.artboardId)}">\n${escapeInlineScript(bridgeScript)}\n</script>`
    : '';
  const previewNavGuardTag = previewNavigationGuard ? PREVIEW_NAV_GUARD_TAG : '';
  const cspMetaTag = cloudCsp ? getCachedCloudCspMeta(baseUrl, assetBaseUrl) : '';
  const scrollbarControlTag = SCROLLBAR_CONTROL_TAG_BY_MODE[scrollbarMode] ?? '';
  const boardFontsTag = boardFontsCss
    ? `\n<style data-open-canvas-layer="board-fonts">\n${escapeCssForStyleTag(boardFontsCss)}\n</style>`
    : `\n<style data-open-canvas-layer="board-fonts"></style>`;
  const tweakDefaultsTag = artboardTweakDefaultsCss
    ? `\n<style data-open-canvas-layer="artboard-tweak-defaults">\n${escapeCssForStyleTag(artboardTweakDefaultsCss)}\n</style>`
    : `\n<style data-open-canvas-layer="artboard-tweak-defaults"></style>`;
  const boardTokensTag = boardTokensCss
    ? `\n<style data-open-canvas-layer="board-tokens">\n${escapeCssForStyleTag(boardTokensCss)}\n</style>`
    : `\n<style data-open-canvas-layer="board-tokens"></style>`;
  const artboardTokensTag = artboardTokensCss
    ? `\n<style data-open-canvas-layer="artboard-tokens">\n${escapeCssForStyleTag(artboardTokensCss)}\n</style>`
    : `\n<style data-open-canvas-layer="artboard-tokens"></style>`;
  const animationTail = pauseAnimations
    ? ANIMATION_CONTROL_PAUSED_TAIL
    : ANIMATION_CONTROL_IDLE_TAIL;

  const result = `<!DOCTYPE html>
<html${htmlAttrs}>
<head>
  <meta charset="UTF-8" />${cspMetaTag}${bridgeTag}${previewNavGuardTag}${shell.headMetaAndLinksBlock}${buildGoogleFontLinkTags(googleFontUrls)}${tailwindTag}${lucideScriptTag}
${BASE_STYLE_TAG}${scrollbarControlTag}
${originChunks.bundledFontsStyleTag}${boardFontsTag}${shell.headScriptsBlock}${shell.artboardStylesBlock}${compiledTailwindLayer}${tweakDefaultsTag}${boardTokensTag}${artboardTokensTag}${animationTail}
</head>
<body${shell.bodyAttrs}>
${shell.bodyInnerHtml}${lucideBodyInitTag}
</body>
</html>`;

  if (canCacheSrcdoc && result.length <= MAX_CACHE_HTML_CHARS * 2) {
    lruSet(srcdocCache, srcdocCacheKey, result, MAX_SRCDOC_CACHE);
  }
  return result;
}
