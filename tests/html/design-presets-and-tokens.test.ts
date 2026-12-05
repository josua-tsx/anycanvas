import { describe, expect, it } from 'vitest';
import { DESIGN_PRESETS, getDesignPreset } from '../../src/shared/design-presets.js';
import { mergeImportedTokens, parseDesignTokens, TokenImportError } from '../../src/shared/token-importer.js';

describe('Design presets & token importer (AC-1, AC-2)', () => {
  it('provides 6 distinct offline studio presets with DESIGN.md and :root tokens referencing bundled fonts', () => {
    expect(DESIGN_PRESETS).toHaveLength(6);
    const ids = new Set(DESIGN_PRESETS.map((p) => p.id));
    expect(ids).toEqual(
      new Set([
        'editorial-print',
        'swiss-technical',
        'warm-studio-craft',
        'dense-data-terminal',
        'soft-consumer-mobile',
        'mono-brutalist',
      ]),
    );

    for (const preset of DESIGN_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.summary.length).toBeGreaterThan(0);
      expect(preset.designMd.length).toBeGreaterThan(80);
      expect(preset.tokensCss).toContain(':root');
      expect(preset.tokensCss).toMatch(/Plus Jakarta Sans|Instrument Serif|JetBrains Mono/);
      expect(getDesignPreset(preset.id)?.id).toBe(preset.id);
    }

    expect(getDesignPreset('unknown-preset')).toBeNull();
  });

  it('parses CSS :root, Tailwind v4 @theme, and W3C/Figma Design Tokens JSON and merges cleanly', () => {
    const cssTokens = parseDesignTokens(
      `:root {\n  --brand-primary: #14532d;\n  --radius-md: 8px;\n}`,
      'css',
    );
    expect(cssTokens).toEqual({
      '--brand-primary': '#14532d',
      '--radius-md': '8px',
    });

    const tailwindTheme = parseDesignTokens(
      `@import "tailwindcss";\n@theme {\n  --color-surface: #faf8f5;\n  --font-display: "Instrument Serif", serif;\n}`,
      'tailwind',
    );
    expect(tailwindTheme).toEqual({
      '--color-surface': '#faf8f5',
      '--font-display': '"Instrument Serif", serif',
    });

    const w3cJson = parseDesignTokens(
      JSON.stringify({
        color: {
          bg: {
            canvas: { $value: '#f7f5f0', $type: 'color' },
            ink: { value: '#1c1917', type: 'color' },
          },
        },
        radius: {
          card: { $value: '10px', $type: 'dimension' },
        },
      }),
      'json',
    );
    expect(w3cJson).toEqual({
      '--color-bg-canvas': '#f7f5f0',
      '--color-bg-ink': '#1c1917',
      '--radius-card': '10px',
    });

    const merged = mergeImportedTokens(
      ':root {\n  --keep-me: #111111;\n  --brand-primary: #000000;\n}',
      cssTokens,
    );
    expect(merged).toContain('--keep-me: #111111;');
    expect(merged).toContain('--brand-primary: #14532d;');
    expect(merged).toContain('--radius-md: 8px;');
  });

  it('rejects malformed JSON, zero-token inputs, JS/TS configs, and > 256 KB payloads', () => {
    expect(() => parseDesignTokens('{ bad json', 'json')).toThrow(TokenImportError);
    expect(() => parseDesignTokens('body { color: red; }', 'css')).toThrow(TokenImportError);
    expect(() =>
      parseDesignTokens('export default { theme: { extend: { colors: { a: "#fff" } } } }', 'auto'),
    ).toThrow(TokenImportError);
    expect(() =>
      parseDesignTokens('module.exports = { theme: {} }', 'tailwind'),
    ).toThrow(TokenImportError);

    const oversized = `:root {\n  --big: ${'a'.repeat(260 * 1024)};\n}`;
    expect(() => parseDesignTokens(oversized, 'css')).toThrow(TokenImportError);
  });
});
