import { describe, expect, it } from 'vitest';
import {
  analyzeTokenContrast,
  computeCompliantHexColor,
  WCAG_AA_NORMAL_TEXT_RATIO,
} from '../../src/client/lib/contrast-fix.js';
import { contrastRatioHex } from '../../src/shared/artboard-audit.js';
import type { CssTokenEntry } from '../../src/shared/types.js';

function tok(name: string, value: string): CssTokenEntry {
  return {
    name,
    value,
    kind: 'color',
    source: 'board-tokens',
  };
}

describe('contrast-fix (AC-6)', () => {
  it('passes when foreground/background hex pair meets WCAG 4.5:1', () => {
    const res = analyzeTokenContrast([tok('--bg', '#ffffff'), tok('--text', '#111827')]);
    expect(res.detected).toBe(true);
    if (!res.detected) throw new Error('expected detected');
    expect(res.foreground).toEqual({ name: '--text', hex: '#111827' });
    expect(res.background).toEqual({ name: '--bg', hex: '#ffffff' });
    expect(res.ratio).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT_RATIO);
    expect(res.passes).toBe(true);
    expect(res.suggestedFix).toBeNull();
  });

  it('expands 3-digit hex tokens and merges live draftOverrides', () => {
    const tokens = [tok('--surface', '#fff'), tok('--ink', '#111')];
    const res = analyzeTokenContrast(tokens, { '--ink': '#999' });
    expect(res.detected).toBe(true);
    if (!res.detected) throw new Error('expected detected');
    expect(res.background).toEqual({ name: '--surface', hex: '#ffffff' });
    expect(res.foreground).toEqual({ name: '--ink', hex: '#999999' });
    expect(res.passes).toBe(false);
    expect(res.suggestedFix).not.toBeNull();
    expect(contrastRatioHex(res.suggestedFix!.fixedHex, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('computes deterministic >= 4.5:1 compliant colors across light, dark, and mid-gray backgrounds', () => {
    const cases: Array<[string, string]> = [
      ['#777777', '#ffffff'],
      ['#444444', '#111111'],
      ['#888888', '#999999'],
      ['#666666', '#777777'],
      ['#5588aa', '#447799'],
    ];

    for (const [fg, bg] of cases) {
      const fixed = computeCompliantHexColor(fg, bg);
      expect(fixed).not.toBeNull();
      expect(fixed).toMatch(/^#[0-9a-f]{6}$/);
      const ratio = contrastRatioHex(fixed!, bg);
      expect(ratio).not.toBeNull();
      expect(ratio!).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('returns calm non-detected notice when no valid hex foreground/background pair exists', () => {
    expect(analyzeTokenContrast([])).toEqual({
      detected: false,
      reason: 'No hex color token pair detected',
    });

    expect(
      analyzeTokenContrast([tok('--bg', 'oklch(0.98 0 0)'), tok('--text', 'rgb(17, 24, 39)')]),
    ).toEqual({
      detected: false,
      reason: 'No hex color token pair detected',
    });

    expect(analyzeTokenContrast([tok('--bg', '#ffffff')])).toEqual({
      detected: false,
      reason: 'No hex color token pair detected',
    });
  });
});
