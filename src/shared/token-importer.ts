import { extractRootCssVariables, upsertRootCssVariables } from './css-tokens.js';
import { MAX_BOARD_TEXT_BYTES } from './types.js';

export type TokenImportFormat = 'auto' | 'css' | 'tailwind' | 'json';
export type TokenImportErrorCode = 'INVALID_INPUT' | 'PAYLOAD_TOO_LARGE' | 'NO_TOKENS_FOUND';

export class TokenImportError extends Error {
  readonly code: TokenImportErrorCode;
  readonly status: number;

  constructor(code: TokenImportErrorCode, message: string) {
    super(message);
    this.name = 'TokenImportError';
    this.code = code;
    this.status = code === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
  }
}

const JS_CONFIG_RE =
  /\b(?:module\.exports|export\s+default|require\s*\(|import\s+[\w*{])/m;
const THEME_BLOCK_RE = /@theme(?:\s+[a-zA-Z0-9_-]+)?\s*\{([\s\S]*?)\}/gi;
const DECL_RE = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);?/g;

function sanitizeCssVarSegment(segment: string): string {
  return segment
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractCssVarDeclarations(body: string, out: Record<string, string>): void {
  const cleaned = body.replace(/\/\*[\s\S]*?\*\//g, '');
  DECL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DECL_RE.exec(cleaned)) !== null) {
    const name = match[1]!.trim();
    const value = match[2]!.trim();
    if (name.startsWith('--') && value.length > 0) {
      out[name] = value;
    }
  }
}

function collectJsonTokens(
  node: unknown,
  path: string[],
  out: Record<string, string>,
): void {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return;
  }
  const record = node as Record<string, unknown>;
  const rawVal = record.$value ?? record.value;
  if (rawVal !== undefined && rawVal !== null) {
    if (
      typeof rawVal === 'string' ||
      typeof rawVal === 'number' ||
      typeof rawVal === 'boolean'
    ) {
      const varName = path.map(sanitizeCssVarSegment).filter(Boolean).join('-');
      if (varName.length > 0) {
        out[`--${varName}`] = String(rawVal).trim();
      }
      return;
    }
  }

  for (const [key, child] of Object.entries(record)) {
    if (key.startsWith('$')) {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      const varName = [...path, key].map(sanitizeCssVarSegment).filter(Boolean).join('-');
      if (varName.length > 0) {
        out[`--${varName}`] = String(child).trim();
      }
      continue;
    }
    if (child && typeof child === 'object' && !Array.isArray(child)) {
      collectJsonTokens(child, [...path, key], out);
    }
  }
}

function parseJsonTokens(content: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new TokenImportError('INVALID_INPUT', `Malformed design tokens JSON: ${detail}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TokenImportError('INVALID_INPUT', 'Design tokens JSON must be an object');
  }
  const tokens: Record<string, string> = {};
  collectJsonTokens(parsed, [], tokens);
  return tokens;
}

/**
 * Statically parses `:root` CSS, Tailwind v4 `@theme` CSS, or W3C/Figma Design Tokens JSON
 * without executing any JavaScript/TypeScript code.
 */
export function parseDesignTokens(
  content: string,
  format: TokenImportFormat = 'auto',
): Record<string, string> {
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new TokenImportError('INVALID_INPUT', 'Token import content must be a non-empty string');
  }

  const byteLength = Buffer.byteLength(content, 'utf8');
  if (byteLength > MAX_BOARD_TEXT_BYTES) {
    throw new TokenImportError(
      'PAYLOAD_TOO_LARGE',
      `Token import payload exceeds ${MAX_BOARD_TEXT_BYTES} bytes (got ${byteLength} bytes)`,
    );
  }

  const trimmed = content.trim();
  if (JS_CONFIG_RE.test(trimmed)) {
    throw new TokenImportError(
      'INVALID_INPUT',
      'Executable JS/TS config files are not supported; supply CSS :root, Tailwind v4 @theme CSS, or W3C/Figma JSON tokens.',
    );
  }

  const resolvedFormat: Exclude<TokenImportFormat, 'auto'> =
    format === 'auto'
      ? trimmed.startsWith('{')
        ? 'json'
        : /@theme\b/i.test(trimmed)
          ? 'tailwind'
          : 'css'
      : format;

  let tokens: Record<string, string> = {};

  if (resolvedFormat === 'json') {
    tokens = parseJsonTokens(trimmed);
  } else {
    for (const entry of extractRootCssVariables(trimmed)) {
      tokens[entry.name] = entry.value;
    }
    THEME_BLOCK_RE.lastIndex = 0;
    let themeMatch: RegExpExecArray | null;
    while ((themeMatch = THEME_BLOCK_RE.exec(trimmed)) !== null) {
      extractCssVarDeclarations(themeMatch[1] ?? '', tokens);
    }
  }

  if (Object.keys(tokens).length === 0) {
    throw new TokenImportError(
      'NO_TOKENS_FOUND',
      'No design tokens (--* custom properties or JSON token entries) could be extracted.',
    );
  }

  return tokens;
}

/**
 * Merges extracted CSS custom properties into existing `Board.tokensCss`, validating
 * that the merged result stays within the 256 KB UTF-8 board text cap.
 */
export function mergeImportedTokens(
  existingTokensCss: string,
  importedTokens: Record<string, string>,
): string {
  const merged = upsertRootCssVariables(existingTokensCss, importedTokens);
  const bytes = Buffer.byteLength(merged, 'utf8');
  if (bytes > MAX_BOARD_TEXT_BYTES) {
    throw new TokenImportError(
      'PAYLOAD_TOO_LARGE',
      `Merged Board.tokensCss exceeds ${MAX_BOARD_TEXT_BYTES} bytes (got ${bytes} bytes)`,
    );
  }
  return merged;
}
