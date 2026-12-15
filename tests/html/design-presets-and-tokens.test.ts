import { describe, expect, it } from 'vitest';
import { mergeDesignMd } from '../../src/server/quality-service.js';
import { upsertRootCssVariables } from '../../src/shared/css-tokens.js';
import { DESIGN_PRESETS, getDesignPreset } from '../../src/shared/design-presets.js';
import {
  mergeImportedTokens,
  parseDesignTokens,
  TokenImportError,
} from '../../src/shared/token-importer.js';
import { MAX_BOARD_TEXT_BYTES, StoreError } from '../../src/shared/types.js';

describe('Output-Type blueprints, design.md merge, & token importer (AC-1, AC-2)', () => {
  it('provides 4 palette-free Output-Type blueprints and rejects legacy aesthetic preset IDs', () => {
    expect(DESIGN_PRESETS).toHaveLength(7);
    const ids = new Set(DESIGN_PRESETS.map((p) => p.id));
    expect(ids).toEqual(
      new Set([
        'neutral',
        'apple-hig',
        'precision-saas',
        'editorial-swiss',
        'warm-craft',
        'bold-brutalist',
        'mobile-native',
      ]),
    );

    const legacyIds = [
      'editorial-print',
      'swiss-technical',
      'warm-studio-craft',
      'dense-data-terminal',
      'soft-consumer-mobile',
      'mono-brutalist',
    ];
    for (const legacyId of legacyIds) {
      expect(getDesignPreset(legacyId)).toBeNull();
    }

    for (const blueprint of DESIGN_PRESETS) {
      expect(blueprint.name.length).toBeGreaterThan(0);
      expect(blueprint.summary.length).toBeGreaterThan(0);
      expect(['desktop', 'mobile']).toContain(blueprint.defaultViewport);
      expect(blueprint.defaultHeight).toBeGreaterThan(0);
      if (blueprint.id === 'neutral') {
        expect(blueprint.tokensCss).toBe('');
        expect(blueprint.designMd).toBe('');
      } else {
        expect(blueprint.designMd.length).toBeGreaterThan(80);
        expect(blueprint.tokensCss).toContain(':root');
      }
      expect(getDesignPreset(blueprint.id)?.id).toBe(blueprint.id);
    }

    expect(getDesignPreset('unknown-preset')).toBeNull();
  });

  it('merges DESIGN.md sections idempotently and enforces MAX_BOARD_TEXT_BYTES', () => {
    const base = `# App Design System\n\n## Palette\n- Canvas #ffffff`;
    const incoming = `# Blueprint\n\n## Palette\n- Should not overwrite\n\n## Layout Rhythm\n- 12-col grid`;

    const mergedOnce = mergeDesignMd(base, incoming);
    expect(mergedOnce).toContain('## Palette\n- Canvas #ffffff');
    expect(mergedOnce).not.toContain('Should not overwrite');
    expect(mergedOnce).toContain('## Layout Rhythm\n- 12-col grid');

    // Idempotent on repeat
    expect(mergeDesignMd(mergedOnce, incoming)).toBe(mergedOnce);

    // Headless identical body skip
    expect(mergeDesignMd('Plain intro', 'Plain intro')).toBe('Plain intro');

    // Rejects > 256 KB merged output
    const huge = `## Extra\n${'x'.repeat(MAX_BOARD_TEXT_BYTES + 1)}`;
    expect(() => mergeDesignMd(base, huge)).toThrow(StoreError);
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
    expect(() => parseDesignTokens('module.exports = { theme: {} }', 'tailwind')).toThrow(
      TokenImportError,
    );

    const oversized = `:root {\n  --big: ${'a'.repeat(260 * 1024)};\n}`;
    expect(() => parseDesignTokens(oversized, 'css')).toThrow(TokenImportError);
  });

  it('keeps validated Google css2 @import above :root across upsertRootCssVariables', () => {
    const existing = `@import url("https://fonts.googleapis.com/css2?family=IBM+Plex+Mono");\n@import url("https://cdn.example/x.css");\n:root {\n  --ink: #111;\n}`;
    const next = upsertRootCssVariables(existing, { '--radius': '10px' });
    expect(
      next.startsWith('@import url("https://fonts.googleapis.com/css2?family=IBM+Plex+Mono");'),
    ).toBe(true);
    expect(next).toContain('--ink: #111;');
    expect(next).toContain('--radius: 10px;');
    expect(next).not.toContain('cdn.example');
  });
});
