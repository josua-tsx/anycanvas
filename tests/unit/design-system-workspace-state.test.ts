import { describe, expect, it } from 'vitest';
import {
  computePendingReviewSummary,
  resolveInitialDraftTokensCss,
} from '../../src/client/hooks/useDesignSystemWorkspace.js';
import type { Artboard } from '../../src/shared/types.js';

function makeArtboard(
  id: string,
  title: string,
  html: string,
  tokensCss: string | null = null,
): Artboard {
  return {
    id,
    boardId: 'b1',
    idempotencyKey: null,
    title,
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
    currentVersionId: 'v1',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

describe('design-system-workspace-state', () => {
  it('falls back to artboard :root tokens when board.tokensCss is empty', () => {
    const artboards = [
      makeArtboard('a1', 'Home', '<style>:root { --bg: #ffffff; --ink: #142033; }</style>'),
    ];
    expect(resolveInitialDraftTokensCss('', artboards)).toContain('--bg: #ffffff;');
    expect(resolveInitialDraftTokensCss(':root { --brand: #0369a1; }', artboards)).toBe(
      ':root { --brand: #0369a1; }',
    );
  });

  it('computes changed token diffs and affected artboard titles for Review', () => {
    const artboards = [
      makeArtboard('a1', 'Home', '<div style="color: var(--ink)">Home</div>'),
      makeArtboard('a2', 'About', '<div>No token</div>'),
      makeArtboard('a3', 'Pricing', '<div style="border-color: var(--accent)">Price</div>'),
    ];
    const summary = computePendingReviewSummary(
      ':root { --ink: #111111; --accent: #0369a1; }',
      ':root { --ink: #222222; --accent: #0369a1; }',
      artboards,
    );

    expect(summary.diffs).toEqual([{ name: '--ink', before: '#111111', after: '#222222' }]);
    expect(summary.affectedArtboards.map((a) => a.title)).toEqual(['Home']);
  });
});
