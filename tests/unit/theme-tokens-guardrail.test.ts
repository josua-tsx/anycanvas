import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { contrastRatioHex } from '../../src/shared/artboard-audit.js';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const APP_FILE = join(REPO_ROOT, 'src', 'client', 'App.tsx');
const COMPONENTS_DIR = join(REPO_ROOT, 'src', 'client', 'components');
const STYLES_FILE = join(REPO_ROOT, 'src', 'client', 'styles.css');

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
const ALLOWED_HEX_COLORS = new Set(['#fff', '#ffffff']);
const LEGACY_TAILWIND_PALETTE_RE = /\b(?:slate|indigo|stone|zinc|neutral|gray)-[0-9]{2,3}\b/g;
const FOCUS_OUTLINE_NONE_RE = /\bfocus:outline-none\b/g;
const BARE_DIVIDE_RE = /\bdivide-(?:x|y)\b/;
const DIVIDE_COLOR_RE = /\bdivide-\[[^\]]+\]/;

const HINT_MESSAGE =
  'Use semantic `--oc-*` tokens from `src/client/styles.css` (e.g. `var(--oc-bg)`, `var(--oc-surface)`, `var(--oc-surface-2)`, `var(--oc-text)`, `var(--oc-text-muted)`, `var(--oc-border)`, `var(--oc-brand)`, `var(--oc-accent)`, `var(--oc-success)`) instead of hardcoded hex colors or Tailwind gray/indigo palette classes so both Dark and Light themes remain readable. For Tailwind v4 focus rings, replace `focus:outline-none` (which sets `--tw-outline-style: none` and cancels `focus-visible:outline-*`) with `outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]`. Pair `divide-y` / `divide-x` with `divide-[var(--oc-border)]` so dividers do not default to black.';

interface ThemeTokenViolation {
  file: string;
  line: number;
  match: string;
  snippet: string;
}

