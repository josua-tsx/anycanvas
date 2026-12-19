import {
  type DefaultTreeAdapterTypes,
  defaultTreeAdapter,
  parse,
  parseFragment,
  serialize,
  serializeOuter,
} from 'parse5';
import { buildTweakControlCss } from '../../shared/css-tokens.js';
import { extractGoogleFontImports } from '../../shared/google-fonts.js';
import {
  isExternalCdnTailwindOrLucideScript,
  layerBoardCss,
  rewriteOcAssetUrlsInCss,
  rewriteOcAssetUrlsInElement,
} from '../../shared/html-runtime.js';
import type { BoardFont, TweakControl } from '../../shared/types.js';
import type {
  PatchDocumentMessage,
  PatchStyleLayerName,
  PatchStyleTag,
} from './iframe-bridge-patch.js';

type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const FULL_DOC_RE = /^\s*(?:<!doctype\b|<html[\s>])/i;
const LUCIDE_RE = /\bdata-lucide\b|\blucide\b/i;

export interface ArtboardRenderInputs {
  artboardId: string;
  html: string;
  boardTokensCss: string;
  artboardTokensCss: string | null;
  tweakControls: readonly TweakControl[];
  boardFonts: readonly BoardFont[] | undefined;
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  precompiledTailwindCss: string | undefined;
}

export interface ParsedArtboardStructure {
  headSignature: string;
  scriptsSignature: string;
  hasScripts: boolean;
  needsLucide: boolean;
  artboardStyles: PatchStyleTag[];
  artboardStylesKey: string;
  bodyAttrs: Record<string, string>;
  bodyHtml: string;
  baseHtmlAttrs: Record<string, string>;
  htmlGoogleFontUrls: string[];
}

export interface CommittedArtboardLayers {
  tailwindCompiledCss: string | undefined;
  artboardTweakDefaultsCss: string;
  boardTokensCss: string;
  artboardTokensCss: string;
}

export interface CommittedArtboardState {
  inputs: ArtboardRenderInputs;
  structure: ParsedArtboardStructure;
  layers: CommittedArtboardLayers;
  tweakDataAttrs: Record<string, string>;
  googleFontUrlsKey: string;
  boardFontsKey: string;
}

export type ArtboardPatchPlan =
  | { kind: 'noop' }
  | {
      kind: 'reload';
      reason: string;
    }
  | {
      kind: 'patch';
      mode: 'styles' | 'body';
      message: PatchDocumentMessage;
      nextState: CommittedArtboardState;
    };

function isElement(node: ChildNode): node is Element {
  return defaultTreeAdapter.isElementNode(node);
}

