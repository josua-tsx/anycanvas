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
): ArtboardAuditReport {
  if (artboard.source?.agent === 'screenshot') {
    return { score: 100, mode: 'static', issues: [] };
  }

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

  if (!hasAnyTokens) {
    pushUnique(
      'MISSING_TOKENS',
      'warn',
      'Board and artboard define zero :root CSS custom properties.',
      'Apply a design preset or define semantic :root CSS tokens in Board.tokensCss.',
    );
  }

  const root = /^\s*(?:<!doctype\b|<html[\s>])/i.test(artboard.html)
    ? parse(artboard.html)
    : parseFragment(artboard.html);

  const nonRootStyleCss = extractStyleBlocksFromHtml(artboard.html).map(stripRootBlocks).join('\n');

  if (SLOP_GRADIENT_RE.test(nonRootStyleCss) || SLOP_GRADIENT_RE.test(artboard.html)) {
    pushUnique(
      'AI_SLOP_GRADIENT',
      'warn',
      'Detected generic purple/indigo multi-stop gradient cliché.',
      'Use deliberate solid surfaces or subtle tonal steps from :root tokens.',
    );
  }

  if (hasFontToken && CLICHE_FONT_RE.test(nonRootStyleCss)) {
    pushUnique(
      'CLICHE_FONT',
      'warn',
      'Hardcoded generic Inter/Roboto/Arial font-family overrides board font tokens.',
      'Reference var(--font-sans) / var(--font-display) / var(--font-mono).',
    );
  }

  if (hasAnyTokens) {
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

  const walk = (node: ParentNode): void => {
    for (const child of node.childNodes) {
      if (defaultTreeAdapter.isTextNode(child)) {
        const text = child.value;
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
        if (hasAnyTokens) {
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

  return {
    score: computeAuditScore(issues),
    mode: 'static',
    issues,
  };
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
