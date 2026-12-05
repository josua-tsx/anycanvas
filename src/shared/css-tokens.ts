import type { CssTokenEntry, CssTokenKind } from './types.js';

const COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const ROOT_BLOCK_RE = /:root\s*\{([^}]*)\}/gi;
const DECL_RE = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);?/g;
const STYLE_TAG_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOR_FN_RE = /^(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color|color-mix)\(/i;
const LENGTH_RE = /^-?\d+(?:\.\d+)?(?:px|rem|em|%|vw|vh|vmin|vmax|ch|ex|pt)$/i;
const NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

export function classifyCssTokenValue(value: string): CssTokenKind {
  const trimmed = value.trim();
  if (HEX_COLOR_RE.test(trimmed) || COLOR_FN_RE.test(trimmed)) {
    return 'color';
  }
  if (LENGTH_RE.test(trimmed)) {
    return 'length';
  }
  if (NUMBER_RE.test(trimmed)) {
    return 'number';
  }
  return 'string';
}

function stripCssComments(css: string): string {
  return css.replace(COMMENT_RE, '');
}

/**
 * Extracts `--*` custom properties declared inside `:root { ... }` blocks.
 */
export function extractRootCssVariables(
  css: string,
  source: CssTokenEntry['source'] = 'board-tokens',
): CssTokenEntry[] {
  if (!css || css.trim().length === 0) {
    return [];
  }
  const cleaned = stripCssComments(css);
  const byName = new Map<string, CssTokenEntry>();

  ROOT_BLOCK_RE.lastIndex = 0;
  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = ROOT_BLOCK_RE.exec(cleaned)) !== null) {
    const body = blockMatch[1] ?? '';
    DECL_RE.lastIndex = 0;
    let declMatch: RegExpExecArray | null;
    while ((declMatch = DECL_RE.exec(body)) !== null) {
      const name = declMatch[1]!.trim();
      const value = declMatch[2]!.trim();
      byName.set(name, {
        name,
        value,
        kind: classifyCssTokenValue(value),
        source,
      });
    }
  }

  return Array.from(byName.values());
}

/**
 * Extracts inline `<style>` tag contents from artboard HTML.
 */
export function extractStyleBlocksFromHtml(html: string): string[] {
  const blocks: string[] = [];
  STYLE_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = STYLE_TAG_RE.exec(html)) !== null) {
    if (match[1] !== undefined) {
      blocks.push(match[1]);
    }
  }
  return blocks;
}

/**
 * Resolves effective `:root` CSS variables in deterministic cascade order:
 * `artboard <style>` -> `Board.tokensCss` -> `Artboard.tokensCss`.
 */
export function resolveEffectiveTokens(
  artboardHtml: string,
  boardTokensCss: string,
  artboardTokensCss?: string | null,
): CssTokenEntry[] {
  const merged = new Map<string, CssTokenEntry>();

  for (const styleBlock of extractStyleBlocksFromHtml(artboardHtml)) {
    for (const entry of extractRootCssVariables(styleBlock, 'artboard-style')) {
      merged.set(entry.name, entry);
    }
  }

  for (const entry of extractRootCssVariables(boardTokensCss, 'board-tokens')) {
    merged.set(entry.name, entry);
  }

  if (artboardTokensCss) {
    for (const entry of extractRootCssVariables(artboardTokensCss, 'artboard-tokens')) {
      merged.set(entry.name, entry);
    }
  }

  return Array.from(merged.values());
}

/**
 * Serializes a map/record of CSS variable names to values as a `:root { ... }` block.
 */
export function serializeRootTokensCss(tokens: Record<string, string>): string {
  const entries = Object.entries(tokens).filter(
    ([name, val]) => name.startsWith('--') && val.trim().length > 0,
  );
  if (entries.length === 0) {
    return '';
  }
  const lines = entries.map(([name, val]) => `  ${name}: ${val.trim()};`);
  return `:root {\n${lines.join('\n')}\n}`;
}

/**
 * Upserts `:root` CSS variables onto an existing CSS snippet while preserving existing tokens.
 */
export function upsertRootCssVariables(
  existingCss: string,
  updates: Record<string, string>,
): string {
  const current = extractRootCssVariables(existingCss);
  const map: Record<string, string> = {};
  for (const entry of current) {
    map[entry.name] = entry.value;
  }
  for (const [name, value] of Object.entries(updates)) {
    if (name.startsWith('--')) {
      map[name] = value;
    }
  }
  return serializeRootTokensCss(map);
}
