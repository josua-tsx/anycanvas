import { describe, expect, it } from 'vitest';
import {
  checkDesignSystemContrast,
  diffTokensCss,
  findTokenUsageArtboardIds,
  groupDesignTokens,
} from '../../src/client/lib/design-system-tokens.js';
import type { Artboard } from '../../src/shared/types.js';

function makeArtboard(id: string, html: string, tokensCss: string | null = null): Artboard {
  return {
    id,
    boardId: 'board-1',
    idempotencyKey: null,
    title: `Screen ${id}`,
    html,
    tokensCss,
    tweakControls: [],
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
    viewportPreset: 'desktop',
    status: 'draft',
    source: { agent: 'user' },
    currentVersionId: 'ver-1',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

describe('design-system-tokens', () => {
  it('groups extracted :root variables into colors, sizes, and other', () => {
    const css = `:root {
      --bg: #f9f7ef;
      --text: #183a30;
      --radius-md: 12px;
      --scale-ratio: 1.5;
      --font-display: Georgia, serif;
    }`;
    const grouped = groupDesignTokens(css);
    expect(grouped.colors.map((t) => t.name)).toEqual(['--bg', '--text']);
    expect(grouped.sizes.map((t) => t.name)).toEqual(['--radius-md', '--scale-ratio']);
    expect(grouped.other.map((t) => t.name)).toEqual(['--font-display']);
  });

  it('finds artboard IDs referencing var(--name) without prefix false positives', () => {
    const artboards = [
      makeArtboard('a1', '<div style="background: var(--bg); color: var(--text)">Hi</div>'),
      makeArtboard('a2', '<div style="background: var(--bg-muted)">Muted</div>'),
      makeArtboard('a3', '<div>Plain</div>', ':root { --accent: var(--bg); }'),
    ];
    expect(findTokenUsageArtboardIds('--bg', artboards)).toEqual(['a1', 'a3']);
    expect(findTokenUsageArtboardIds('--bg-muted', artboards)).toEqual(['a2']);
  });

  it('diffs added, changed, and removed :root tokens', () => {
    const before = ':root { --bg: #ffffff; --ink: #111111; --old: 4px; }';
    const after = ':root { --bg: #f8f9fb; --ink: #111111; --accent: #0369a1; }';
    expect(diffTokensCss(before, after)).toEqual([
      { name: '--bg', before: '#ffffff', after: '#f8f9fb' },
      { name: '--old', before: '4px', after: null },
      { name: '--accent', before: null, after: '#0369a1' },
    ]);
  });

  it('checks WCAG 4.5:1 contrast using analyzeTokenContrast', () => {
    const passing = checkDesignSystemContrast(':root { --bg: #ffffff; --text: #142033; }');
    expect(passing.detected).toBe(true);
    if (passing.detected) {
      expect(passing.passes).toBe(true);
    }

    const failing = checkDesignSystemContrast(':root { --bg: #ffffff; --text: #cccccc; }');
    expect(failing.detected).toBe(true);
    if (failing.detected) {
      expect(failing.passes).toBe(false);
    }
  });
});
