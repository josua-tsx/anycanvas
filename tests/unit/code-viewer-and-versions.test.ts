import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractCssFromArtboardHtml,
  splitCodeLines,
} from '../../src/client/components/CodeViewerPanel.js';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

describe('CodeViewerPanel & zero CodeMirror dependencies (AC-4)', () => {
  it('has zero @codemirror/* or @lezer/highlight dependencies in package.json', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ];
    expect(allDeps.filter((d) => d.startsWith('@codemirror/') || d === '@lezer/highlight')).toEqual(
      [],
    );
  });

  it('extracts style blocks + board/artboard tokens into CSS tab text', () => {
    const css = extractCssFromArtboardHtml(
      '<style>.btn { color: red; }</style><div>Hi</div>',
      ':root { --brand: #0369a1; }',
      ':root { --brand: #0ea5e9; }',
    );
    expect(css).toContain('/* Board tokens */');
    expect(css).toContain('--brand: #0369a1;');
    expect(css).toContain('/* Artboard tokens */');
    expect(css).toContain('--brand: #0ea5e9;');
    expect(css).toContain('.btn { color: red; }');
  });

  it('splits source text into numbered lines without dropping trailing content', () => {
    expect(splitCodeLines('<a>\n  <b>hi</b>\n</a>')).toEqual(['<a>', '  <b>hi</b>', '</a>']);
    expect(splitCodeLines('')).toEqual(['']);
  });
});
