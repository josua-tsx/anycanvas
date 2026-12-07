import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const SERVER_SRC_DIR = join(REPO_ROOT, 'src', 'server');

const HINT_MESSAGE =
  'Pass a raw JS string (e.g. `const SCRIPT = "(() => { ... })()"; await page.evaluate(SCRIPT);`) instead of a function callback so esbuild keepNames (`tsx`) never injects `__name(...)` helpers into browser context.';

interface PageEvaluateViolation {
  file: string;
  line: number;
  snippet: string;
}

function findPageEvaluateCallbackViolations(
  source: string,
  fileLabel: string,
): PageEvaluateViolation[] {
  const sourceFile = ts.createSourceFile(
    fileLabel,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const violations: PageEvaluateViolation[] = [];
  const lines = source.split('\n');

  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'evaluate' &&
      node.arguments.length > 0
    ) {
      const firstArg = node.arguments[0];
      if (firstArg && (ts.isArrowFunction(firstArg) || ts.isFunctionExpression(firstArg))) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        violations.push({
          file: fileLabel,
          line: line + 1,
          snippet: (lines[line] ?? '').trim(),
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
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
  it('detects arrow and function expression callbacks including complex TypeScript signatures', () => {
    const violatingFixture = [
      'await page.evaluate(() => document.title);',
      'await page.evaluate(async (x) => x + 1, 1);',
      'await page.evaluate<string>((el) => el.textContent ?? "");',
      'await page.evaluate(el => el.tagName);',
      'await page.evaluate(function () { return 1; });',
      'await page.evaluate(async function check() { return true; });',
      'await page.evaluate<Record<string, number>>(() => ({ a: 1 }));',
      'await page.evaluate(async (): Promise<{ w: number }> => ({ w: 1 }));',
      'await page.evaluate((fn: (x: number) => void) => { fn(1); });',
      'const re = /[\'"]/; await page.evaluate(() => re.source);',
    ].join('\n');

    const violations = findPageEvaluateCallbackViolations(violatingFixture, 'fixture-bad.ts');
    expect(violations).toHaveLength(10);
    expect(violations.map((v) => v.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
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
      // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional test fixture string containing template syntax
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
