import { type DefaultTreeAdapterTypes, defaultTreeAdapter, parse, parseFragment } from 'parse5';
import { extractStyleBlocksFromHtml, resolveEffectiveTokens } from './css-tokens.js';
import type {
  Artboard,
  ArtboardAuditReport,
  AuditIssue,
  AuditRuleId,
  AuditSeverity,
  DomAuditMetrics,
  TweakControl,
} from './types.js';

type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const RULE_PENALTY: Record<AuditSeverity, number> = {
  error: 20,
  warn: 8,
};

const LOREM_RE = /\b(?:lorem ipsum|dolor sit amet|consectetur adipiscing|sed do eiusmod)\b/i;
const PLACEHOLDER_RE =
  /\b(?:acme corp|john doe|jane doe|coming soon placeholder|tbd\s*\/\s*tbd)\b/i;
const HEX_COLOR_RE = /#(?:[0-9a-f]{3}|[0-9a-f]{6})\b/gi;
const SLOP_GRADIENT_RE =
  /linear-gradient\([^)]*(?:#6366f1|#8b5cf6|#a855f7|#ec4899|indigo|purple|violet)[^)]*(?:#6366f1|#8b5cf6|#a855f7|#ec4899|indigo|purple|violet)/i;
const CLICHE_FONT_RE =
  /font-family\s*:\s*['"]?(?:Inter|Roboto|Arial)['"]?(?:\s*,\s*(?:Inter|Roboto|Arial|sans-serif))*\s*(?:;|}|$)/i;
const CLICHE_COPY_RE =
  /unlock the power of|revolutionize your workflow|seamless experience|elevate your|sarah chen|alex rivera/i;
const LARGE_HEADING_CLASS_RE = /\btext-(?:2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)\b/;
const ROUNDED_FULL_RE = /\b(?:rounded-full|animate-ping|animate-pulse)\b/;
const GLOW_COLOR_RE = /(?:purple|indigo|cyan|pink|#(?:6366f1|8b5cf6|a855f7|ec4899|22d3ee|06b6d4))/i;
const BOX_SHADOW_RE = /box-shadow\s*:\s*([^;]+)/gi;
const FORM_OR_MEDIA_TAGS = new Set([
  'img',
  'svg',
  'button',
  'input',
  'select',
  'textarea',
  'option',
  'label',
]);

export interface AuditArtboardStaticOptions {
  neutralSkill?: boolean;
}

const MAX_AUDIT_CACHE_ENTRIES = 256;
const MAX_AUDIT_CACHE_HTML_CHARS = 512_000;
const auditStaticCache = new Map<string, ArtboardAuditReport>();
let auditCacheHits = 0;
let auditCacheMisses = 0;

export function getTweakControlsAuditSignature(controls?: readonly TweakControl[]): string {
  if (!controls || controls.length === 0) {
    return '';
  }
  let out = '';
  for (const control of controls) {
    if (control.target.type === 'css-var') {
      out += `${control.target.name.length}:${control.target.name}=${control.value.length}:${control.value}|`;
    }
  }
  return out;
}

export function clearAuditStaticCache(): void {
  auditStaticCache.clear();
  auditCacheHits = 0;
  auditCacheMisses = 0;
}

export function getAuditStaticCacheStats(): {
  entries: number;
  hits: number;
  misses: number;
} {
  return {
    entries: auditStaticCache.size,
    hits: auditCacheHits,
    misses: auditCacheMisses,
  };
}

function isElement(node: ChildNode): node is Element {
  return defaultTreeAdapter.isElementNode(node);
}

function getAttr(el: Element, name: string): string | undefined {
  const lower = name.toLowerCase();
  return el.attrs.find((a) => a.name.toLowerCase() === lower)?.value;
}

function parseHexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0]! + clean[0]!, 16);
    const g = Number.parseInt(clean[1]! + clean[1]!, 16);
    const b = Number.parseInt(clean[2]! + clean[2]!, 16);
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return [r, g, b];
  }
  return null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrastRatioHex(fgHex: string, bgHex: string): number | null {
  const fg = parseHexToRgb(fgHex);
  const bg = parseHexToRgb(bgHex);
  if (!fg || !bg) {
    return null;
  }
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function stripRootBlocks(css: string): string {
  return css.replace(/:root(?:\[[^\]]+\])*\s*\{[^}]*\}/gi, '');
}