function isInsideSkippedContext(node: ts.Node): boolean {
  let curr: ts.Node | undefined = node.parent;
  while (curr) {
    // Allow example CSS snippets in HTML input/textarea `placeholder` attributes.
    if (ts.isJsxAttribute(curr) && ts.isIdentifier(curr.name) && curr.name.text === 'placeholder') {
      return true;
    }
    // `<input type="color">` requires a 6-digit `#rrggbb` fallback value.
    if (ts.isFunctionDeclaration(curr) && curr.name?.text === 'toColorPickerHex') {
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

function findThemeTokenViolations(source: string, fileLabel: string): ThemeTokenViolation[] {
  const scriptKind = fileLabel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    fileLabel,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const violations: ThemeTokenViolation[] = [];
  const lines = source.split('\n');

  const scanText = (text: string, node: ts.Node) => {
    if (isInsideSkippedContext(node)) {
      return;
    }
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const snippet = (lines[line] ?? '').trim();

    for (const m of text.matchAll(HEX_COLOR_RE)) {
      const hex = m[0];
      if (!ALLOWED_HEX_COLORS.has(hex.toLowerCase())) {
        violations.push({ file: fileLabel, line: line + 1, match: hex, snippet });
      }
    }
    for (const m of text.matchAll(LEGACY_TAILWIND_PALETTE_RE)) {
      violations.push({ file: fileLabel, line: line + 1, match: m[0], snippet });
    }
    for (const m of text.matchAll(FOCUS_OUTLINE_NONE_RE)) {
      violations.push({ file: fileLabel, line: line + 1, match: m[0], snippet });
    }
    const divideMatch = BARE_DIVIDE_RE.exec(text);
    if (divideMatch && !DIVIDE_COLOR_RE.test(text)) {
      violations.push({
        file: fileLabel,
        line: line + 1,
        match: `${divideMatch[0]} without divide-[var(--oc-border)]`,
        snippet,
      });
    }
  };

  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      scanText(node.text, node);
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

function formatViolationError(violations: ThemeTokenViolation[]): string {
  const details = violations
    .map((v) => `  - ${v.file}:${v.line} (${v.match}): ${v.snippet}`)
    .join('\n');
  return `Hardcoded theme colors or legacy Tailwind palette classes found in client chrome:\n${details}\n\nHint: ${HINT_MESSAGE}`;
}

function collectComponentFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectComponentFiles(fullPath));
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('theme-token guardrail', () => {
  it('flags hardcoded hex colors and legacy Tailwind palette classes', () => {
    const badFixture = [
      'export function Modal() {',
      '  return (',
      '    <div className="bg-slate-900 text-[#d6cfc5] border-indigo-500 focus:outline-none divide-y" style={{ background: "#0e0c0a" }}>',
      '      <span className="text-stone-400">Hi</span>',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    const violations = findThemeTokenViolations(badFixture, 'src/client/components/BadModal.tsx');
    expect(violations.map((v) => v.match)).toEqual([
      '#d6cfc5',
      'slate-900',
      'indigo-500',
      'focus:outline-none',
      'divide-y without divide-[var(--oc-border)]',
      '#0e0c0a',
      'stone-400',
    ]);
    expect(formatViolationError(violations)).toContain('--oc-');
    expect(formatViolationError(violations)).toContain('focus-visible:outline-solid');
    expect(formatViolationError(violations)).toContain('divide-[var(--oc-border)]');
  });

  it('allows semantic --oc-* tokens, white-on-brand #fff/#ffffff, placeholders, and toColorPickerHex', () => {
    const okFixture = [
      'function toColorPickerHex(v: string) { return "#6366f1"; }',
      'export function GoodModal() {',
      '  return (',
      '    <div className="divide-y divide-[var(--oc-border)]" style={{ background: "var(--oc-surface)", color: "var(--oc-text)" }}>',
      '      <button className="outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]" style={{ background: "var(--oc-brand)", color: "#ffffff" }}>Save</button>',
      '      <textarea placeholder=":root { --oc-brand: #e85d04; }" />',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    expect(findThemeTokenViolations(okFixture, 'src/client/components/GoodModal.tsx')).toEqual([]);
  });

  it('passes across src/client/App.tsx and all src/client/components/**/*.{ts,tsx}', () => {
    const files = [APP_FILE, ...collectComponentFiles(COMPONENTS_DIR)];
    expect(files.length).toBeGreaterThan(1);

    const violations: ThemeTokenViolation[] = [];
    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      const relPath = relative(REPO_ROOT, filePath).replaceAll('\\', '/');
      violations.push(...findThemeTokenViolations(source, relPath));
    }

    if (violations.length > 0) {
      throw new Error(formatViolationError(violations));
    }
  });

  it('enforces WCAG AA >= 4.5:1 contrast on semantic text tokens across dark and light themes', () => {
    const css = readFileSync(STYLES_FILE, 'utf8');
    const parseThemeBlock = (headerRe: RegExp) => {
      const match = headerRe.exec(css);
      expect(match?.[1]).toBeTruthy();
      const vars: Record<string, string> = {};
      for (const m of match![1]!.matchAll(/(--oc-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g)) {
        vars[m[1]!] = m[2]!;
      }
      return vars;
    };

    const darkVars = parseThemeBlock(/:root,\s*\n:root\[data-theme="dark"\]\s*\{([^}]*)\}/);
    const lightVars = parseThemeBlock(/:root\[data-theme="light"\]\s*\{([^}]*)\}/);

    const fgTokens = ['--oc-text', '--oc-text-muted', '--oc-text-subtle'] as const;
    const bgTokens = ['--oc-bg', '--oc-surface', '--oc-surface-2'] as const;

    for (const [themeName, vars] of [
      ['dark', darkVars],
      ['light', lightVars],
    ] as const) {
      for (const fg of fgTokens) {
        for (const bg of bgTokens) {
          const ratio = contrastRatioHex(vars[fg]!, vars[bg]!);
          expect(ratio, `${themeName} ${fg} (${vars[fg]}) on ${bg} (${vars[bg]})`).not.toBeNull();
          expect(
            ratio!,
            `${themeName} ${fg} (${vars[fg]}) on ${bg} (${vars[bg]}) = ${ratio?.toFixed(2)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }

    // Negative fixtures: previous low-contrast subtle tokens must be rejected
    expect(contrastRatioHex('#5b5b65', '#222228')!).toBeLessThan(4.5);
    expect(contrastRatioHex('#a1a1aa', '#ececf0')!).toBeLessThan(4.5);
  });
});
