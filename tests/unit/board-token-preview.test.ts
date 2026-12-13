import { describe, expect, it } from 'vitest';
import { extractBoardPreviewPalette } from '../../src/client/lib/board-token-preview.js';

describe('extractBoardPreviewPalette', () => {
  it('falls back to studio semantic tokens when tokensCss is empty', () => {
    expect(extractBoardPreviewPalette('')).toEqual({
      bg: 'var(--oc-surface-2)',
      surface: 'var(--oc-surface)',
      accent: 'var(--oc-brand)',
      text: 'var(--oc-text-muted)',
      border: 'var(--oc-border)',
    });
  });

  it('extracts custom :root palette colors when defined', () => {
    const palette = extractBoardPreviewPalette(
      ':root { --bg: #0f172a; --surface: #1e293b; --accent: #38bdf8; --text: #f8fafc; }',
    );
    expect(palette).toEqual({
      bg: '#0f172a',
      surface: '#1e293b',
      accent: '#38bdf8',
      text: '#f8fafc',
      border: 'var(--oc-border)',
    });
  });
});
