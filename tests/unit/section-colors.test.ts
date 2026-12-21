import { describe, expect, it } from 'vitest';
import { contrastRatioHex } from '../../src/shared/artboard-audit.js';
import {
  DEFAULT_SECTION_COLOR,
  getSectionColorDefinition,
  getSectionColorTokens,
  normalizeSectionColor,
  SECTION_COLOR_IDS,
  SECTION_COLOR_PALETTE,
} from '../../src/shared/section-colors.js';

describe('section-colors', () => {
  it('defines the 6-swatch calm palette in canonical order', () => {
    expect(SECTION_COLOR_IDS).toEqual(['sky', 'slate', 'mint', 'amber', 'rose', 'violet']);
    expect(SECTION_COLOR_PALETTE.map((p) => p.id)).toEqual(SECTION_COLOR_IDS);
    expect(DEFAULT_SECTION_COLOR).toBe('sky');
  });

  it('normalizes valid IDs case-insensitively and trims whitespace', () => {
    for (const id of SECTION_COLOR_IDS) {
      expect(normalizeSectionColor(id)).toBe(id);
      expect(normalizeSectionColor(`  ${id.toUpperCase()}  `)).toBe(id);
    }
  });

  it('falls back unrecognized, empty, or legacy hex strings to sky', () => {
    expect(normalizeSectionColor(undefined)).toBe('sky');
    expect(normalizeSectionColor(null)).toBe('sky');
    expect(normalizeSectionColor('')).toBe('sky');
    expect(normalizeSectionColor('   ')).toBe('sky');
    expect(normalizeSectionColor('#0ea5e9')).toBe('sky');
    expect(normalizeSectionColor('#10b981')).toBe('sky');
    expect(normalizeSectionColor('magenta')).toBe('sky');
    expect(normalizeSectionColor('rgb(1, 2, 3)')).toBe('sky');
  });

  it('returns distinct Light and Dark theme tokens with WCAG AA accent contrast (>= 4.5:1)', () => {
    const lightSurfaces = ['#ffffff', '#f7f8fa'];
    const darkSurfaces = ['#16171d', '#0f1014'];

    for (const entry of SECTION_COLOR_PALETTE) {
      const def = getSectionColorDefinition(entry.id);
      expect(def.id).toBe(entry.id);

      const light = getSectionColorTokens(entry.id, 'light');
      const dark = getSectionColorTokens(entry.id, 'dark');

      expect(light.tint).not.toBe(dark.tint);
      expect(light.accent).not.toBe(dark.accent);

      for (const surface of lightSurfaces) {
        expect(
          contrastRatioHex(light.accent, surface),
          `Light accent ${entry.id} (${light.accent}) on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const surface of darkSurfaces) {
        expect(
          contrastRatioHex(dark.accent, surface),
          `Dark accent ${entry.id} (${dark.accent}) on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