function getTextContent(el: Element): string {
  let out = '';
  for (const child of el.childNodes) {
    if (defaultTreeAdapter.isTextNode(child)) {
      out += child.value;
    } else if (isElement(child)) {
      out += getTextContent(child);
    }
  }
  return out;
}

function describeElement(el: Element): string {
  const id = getAttr(el, 'id');
  if (id) {
    return `#${id}`;
  }
  const cls = getAttr(el, 'class')?.trim().split(/\s+/)[0];
  return cls ? `${el.tagName}.${cls}` : el.tagName;
}

export function computeAuditScore(issues: readonly AuditIssue[]): number {
  let score = 100;
  for (const issue of issues) {
    score -= RULE_PENALTY[issue.severity];
  }
  return Math.max(0, score);
}

export function isAuditPassing(report: ArtboardAuditReport): boolean {
  const errorCount = report.issues.filter((i) => i.severity === 'error').length;
  return report.score >= 80 && errorCount === 0;
}

/**
 * Deterministic static anti-slop HTML/CSS audit (AC-7).
 */
export function auditArtboardStatic(
  artboard: Pick<Artboard, 'html' | 'tokensCss' | 'source'> & { tweakControls?: TweakControl[] },
  boardTokensCss: string,
  options: AuditArtboardStaticOptions = {},
): ArtboardAuditReport {
  const agent = artboard.source?.agent ?? '';
  if (agent === 'screenshot') {
    return { score: 100, mode: 'static', issues: [] };
  }

  const suppressTaste = options.neutralSkill === true;
  const artboardTokensCss = artboard.tokensCss ?? '';
  const tweakSig = getTweakControlsAuditSignature(artboard.tweakControls);
  const canCache = artboard.html.length <= MAX_AUDIT_CACHE_HTML_CHARS;
  const cacheKey = canCache
    ? `${suppressTaste ? '1' : '0'}:${agent.length}:${agent};${boardTokensCss.length}:${boardTokensCss};${artboardTokensCss.length}:${artboardTokensCss};${tweakSig.length}:${tweakSig};${artboard.html.length}:${artboard.html}`
    : '';

  if (canCache) {
    const cached = auditStaticCache.get(cacheKey);
    if (cached) {
      auditStaticCache.delete(cacheKey);
      auditStaticCache.set(cacheKey, cached);
      auditCacheHits += 1;
      return cached;
    }
  }
  auditCacheMisses += 1;

  const issues: AuditIssue[] = [];
  const seenKeys = new Set<string>();
  const pushUnique = (
    ruleId: AuditRuleId,
    severity: AuditSeverity,
    message: string,
    fixHint: string,
    selector?: string,
  ) => {
    const key = `${ruleId}::${selector ?? ''}`;
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);
    issues.push({ ruleId, severity, message, selector, fixHint });
  };

  const effectiveTokens = resolveEffectiveTokens(
    artboard.html,
    boardTokensCss,
    artboard.tokensCss,
    artboard.tweakControls,
  );
  const hasAnyTokens = effectiveTokens.length > 0;
  const hasFontToken = effectiveTokens.some((t) => /font/i.test(t.name));

  if (!hasAnyTokens && !suppressTaste) {
    pushUnique(
      'MISSING_TOKENS',
      'warn',
      'Board and artboard define zero :root CSS custom properties.',
      'Apply a design skill or define semantic :root CSS tokens in Board.tokensCss.',
    );
  }

  const root = /^\s*(?:<!doctype\b|<html[\s>])/i.test(artboard.html)
    ? parse(artboard.html)
    : parseFragment(artboard.html);

  const nonRootStyleCss = extractStyleBlocksFromHtml(artboard.html).map(stripRootBlocks).join('\n');

  if (
    !suppressTaste &&
    (SLOP_GRADIENT_RE.test(nonRootStyleCss) || SLOP_GRADIENT_RE.test(artboard.html))
  ) {
    pushUnique(
      'AI_SLOP_GRADIENT',
      'warn',
      'Detected generic purple/indigo multi-stop gradient cliché.',
      'Use deliberate solid surfaces or subtle tonal steps from :root tokens.',
    );
  }

  if (!suppressTaste && hasFontToken && CLICHE_FONT_RE.test(nonRootStyleCss)) {
    pushUnique(
      'CLICHE_FONT',
      'warn',
      'Hardcoded generic Inter/Roboto/Arial font-family overrides board font tokens.',
      'Reference var(--font-sans) / var(--font-display) / var(--font-mono).',
    );
  }

  if (!suppressTaste && hasAnyTokens) {
    const hardcodedMatches = nonRootStyleCss.match(HEX_COLOR_RE) ?? [];
    if (hardcodedMatches.length > 0) {
      const uniqueHexes = Array.from(new Set(hardcodedMatches.map((h) => h.toLowerCase())));
      const preview = uniqueHexes.slice(0, 8).join(', ');
      const extra = uniqueHexes.length > 8 ? ` (+${uniqueHexes.length - 8} more)` : '';
      pushUnique(
        'HARDCODED_COLOR',
        'warn',
        `Found ${uniqueHexes.length} hardcoded hex color literal(s) (${preview}${extra}) in <style> bypassing :root tokens.`,
        'Replace hardcoded hex literals with semantic var(--*) tokens.',
      );
    }
  }

  let visibleText = '';
  let semanticHeadingCount = 0;
  let fakeHeadingCount = 0;

  const isLargeHeadingStyled = (el: Element): boolean => {
    const cls = getAttr(el, 'class') ?? '';
    if (LARGE_HEADING_CLASS_RE.test(cls)) {
      return true;
    }
    const style = getAttr(el, 'style') ?? '';
    const sizeMatch = /font-size\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style);
    return sizeMatch !== null && Number(sizeMatch[1]) >= 24;
  };

  const isDecorativeMiniDot = (el: Element, tag: string): boolean => {
    if (FORM_OR_MEDIA_TAGS.has(tag)) {
      return false;
    }
    const cls = getAttr(el, 'class') ?? '';
    const style = getAttr(el, 'style') ?? '';
    const rounded = ROUNDED_FULL_RE.test(cls) || /border-radius\s*:\s*(?:50%|9999px)/i.test(style);
    const ping = /\banimate-(?:ping|pulse)\b/.test(cls);
    if (!rounded && !ping) {
      return false;
    }
    const widthMatch = /(?:^|;)\s*width\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style);
    const heightMatch = /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style);
    const wClass = /\bw-(?:1|2|3)\b/.test(cls);
    const hClass = /\bh-(?:1|2|3)\b/.test(cls);
    const tiny =
      wClass ||
      hClass ||
      (widthMatch !== null && Number(widthMatch[1]) <= 12) ||
      (heightMatch !== null && Number(heightMatch[1]) <= 12);
    if (!tiny && !ping) {
      return false;
    }
    const text = getTextContent(el).trim();
    return text.length === 0;
  };

  const hasExcessiveGlow = (css: string): boolean => {
    BOX_SHADOW_RE.lastIndex = 0;
    for (const match of css.matchAll(BOX_SHADOW_RE)) {
      const value = match[1] ?? '';
      if (!GLOW_COLOR_RE.test(value)) {
        continue;
      }
      const blurMatch = /(?:\d+(?:\.\d+)?)px\s+(\d+(?:\.\d+)?)px/g.exec(
        value.replace(/inset/gi, ''),
      );
      if (blurMatch && Number(blurMatch[1]) >= 20) {
        return true;
      }
      if (/\d{2,}px/.test(value) && GLOW_COLOR_RE.test(value)) {
        const sizes = [...value.matchAll(/(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
        if (sizes.some((n) => n >= 20)) {
          return true;
        }
      }
    }
    return /bg-clip-text/.test(css) && /gradient/.test(css);
  };

  const walk = (node: ParentNode): void => {
    for (const child of node.childNodes) {
      if (defaultTreeAdapter.isTextNode(child)) {
        const text = child.value;
        visibleText += text;
        if (LOREM_RE.test(text) || PLACEHOLDER_RE.test(text)) {
          pushUnique(
            'LOREM_IPSUM',
            'error',
            'Placeholder lorem ipsum or generic dummy copy detected.',
            'Replace placeholder text with realistic, domain-specific copy.',
          );
        }
        continue;
      }
      if (!isElement(child)) {
        continue;
      }
      const tag = child.tagName.toLowerCase();
      const selector = describeElement(child);

      if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
        semanticHeadingCount += 1;
      }
      if ((tag === 'div' || tag === 'span') && isLargeHeadingStyled(child)) {
        fakeHeadingCount += 1;
      }
      if (!suppressTaste && isDecorativeMiniDot(child, tag)) {
        pushUnique(
          'DECORATIVE_MINI_DOT',
          'warn',
          `Decorative mini-dot on ${selector}.`,
          'Remove status dots; use a text tag or a semantic icon.',
          selector,
        );
      }

      if (tag === 'img') {
        const alt = getAttr(child, 'alt');
        if (alt === undefined || alt.trim().length === 0) {
          pushUnique(
            'MISSING_ALT',
            'error',
            `Image element (${selector}) is missing a descriptive alt attribute.`,
            'Add a concise alt attribute describing the image content (or alt="" only for purely decorative assets with role="presentation").',
            selector,
          );
        }
      }

      const inlineStyle = getAttr(child, 'style');
      if (inlineStyle) {
        if (hasAnyTokens && !suppressTaste) {
          const hexMatch = inlineStyle.match(HEX_COLOR_RE);
          if (hexMatch && hexMatch.length > 0) {
            pushUnique(
              'HARDCODED_COLOR',
              'warn',
              `Inline style on ${selector} uses hardcoded color (${hexMatch[0]}) instead of :root tokens.`,
              'Use var(--*) tokens in CSS or style attributes.',
              selector,
            );
          }
        }
        const fgMatch = /(?:^|;)\s*color\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(inlineStyle);
        const bgMatch = /(?:^|;)\s*background(?:-color)?\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(
          inlineStyle,
        );
        if (fgMatch?.[1] && bgMatch?.[1]) {
          const ratio = contrastRatioHex(fgMatch[1], bgMatch[1]);
          if (ratio !== null && ratio < 4.5) {
            pushUnique(
              'LOW_CONTRAST_LITERAL',
              'error',
              `Inline color pair on ${selector} (${fgMatch[1]} on ${bgMatch[1]}) has contrast ${ratio.toFixed(2)}:1 (< 4.5:1).`,
              'Increase foreground/background contrast to at least 4.5:1 for WCAG AA.',
              selector,
            );
          }
        }
      }

      if (tag !== 'script' && tag !== 'style') {
        walk(child);
      }
    }
  };

  walk(root);

  const trimmedVisible = visibleText.replace(/\s+/g, ' ').trim();
  if (trimmedVisible.length > 0 && trimmedVisible.length < 40 && semanticHeadingCount === 0) {
    pushUnique(
      'UNSEMANTIC_HEADING_OR_EMPTY',
      'warn',
      'Screen copy is shorter than 40 characters.',
      'Add realistic product copy or a semantic heading.',
    );
  }
  if (!suppressTaste && fakeHeadingCount >= 3 && semanticHeadingCount === 0) {
    pushUnique(
      'UNSEMANTIC_HEADING_OR_EMPTY',
      'warn',
      'Large heading-styled div/span elements are used without h1–h3.',
      'Use semantic heading tags for screen titles.',
    );
  }
  if (!suppressTaste && CLICHE_COPY_RE.test(visibleText)) {
    pushUnique(
      'GENERIC_AI_CLICHE_COPY',
      'warn',
      'Generic AI cliché copy detected.',
      'Rewrite with specific product language.',
    );
  }
  if (!suppressTaste && (hasExcessiveGlow(nonRootStyleCss) || hasExcessiveGlow(artboard.html))) {
    pushUnique(
      'EXCESSIVE_GLOW_OR_GLASS',
      'warn',
      'Neon glow or gradient-clipped text looks like AI slop.',
      'Use restrained shadows; apple-hig may keep subtle backdrop-filter glass.',
    );
  }

  const report: ArtboardAuditReport = {
    score: computeAuditScore(issues),
    mode: 'static',
    issues,
  };
  if (canCache) {
    if (auditStaticCache.size >= MAX_AUDIT_CACHE_ENTRIES) {
      const oldest = auditStaticCache.keys().next().value;
      if (oldest !== undefined) {
        auditStaticCache.delete(oldest);
      }
    }
    auditStaticCache.set(cacheKey, report);
  }
  return report;
}

/**
 * Folds computed headless-Chromium DOM/WCAG audit metrics into a static audit report (AC-9).
 */
export function foldDomAuditMetrics(
  baseReport: ArtboardAuditReport,
  domMetrics: DomAuditMetrics,
): ArtboardAuditReport {
  const issues: AuditIssue[] = [...baseReport.issues];

  if (domMetrics.horizontalOverflowPx > 0) {
    issues.push({
      ruleId: 'HORIZONTAL_OVERFLOW',
      severity: 'error',
      message: `Horizontal overflow detected (${Math.round(domMetrics.horizontalOverflowPx)}px wider than viewport).`,
      fixHint: 'Constrain wide elements, grids, or tables within 100% viewport width.',
    });
  }

  for (const selector of domMetrics.clippedSelectors) {
    issues.push({
      ruleId: 'CLIPPED_TEXT',
      severity: 'warn',
      selector,
      message: `Text inside ${selector} appears clipped or overflowing its container.`,
      fixHint: 'Adjust container height, padding, or text wrapping so copy fits cleanly.',
    });
  }

  for (const selector of domMetrics.occludedSelectors ?? []) {
    issues.push({
      ruleId: 'OCCLUDED_TEXT',
      severity: 'warn',
      selector,
      message: `Text inside ${selector} is painted over by an earlier background layer.`,
      fixHint:
        'Give the text a positioned stacking context (position: relative; z-index) above decorative layers.',
    });
  }

  for (const item of domMetrics.lowContrastSelectors) {
    const displayRatio = Math.floor(item.ratio * 100) / 100;
    const label = item.textSnippet ? `${item.selector} ("${item.textSnippet}")` : item.selector;
    issues.push({
      ruleId: 'LOW_CONTRAST_COMPUTED',
      severity: 'error',
      selector: item.selector,
      message: `Computed WCAG contrast for ${label} is ${displayRatio.toFixed(2)}:1 (requires >= ${item.required.toFixed(1)}:1).`,
      fixHint: 'Update foreground or surface tokens so computed text contrast meets WCAG AA.',
    });
  }

  for (const src of domMetrics.brokenImages) {
    issues.push({
      ruleId: 'BROKEN_IMAGE',
      severity: 'error',
      message: `Image failed to load inside artboard: ${src}`,
      fixHint: 'Ensure the image points to a valid uploaded /oc-assets/* URL or inline SVG.',
    });
  }

  for (const errMsg of domMetrics.runtimeErrors) {
    issues.push({
      ruleId: 'RUNTIME_ERROR',
      severity: 'error',
      message: `Runtime JS error during render: ${errMsg}`,
      fixHint: 'Fix the throwing inline script before shipping.',
    });
  }

  if (domMetrics.contentFillRatio !== undefined && domMetrics.contentFillRatio < 0.45) {
    issues.push({
      ruleId: 'VIEWPORT_UNDERFILL',
      severity: 'warn',
      message: `Visible content fills only ${Math.round(domMetrics.contentFillRatio * 100)}% of the viewport height, leaving a collapsed vertical void.`,
      fixHint:
        'Distribute sections, cards, or vertical rhythm so meaningful content balances the viewport height (>= 45% fill).',
    });
  }

  if (domMetrics.typographyScaleRatio !== undefined && domMetrics.typographyScaleRatio < 1.25) {
    issues.push({
      ruleId: 'FLAT_TYPOGRAPHY',
      severity: 'warn',
      message: `Typography hierarchy is flat (max/median font-size ratio ${domMetrics.typographyScaleRatio.toFixed(2)}x < 1.25x).`,
      fixHint:
        'Increase display/heading scale relative to body copy (>= 1.25x ratio) to establish clear visual hierarchy.',
    });
  }

  return {
    score: computeAuditScore(issues),
    mode: 'chromium',
    issues,
    domMetrics,
  };
}