function getAttr(el: Element, name: string): string | undefined {
  const lower = name.toLowerCase();
  return el.attrs.find((a) => a.name.toLowerCase() === lower)?.value;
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

function attrsToRecord(attrs: Array<{ name: string; value: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const attr of attrs) {
    out[attr.name] = attr.value;
  }
  return out;
}

function getElementInnerText(el: Element): string {
  return serialize(el);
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

function normalizeAssetBaseUrl(vendorBaseUrl: string, assetBaseUrl: string | null): string {
  return (assetBaseUrl?.trim() || vendorBaseUrl).replace(/\/+$/, '');
}

function buildBoardFontsKey(fonts: readonly BoardFont[] | undefined): string {
  if (!fonts || fonts.length === 0) {
    return '';
  }
  return JSON.stringify(fonts.map((f) => [f.family, f.style, f.weight, f.format, f.assetKey]));
}

function buildGoogleFontUrlsKey(htmlUrls: readonly string[], cssUrls: readonly string[]): string {
  if (htmlUrls.length === 0 && cssUrls.length === 0) {
    return '';
  }
  const unique = new Set<string>();
  for (const u of htmlUrls) unique.add(u);
  for (const u of cssUrls) unique.add(u);
  return Array.from(unique).sort().join('\n');
}

function extractTweakDataAttrs(tweakControls: readonly TweakControl[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const control of tweakControls) {
    if (control.target.type !== 'data-attr') {
      continue;
    }
    const name = control.target.name.toLowerCase();
    if (!name.startsWith('data-') || name.startsWith('data-open-canvas-')) {
      continue;
    }
    out[name] = control.value;
  }
  return out;
}

function computeDataAttrPatch(
  prevTweakAttrs: Record<string, string>,
  nextTweakAttrs: Record<string, string>,
  baseHtmlAttrs: Record<string, string>,
): Record<string, string | null> | undefined {
  let diff: Record<string, string | null> | undefined;
  for (const key of Object.keys(prevTweakAttrs)) {
    if (!Object.hasOwn(nextTweakAttrs, key)) {
      diff ??= {};
      diff[key] = Object.hasOwn(baseHtmlAttrs, key) ? baseHtmlAttrs[key]! : null;
    }
  }
  for (const key of Object.keys(nextTweakAttrs)) {
    if (prevTweakAttrs[key] !== nextTweakAttrs[key]) {
      diff ??= {};
      diff[key] = nextTweakAttrs[key]!;
    }
  }
  return diff;
}

function computeLayers(
  inputs: ArtboardRenderInputs,
  assetBaseUrl: string,
): { layers: CommittedArtboardLayers; cssGoogleFontUrls: string[] } {
  const cssGoogleFontUrls: string[] = [];
  const boardTokensCss = layerBoardCss(
    hoistGoogleFontCss(
      rewriteOcAssetUrlsInCss(inputs.boardTokensCss ?? '', assetBaseUrl),
      cssGoogleFontUrls,
    ),
  );
  const artboardTweakDefaultsCss = rewriteOcAssetUrlsInCss(
    buildTweakControlCss(inputs.tweakControls),
    assetBaseUrl,
  );
  const artboardTokensCss = hoistGoogleFontCss(
    rewriteOcAssetUrlsInCss(inputs.artboardTokensCss ?? '', assetBaseUrl),
    cssGoogleFontUrls,
  );
  const tailwindCompiledCss =
    inputs.precompiledTailwindCss !== undefined
      ? rewriteOcAssetUrlsInCss(inputs.precompiledTailwindCss, assetBaseUrl)
      : undefined;

  return {
    layers: {
      tailwindCompiledCss,
      artboardTweakDefaultsCss,
      boardTokensCss,
      artboardTokensCss,
    },
    cssGoogleFontUrls,
  };
}

function computeLayerStyleDiff(
  prev: CommittedArtboardLayers,
  next: CommittedArtboardLayers,
): Partial<Record<PatchStyleLayerName, string>> | undefined {
  let diff: Partial<Record<PatchStyleLayerName, string>> | undefined;
  if (
    next.tailwindCompiledCss !== undefined &&
    next.tailwindCompiledCss !== prev.tailwindCompiledCss
  ) {
    diff ??= {};
    diff['tailwind-compiled'] = next.tailwindCompiledCss;
  }
  if (next.artboardTweakDefaultsCss !== prev.artboardTweakDefaultsCss) {
    diff ??= {};
    diff['artboard-tweak-defaults'] = next.artboardTweakDefaultsCss;
  }
  if (next.boardTokensCss !== prev.boardTokensCss) {
    diff ??= {};
    diff['board-tokens'] = next.boardTokensCss;
  }
  if (next.artboardTokensCss !== prev.artboardTokensCss) {
    diff ??= {};
    diff['artboard-tokens'] = next.artboardTokensCss;
  }
  return diff;
}

function stripStylesAndScriptsForPatch(
  parent: ParentNode,
  extractedStyles: PatchStyleTag[],
  bodyScripts: string[],
  googleFontUrls: string[],
  assetBaseUrl: string,
): void {
  const kept: ChildNode[] = [];
  for (const child of parent.childNodes) {
    if (isElement(child)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'script') {
        if (!isExternalCdnTailwindOrLucideScript(child)) {
          bodyScripts.push(serializeOuter(child));
        }
        continue;
      }
      if (tag === 'style') {
        const css = hoistGoogleFontCss(
          rewriteOcAssetUrlsInCss(getElementInnerText(child), assetBaseUrl),
          googleFontUrls,
        );
        extractedStyles.push({ attrs: attrsToRecord(child.attrs), css });
        continue;
      }
      rewriteOcAssetUrlsInElement(child, assetBaseUrl);
      stripStylesAndScriptsForPatch(
        child,
        extractedStyles,
        bodyScripts,
        googleFontUrls,
        assetBaseUrl,
      );
    }
    kept.push(child);
  }
  parent.childNodes = kept;
}

/**
 * Parses an artboard HTML document or fragment into structural signatures (used to decide
 * reload vs live patch) plus clean patch payload slices (`bodyHtml`, `bodyAttrs`, `artboardStyles`).
 */
export function parseArtboardStructure(
  html: string,
  assetBaseUrl: string,
): ParsedArtboardStructure {
  const googleFontUrls: string[] = [];
  const headMetaAndLinks: string[] = [];
  const headScripts: string[] = [];
  const bodyScripts: string[] = [];
  const artboardStyles: PatchStyleTag[] = [];
  let baseHtmlAttrsList: Array<{ name: string; value: string }> = [{ name: 'lang', value: 'en' }];
  let bodyAttrs: Record<string, string> = {};
  let bodyHtml = '';
  const isFullDoc = FULL_DOC_RE.test(html);

  if (isFullDoc) {
    const doc = parse(html);
    const htmlEl = findDirectElement(doc, 'html');
    if (htmlEl) {
      if (htmlEl.attrs.length > 0) {
        baseHtmlAttrsList = htmlEl.attrs.map((a) => ({
          name: a.name.toLowerCase(),
          value: a.value,
        }));
      }
      const headEl = findDirectElement(htmlEl, 'head');
      if (headEl) {
        for (const node of headEl.childNodes) {
          if (!isElement(node)) continue;
          const tag = node.tagName.toLowerCase();
          if (tag === 'script') {
            if (!isExternalCdnTailwindOrLucideScript(node)) {
              headScripts.push(serializeOuter(node));
            }
            continue;
          }
          if (tag === 'style') {
            const css = hoistGoogleFontCss(
              rewriteOcAssetUrlsInCss(getElementInnerText(node), assetBaseUrl),
              googleFontUrls,
            );
            artboardStyles.push({ attrs: attrsToRecord(node.attrs), css });
            continue;
          }
          if (tag === 'meta' && getAttr(node, 'charset') !== undefined) {
            continue;
          }
          if (tag === 'link' || tag === 'meta' || tag === 'title' || tag === 'base') {
            headMetaAndLinks.push(serializeOuter(node));
          }
        }
      }
      const bodyEl = findDirectElement(htmlEl, 'body');
      if (bodyEl) {
        rewriteOcAssetUrlsInElement(bodyEl, assetBaseUrl);
        bodyAttrs = attrsToRecord(bodyEl.attrs);
        stripStylesAndScriptsForPatch(
          bodyEl,
          artboardStyles,
          bodyScripts,
          googleFontUrls,
          assetBaseUrl,
        );
        bodyHtml = serialize(bodyEl);
      }
    }
  } else {
    const fragment = parseFragment(html);
    stripStylesAndScriptsForPatch(
      fragment,
      artboardStyles,
      bodyScripts,
      googleFontUrls,
      assetBaseUrl,
    );
    bodyHtml = serialize(fragment);
  }

  const baseHtmlAttrs = attrsToRecord(baseHtmlAttrsList);
  const nonDataHtmlAttrs = baseHtmlAttrsList
    .filter((a) => !a.name.startsWith('data-') || a.name.startsWith('data-open-canvas-'))
    .map((a) => `${a.name}=${a.value}`)
    .sort();
  const dataHtmlAttrs = baseHtmlAttrsList
    .filter((a) => a.name.startsWith('data-') && !a.name.startsWith('data-open-canvas-'))
    .map((a) => `${a.name}=${a.value}`)
    .sort();

  const headSignature = JSON.stringify({
    isFullDoc,
    headMetaAndLinks,
    nonDataHtmlAttrs,
    dataHtmlAttrs,
  });
  const scriptsSignature = JSON.stringify({ headScripts, bodyScripts });
  const hasScripts = headScripts.length > 0 || bodyScripts.length > 0;
  const artboardStylesKey = JSON.stringify(artboardStyles);

  return {
    headSignature,
    scriptsSignature,
    hasScripts,
    needsLucide: LUCIDE_RE.test(html),
    artboardStyles,
    artboardStylesKey,
    bodyAttrs,
    bodyHtml,
    baseHtmlAttrs,
    htmlGoogleFontUrls: googleFontUrls,
  };
}

/** Captures the initial committed state of a freshly loaded `srcDoc` iframe. */
export function createCommittedArtboardState(inputs: ArtboardRenderInputs): CommittedArtboardState {
  const assetBaseUrl = normalizeAssetBaseUrl(inputs.vendorBaseUrl, inputs.assetBaseUrl);
  const structure = parseArtboardStructure(inputs.html, assetBaseUrl);
  const { layers, cssGoogleFontUrls } = computeLayers(inputs, assetBaseUrl);
  const tweakDataAttrs = extractTweakDataAttrs(inputs.tweakControls);
  return {
    inputs,
    structure,
    layers,
    tweakDataAttrs,
    googleFontUrlsKey: buildGoogleFontUrlsKey(structure.htmlGoogleFontUrls, cssGoogleFontUrls),
    boardFontsKey: buildBoardFontsKey(inputs.boardFonts),
  };
}

export interface PlanArtboardUpdateOptions {
  isReady: boolean;
  isVirtualized: boolean;
  patchId: string;
}

/**
 * Decides whether an artboard update can be applied via zero-reload `oc:patch-document`
 * (`mode: 'styles'` or `mode: 'body'`), is a no-op, or requires a full `srcDoc` reload.
 */
export function planArtboardUpdate(
  prev: CommittedArtboardState | null,
  nextInputs: ArtboardRenderInputs,
  options: PlanArtboardUpdateOptions,
): ArtboardPatchPlan {
  if (options.isVirtualized) {
    return { kind: 'reload', reason: 'virtualized' };
  }
  if (!prev) {
    return { kind: 'reload', reason: 'initial' };
  }
  if (!options.isReady) {
    return { kind: 'reload', reason: 'not-ready' };
  }
  if (prev.inputs.artboardId !== nextInputs.artboardId) {
    return { kind: 'reload', reason: 'artboard-id' };
  }
  if (prev.inputs.vendorBaseUrl !== nextInputs.vendorBaseUrl) {
    return { kind: 'reload', reason: 'vendor-url' };
  }
  if (prev.inputs.assetBaseUrl !== nextInputs.assetBaseUrl) {
    return { kind: 'reload', reason: 'asset-url' };
  }
  if (prev.inputs.cloudCsp !== nextInputs.cloudCsp) {
    return { kind: 'reload', reason: 'csp' };
  }
  const prevHasCompiled = prev.inputs.precompiledTailwindCss !== undefined;
  const nextHasCompiled = nextInputs.precompiledTailwindCss !== undefined;
  if (prevHasCompiled !== nextHasCompiled) {
    return { kind: 'reload', reason: 'tailwind-mode-switch' };
  }
  const nextBoardFontsKey = buildBoardFontsKey(nextInputs.boardFonts);
  if (nextBoardFontsKey !== prev.boardFontsKey) {
    return { kind: 'reload', reason: 'board-fonts' };
  }

  const assetBaseUrl = normalizeAssetBaseUrl(nextInputs.vendorBaseUrl, nextInputs.assetBaseUrl);
  const { layers: nextLayers, cssGoogleFontUrls } = computeLayers(nextInputs, assetBaseUrl);
  const nextTweakDataAttrs = extractTweakDataAttrs(nextInputs.tweakControls);
  const styleDiff = computeLayerStyleDiff(prev.layers, nextLayers);
  const dataAttrDiff = computeDataAttrPatch(
    prev.tweakDataAttrs,
    nextTweakDataAttrs,
    prev.structure.baseHtmlAttrs,
  );

  // Fast path: HTML is identical -> styles-only patch (no parse5 work!).
  if (nextInputs.html === prev.inputs.html) {
    const nextGoogleFontsKey = buildGoogleFontUrlsKey(
      prev.structure.htmlGoogleFontUrls,
      cssGoogleFontUrls,
    );
    if (nextGoogleFontsKey !== prev.googleFontUrlsKey) {
      return { kind: 'reload', reason: 'google-fonts' };
    }
    if (!styleDiff && !dataAttrDiff) {
      return { kind: 'noop' };
    }
    return {
      kind: 'patch',
      mode: 'styles',
      message: {
        type: 'oc:patch-document',
        patchId: options.patchId,
        mode: 'styles',
        ...(styleDiff ? { styles: styleDiff } : {}),
        ...(dataAttrDiff ? { dataAttrs: dataAttrDiff } : {}),
      },
      nextState: {
        inputs: nextInputs,
        structure: prev.structure,
        layers: nextLayers,
        tweakDataAttrs: nextTweakDataAttrs,
        googleFontUrlsKey: nextGoogleFontsKey,
        boardFontsKey: nextBoardFontsKey,
      },
    };
  }

  // HTML changed -> verify structural compatibility before morphing body.
  const nextStructure = parseArtboardStructure(nextInputs.html, assetBaseUrl);
  if (nextStructure.headSignature !== prev.structure.headSignature) {
    return { kind: 'reload', reason: 'head-changed' };
  }
  if (nextStructure.scriptsSignature !== prev.structure.scriptsSignature) {
    return { kind: 'reload', reason: 'scripts-changed' };
  }
  if (prev.structure.hasScripts || nextStructure.hasScripts) {
    return { kind: 'reload', reason: 'has-scripts' };
  }
  if (!prev.structure.needsLucide && nextStructure.needsLucide) {
    return { kind: 'reload', reason: 'lucide-added' };
  }
  const nextGoogleFontsKey = buildGoogleFontUrlsKey(
    nextStructure.htmlGoogleFontUrls,
    cssGoogleFontUrls,
  );
  if (nextGoogleFontsKey !== prev.googleFontUrlsKey) {
    return { kind: 'reload', reason: 'google-fonts' };
  }

  const artboardStylesChanged =
    nextStructure.artboardStylesKey !== prev.structure.artboardStylesKey;
  const bodyDataAttrDiff = computeDataAttrPatch(
    prev.tweakDataAttrs,
    nextTweakDataAttrs,
    nextStructure.baseHtmlAttrs,
  );

  return {
    kind: 'patch',
    mode: 'body',
    message: {
      type: 'oc:patch-document',
      patchId: options.patchId,
      mode: 'body',
      bodyHtml: nextStructure.bodyHtml,
      bodyAttrs: nextStructure.bodyAttrs,
      ...(artboardStylesChanged
        ? {
            artboardStyles: nextStructure.artboardStyles,
            prevArtboardStyles: prev.structure.artboardStyles.map((s) => s.css),
          }
        : {}),
      ...(styleDiff ? { styles: styleDiff } : {}),
      ...(bodyDataAttrDiff ? { dataAttrs: bodyDataAttrDiff } : {}),
    },
    nextState: {
      inputs: nextInputs,
      structure: nextStructure,
      layers: nextLayers,
      tweakDataAttrs: nextTweakDataAttrs,
      googleFontUrlsKey: nextGoogleFontsKey,
      boardFontsKey: nextBoardFontsKey,
    },
  };
}
