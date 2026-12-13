import { contrastRatioHex } from '../../shared/artboard-audit.js';
import type { CssTokenEntry } from '../../shared/types.js';

export const WCAG_AA_NORMAL_TEXT_RATIO = 4.5;

export interface ContrastTokenRef {
  name: string;
  hex: string;
}

export interface ContrastFixSuggestion {
  tokenName: string;
  originalHex: string;
  fixedHex: string;
  fixedRatio: number;
}

export type ContrastCheckResult =
  | {
      detected: false;
      reason: 'No hex color token pair detected';
    }
  | {
      detected: true;
      foreground: ContrastTokenRef;
      background: ContrastTokenRef;
      ratio: number;
      requiredRatio: number;
      passes: boolean;
      suggestedFix: ContrastFixSuggestion | null;
    };

const SHORT_HEX_RE = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const FULL_HEX_RE = /^#[0-9a-f]{6}$/i;

function normalizeHex(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (FULL_HEX_RE.test(trimmed)) {
    return trimmed;
  }
  const shortMatch = SHORT_HEX_RE.exec(trimmed);
  if (shortMatch) {
    return `#${shortMatch[1]}${shortMatch[1]}${shortMatch[2]}${shortMatch[2]}${shortMatch[3]}${shortMatch[3]}`;
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function mixRgb(
  from: [number, number, number],
  to: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ];
}

function isBgTokenName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === '--bg' ||
    lower === '--background' ||
    lower === '--surface' ||
    lower === '--paper' ||
    lower === '--canvas' ||
    /(?:^|-)(?:bg|background|surface|paper)(?:-|$)/.test(lower)
  );
}

function isFgTokenName(name: string): boolean {
  const lower = name.toLowerCase();
  if (isBgTokenName(lower)) {
    return false;
  }
  return (
    lower === '--text' ||
    lower === '--fg' ||
    lower === '--ink' ||
    lower === '--foreground' ||
    /(?:^|-)(?:text|fg|ink|foreground|primary)(?:-|$)/.test(lower)
  );
}

function scoreBgPriority(name: string): number {
  const lower = name.toLowerCase();
  if (lower === '--bg' || lower === '--background') return 0;
  if (lower === '--surface' || lower === '--paper' || lower === '--canvas') return 1;
  if (/--(?:bg|background)$/.test(lower)) return 2;
  return 3;
}

function scoreFgPriority(name: string): number {
  const lower = name.toLowerCase();
  if (lower === '--text' || lower === '--fg' || lower === '--ink' || lower === '--foreground')
    return 0;
  if (/--(?:text|fg|ink|foreground)$/.test(lower)) return 1;
  if (/text|ink|fg/.test(lower)) return 2;
  return 3;
}

function findCompliantToward(
  fgRgb: [number, number, number],
  bgHex: string,
  targetRgb: [number, number, number],
  minRatio: number,
): string | null {
  const targetHex = rgbToHex(targetRgb);
  const maxRatio = contrastRatioHex(targetHex, bgHex);
  if (maxRatio === null || maxRatio < minRatio) {
    return null;
  }

  let lo = 0;
  let hi = 1;
  let best = targetHex;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    const candidate = rgbToHex(mixRgb(fgRgb, targetRgb, mid));
    const ratio = contrastRatioHex(candidate, bgHex);
    if (ratio !== null && ratio >= minRatio) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

/**
 * Computes a deterministic hex foreground color close to `fgHex` that achieves
 * at least `minRatio` contrast against `bgHex`.
 */
export function computeCompliantHexColor(
  fgHex: string,
  bgHex: string,
  minRatio = WCAG_AA_NORMAL_TEXT_RATIO,
): string | null {
  const normFg = normalizeHex(fgHex);
  const normBg = normalizeHex(bgHex);
  if (!normFg || !normBg) {
    return null;
  }
  const currentRatio = contrastRatioHex(normFg, normBg);
  if (currentRatio === null) {
    return null;
  }
  if (currentRatio >= minRatio) {
    return normFg;
  }

  const fgRgb = hexToRgb(normFg);
  const [br, bg, bb] = hexToRgb(normBg);
  const bgBrightness = (br * 299 + bg * 587 + bb * 114) / 1000;
  const primaryTarget: [number, number, number] = bgBrightness >= 128 ? [0, 0, 0] : [255, 255, 255];
  const fallbackTarget: [number, number, number] =
    bgBrightness >= 128 ? [255, 255, 255] : [0, 0, 0];

  return (
    findCompliantToward(fgRgb, normBg, primaryTarget, minRatio) ??
    findCompliantToward(fgRgb, normBg, fallbackTarget, minRatio)
  );
}

/**
 * Analyzes effective CSS tokens (merged with optional live Tweaks draft overrides)
 * for a primary foreground/background hex pair and computes a 1-click WCAG 4.5:1 fix.
 */
export function analyzeTokenContrast(
  tokens: readonly CssTokenEntry[],
  draftOverrides?: Readonly<Record<string, string>>,
): ContrastCheckResult {
  const merged = new Map<string, string>();
  for (const token of tokens) {
    merged.set(token.name, token.value);
  }
  if (draftOverrides) {
    for (const [name, value] of Object.entries(draftOverrides)) {
      merged.set(name, value);
    }
  }

  const fgCandidates: Array<ContrastTokenRef & { priority: number }> = [];
  const bgCandidates: Array<ContrastTokenRef & { priority: number }> = [];

  for (const [name, rawValue] of merged.entries()) {
    const hex = normalizeHex(rawValue);
    if (!hex) {
      continue;
    }
    if (isBgTokenName(name)) {
      bgCandidates.push({ name, hex, priority: scoreBgPriority(name) });
    } else if (isFgTokenName(name)) {
      fgCandidates.push({ name, hex, priority: scoreFgPriority(name) });
    }
  }

  fgCandidates.sort((a, b) => a.priority - b.priority);
  bgCandidates.sort((a, b) => a.priority - b.priority);

  const fg = fgCandidates[0];
  const bg = bgCandidates[0];
  if (!fg || !bg) {
    return {
      detected: false,
      reason: 'No hex color token pair detected',
    };
  }

  const ratio = contrastRatioHex(fg.hex, bg.hex);
  if (ratio === null) {
    return {
      detected: false,
      reason: 'No hex color token pair detected',
    };
  }

  const passes = ratio >= WCAG_AA_NORMAL_TEXT_RATIO;
  let suggestedFix: ContrastFixSuggestion | null = null;
  if (!passes) {
    const fixedHex = computeCompliantHexColor(fg.hex, bg.hex, WCAG_AA_NORMAL_TEXT_RATIO);
    if (fixedHex) {
      const fixedRatio = contrastRatioHex(fixedHex, bg.hex) ?? WCAG_AA_NORMAL_TEXT_RATIO;
      suggestedFix = {
        tokenName: fg.name,
        originalHex: fg.hex,
        fixedHex,
        fixedRatio,
      };
    }
  }

  return {
    detected: true,
    foreground: { name: fg.name, hex: fg.hex },
    background: { name: bg.name, hex: bg.hex },
    ratio,
    requiredRatio: WCAG_AA_NORMAL_TEXT_RATIO,
    passes,
    suggestedFix,
  };
}
