import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const SERVER_SRC_DIR = join(REPO_ROOT, 'src', 'server');

const PAGE_EVALUATE_CALLBACK_RE =
  /\bpage\.evaluate\s*(?:<[^>]*>\s*)?\(\s*(?:(?:async\s+)?function\b|(?:async\s+)?(?:\([^)]*\)\s*(?::\s*[^=>{]+)?|[A-Za-z_$][\w$]*)\s*=>)/g;

const HINT_MESSAGE =
  'Pass a raw JS string (e.g. `const SCRIPT = "(() => { ... })()"; await page.evaluate(SCRIPT);`) instead of a function callback so esbuild keepNames (`tsx`) never injects `__name(...)` helpers into browser context.';

interface PageEvaluateViolation {
  file: string;
  line: number;
  snippet: string;
}

function stripCommentsAndStrings(source: string): string {
  const tokenRe =
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g;
  return source.replace(tokenRe, (match) => match.replace(/[^\n]/g, ' '));
}

function findPageEvaluateCallbackViolations(
  source: string,
  fileLabel: string,
): PageEvaluateViolation[] {
  const sanitized = stripCommentsAndStrings(source);
  const violations: PageEvaluateViolation[] = [];
  const lines = source.split('\n');

  for (const match of sanitized.matchAll(PAGE_EVALUATE_CALLBACK_RE)) {
    const index = match.index ?? 0;
    const line = sanitized.slice(0, index).split('\n').length;
    violations.push({
      file: fileLabel,
      line,
      snippet: (lines[line - 1] ?? '').trim(),
    });
  }

  return violations;
}

function formatViolationError(violations: PageEvaluateViolation[]): string {
  const details = violations.map((v) => `  - ${v.file}:${v.line}: ${v.snippet}`).join('\n');
  return `Forbidden function callback in page.evaluate(...):\n${details}\n\nHint: ${HINT_MESSAGE}`;
}

function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('page.evaluate callback guardrail', () => {
  it('detects arrow and function expression callbacks in page.evaluate fixtures', () => {
    const violatingFixture = [
      'await page.evaluate(() => document.title);',
      'await page.evaluate(async (x) => x + 1, 1);',
      'await page.evaluate<string>((el) => el.textContent ?? "");',
      'await page.evaluate(el => el.tagName);',
      'await page.evaluate(function () { return 1; });',
      'await page.evaluate(async function check() { return true; });',
    ].join('\n');

    const violations = findPageEvaluateCallbackViolations(violatingFixture, 'fixture-bad.ts');
    expect(violations).toHaveLength(6);
    expect(violations.map((v) => v.line)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(formatViolationError(violations)).toContain('raw JS string');
    expect(formatViolationError(violations)).toContain('__name');
  });

  it('allows raw JS strings, identifiers, and comments in compliant fixtures', () => {
    const compliantFixture = [
      '// Do not call page.evaluate(() => window.location.href)',
      '/* page.evaluate(function() { return 1; }) */',
      'const msg = "avoid page.evaluate(() => {})";',
      'await page.evaluate(FONT_SETTLE_SCRIPT);',
      'await page.evaluate("(() => document.title)()");',
      'await page.evaluate(`(() => ${JSON.stringify("ok")})()`);',
    ].join('\n');

    const violations = findPageEvaluateCallbackViolations(compliantFixture, 'fixture-good.ts');
    expect(violations).toEqual([]);
  });

  it('passes across all src/server/**/*.ts files', () => {
    const serverFiles = collectTsFiles(SERVER_SRC_DIR);
    expect(serverFiles.length).toBeGreaterThan(0);

    const violations: PageEvaluateViolation[] = [];
    for (const filePath of serverFiles) {
      const source = readFileSync(filePath, 'utf8');
      const relPath = relative(REPO_ROOT, filePath);
      violations.push(...findPageEvaluateCallbackViolations(source, relPath));
    }

    if (violations.length > 0) {
      throw new Error(formatViolationError(violations));
    }
  });
});
