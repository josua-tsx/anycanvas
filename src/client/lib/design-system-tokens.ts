import { extractRootCssVariables } from '../../shared/css-tokens.js';
import type { Artboard, CssTokenEntry } from '../../shared/types.js';
import { analyzeTokenContrast, type ContrastCheckResult } from './contrast-fix.js';

export interface GroupedDesignTokens {
  colors: CssTokenEntry[];
  sizes: CssTokenEntry[];
  other: CssTokenEntry[];
}

export interface TokenDiffEntry {
  name: string;
  before: string | null;
  after: string | null;
}

/**
 * Groups `:root` CSS variables from a tokens stylesheet by `CssTokenKind`.
 */
export function groupDesignTokens(tokensCss: string): GroupedDesignTokens {
  const entries = extractRootCssVariables(tokensCss, 'board-tokens');
  const colors: CssTokenEntry[] = [];
  const sizes: CssTokenEntry[] = [];
  const other: CssTokenEntry[] = [];

  for (const entry of entries) {
    if (entry.kind === 'color') {
      colors.push(entry);
    } else if (entry.kind === 'length' || entry.kind === 'number') {
      sizes.push(entry);
    } else {
      other.push(entry);
    }
  }

  return { colors, sizes, other };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns IDs of artboards whose HTML or artboard-level tokens reference `var(--tokenName)`.
 */
export function findTokenUsageArtboardIds(
  tokenName: string,
  artboards: readonly Artboard[],
): string[] {
  const trimmed = tokenName.trim();
  if (!trimmed.startsWith('--')) {
    return [];
  }
  const refRegex = new RegExp(`var\\(\\s*${escapeRegExp(trimmed)}\\s*(?:[,)])`);
  const matched: string[] = [];
  for (const artboard of artboards) {
    if (
      refRegex.test(artboard.html) ||
      (artboard.tokensCss !== null && refRegex.test(artboard.tokensCss))
    ) {
      matched.push(artboard.id);
    }
  }
  return matched;
}

/**
 * Computes added, modified, and removed `:root` CSS custom properties between two CSS strings.
 */
export function diffTokensCss(beforeCss: string, afterCss: string): TokenDiffEntry[] {
  const beforeMap = new Map(
    extractRootCssVariables(beforeCss, 'board-tokens').map((entry) => [entry.name, entry.value]),
  );
  const afterMap = new Map(
    extractRootCssVariables(afterCss, 'board-tokens').map((entry) => [entry.name, entry.value]),
  );

  const diffs: TokenDiffEntry[] = [];
  for (const [name, beforeVal] of beforeMap.entries()) {
    const afterVal = afterMap.get(name) ?? null;
    if (afterVal === null) {
      diffs.push({ name, before: beforeVal, after: null });
    } else if (afterVal !== beforeVal) {
      diffs.push({ name, before: beforeVal, after: afterVal });
    }
  }
  for (const [name, afterVal] of afterMap.entries()) {
    if (!beforeMap.has(name)) {
      diffs.push({ name, before: null, after: afterVal });
    }
  }

  return diffs;
}

/**
 * Evaluates WCAG AA 4.5:1 contrast on a `:root` tokens stylesheet.
 */
export function checkDesignSystemContrast(tokensCss: string): ContrastCheckResult {
  const entries = extractRootCssVariables(tokensCss, 'board-tokens');
  return analyzeTokenContrast(entries);
}

export const SAMPLE_IMPORT_CSS = `:root {\n  --oc-brand: #0369a1;\n  --oc-surface: #ffffff;\n}`;

/**
 * Normalizes a CSS color string to a 6-digit hex for `<input type="color">`.
 */
export function toColorPickerHex(value: string): string {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(trimmed);
  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  }
  return '#0369a1';
}
