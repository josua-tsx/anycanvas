import { describe, expect, it } from 'vitest';
import {
  extractPrimaryFontName,
  groupTokensByCategory,
  humanizeCssToken,
  isFontFamilyToken,
} from '../../src/client/lib/tweak-token-labels.js';
import type { CssTokenEntry } from '../../src/shared/types.js';

describe('tweak-token-labels', () => {
  it('extracts clean primary font names from quoted or unquoted font stacks', () => {
    expect(extractPrimaryFontName('"Plus Jakarta Sans", -apple-system, sans-serif')).toBe(
      'Plus Jakarta Sans',
    );
    expect(extractPrimaryFontName("'Instrument Serif', Georgia, serif")).toBe('Instrument Serif');
    expect(extractPrimaryFontName('system-ui, sans-serif')).toBe('system-ui');
  });

  it('detects font family tokens without mistaking font-scale or font-size', () => {
    expect(
      isFontFamilyToken({
        name: '--font-display',
        value: '"Instrument Serif", Georgia, serif',
        kind: 'string',
      }),
    ).toBe(true);
    expect(
      isFontFamilyToken({
        name: '--font-scale',
        value: '1.1',
        kind: 'number',
      }),
    ).toBe(false);
    expect(
      isFontFamilyToken({
        name: '--font-size-body',
        value: '16px',
        kind: 'length',
      }),
    ).toBe(false);
  });

  it('humanizes known and unknown tokens into plain-English labels and categories', () => {
    const brand: CssTokenEntry = {
      name: '--brand',
      value: '#0284c7',
      kind: 'color',
      source: 'board-tokens',
    };
    const radius: CssTokenEntry = {
      name: '--radius',
      value: '12px',
      kind: 'length',
      source: 'board-tokens',
    };
    const custom: CssTokenEntry = {
      name: '--unowned-gap',
      value: '20px',
      kind: 'length',
      source: 'board-tokens',
    };
    const headingFont: CssTokenEntry = {
      name: '--font-display',
      value: '"Newsreader", Georgia, serif',
      kind: 'string',
      source: 'board-tokens',
    };

    expect(humanizeCssToken(brand)).toMatchObject({
      title: 'Brand color',
      category: 'Colors',
      isFont: false,
    });
    expect(humanizeCssToken(radius)).toMatchObject({
      title: 'Corner radius',
      category: 'Spacing & Radius',
      isFont: false,
    });
    expect(humanizeCssToken(custom)).toMatchObject({
      title: 'Unowned Gap',
      category: 'Spacing & Radius',
      isFont: false,
    });
    expect(humanizeCssToken(headingFont)).toMatchObject({
      title: 'Heading font',
      category: 'Typography',
      isFont: true,
    });
  });

  it('groups tokens in canonical order and omits empty categories', () => {
    const tokens: CssTokenEntry[] = [
      { name: '--radius', value: '10px', kind: 'length', source: 'board-tokens' },
      { name: '--brand', value: '#0369a1', kind: 'color', source: 'board-tokens' },
      {
        name: '--font-body',
        value: '"Inter", sans-serif',
        kind: 'string',
        source: 'board-tokens',
      },
      { name: '--bg', value: '#ffffff', kind: 'color', source: 'board-tokens' },
    ];
    const groups = groupTokensByCategory(tokens);
    expect(groups.map((g) => g.category)).toEqual(['Typography', 'Colors', 'Spacing & Radius']);
    expect(groups[1]!.items.map((i) => i.token.name)).toEqual(['--brand', '--bg']);
  });
});
