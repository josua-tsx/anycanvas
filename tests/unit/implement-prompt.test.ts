import { describe, expect, it } from 'vitest';
import { buildImplementPrompt } from '../../src/client/lib/feedback-prompt.js';
import type { Artboard, Board, BoardSection } from '../../src/shared/types.js';

function makeBoard(overrides: Partial<Board> = {}): Board {
  return {
    id: 'board-1',
    name: 'Product Suite',
    designMd: '# Design',
    linkedDesignMdPath: null,
    tokensCss: ':root { --brand: #0284c7; }',
    designSkillId: 'neutral',
    decidedArtboardId: null,
    prototypeStartArtboardId: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...overrides,
  };
}

function makeArtboard(overrides: Partial<Artboard>): Artboard {
  return {
    id: 'art-1',
    boardId: 'board-1',
    idempotencyKey: null,
    title: 'Screen',
    x: 100,
    y: 100,
    width: 400,
    height: 700,
    viewportPreset: 'mobile',
    html: '<div class="secret-html">Hello</div>',
    tokensCss: ':root { --local: red; }',
    tweakControls: [],
    source: { agent: 'test' },
    currentVersionId: 'ver-1',
    status: 'draft',
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...overrides,
  };
}

function makeSection(overrides: Partial<BoardSection>): BoardSection {
  return {
    id: 'sec-1',
    boardId: 'board-1',
    title: 'Spec A',
    x: 0,
    y: 0,
    width: 1000,
    height: 900,
    color: '#0284c7',
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...overrides,
  };
}

describe('buildImplementPrompt precedence & formatting (AC-7)', () => {
  const board = makeBoard();
  const secA = makeSection({ id: 'sec-a', title: 'Spec A', x: 0, y: 0, width: 900, height: 900 });
  const secB = makeSection({
    id: 'sec-b',
    title: 'Spec B',
    x: 1200,
    y: 0,
    width: 1200,
    height: 900,
  });

  const a1 = makeArtboard({ id: 'a1', title: 'Login', x: 50, y: 50, status: 'decided' });
  const b1 = makeArtboard({ id: 'b1', title: 'Feed', x: 1250, y: 50, status: 'decided' });
  const b2 = makeArtboard({ id: 'b2', title: 'Settings', x: 1700, y: 50, status: 'decided' });
  const b3 = makeArtboard({ id: 'b3', title: 'Feed Alt', x: 2050, y: 50, status: 'draft' });
  const artboards = [a1, b1, b2, b3];

  it('prefers selected artboards over selected section and board decided screens', () => {
    const res = buildImplementPrompt({
      board,
      artboards,
      sections: [secA, secB],
      notesCount: 2,
      selectedArtboardIds: ['a1', 'b3'],
      selectedSectionId: 'sec-b',
    });

    expect(res.scopeKind).toBe('selection');
    expect(res.targetArtboards.map((a) => a.id)).toEqual(['a1', 'b3']);
    expect(res.toastText).toBe('Copied Implement Prompt · 2 selected screens');
    expect(res.prompt).toContain(
      'export_handoff({ boardId: "board-1", artboardIds: ["a1", "b3"], includePreviews: true })',
    );
    expect(res.prompt).toContain('Board notes: 2');
    expect(res.prompt).not.toContain('--brand: #0284c7');
    expect(res.prompt).not.toContain('secret-html');
  });

  it('scopes to selected section Decided screens when no artboards are selected', () => {
    const res = buildImplementPrompt({
      board,
      artboards,
      sections: [secA, secB],
      selectedSectionId: 'sec-b',
    });

    expect(res.scopeKind).toBe('section');
    expect(res.targetArtboards.map((a) => a.id)).toEqual(['b1', 'b2']);
    expect(res.toastText).toBe('Copied Implement Prompt · Spec B (2 Decided)');
    expect(res.prompt).toContain('Section: Spec B (sec-b)');
    expect(res.prompt).toContain(
      'export_handoff({ boardId: "board-1", artboardIds: ["b1", "b2"], includePreviews: true })',
    );
    expect(res.prompt).not.toContain('Feed Alt');
  });

  it('falls back to section drafts with notice when selected section has 0 Decided screens', () => {
    const res = buildImplementPrompt({
      board,
      artboards: [makeArtboard({ id: 'b3', title: 'Feed Alt', x: 1250, y: 50, status: 'draft' })],
      sections: [secB],
      selectedSectionId: 'sec-b',
    });

    expect(res.scopeKind).toBe('section');
    expect(res.targetArtboards.map((a) => a.id)).toEqual(['b3']);
    expect(res.toastText).toBe('Copied Implement Prompt · Spec B (1 draft · none Decided)');
    expect(res.prompt).toContain('none Decided');
    expect(res.prompt).toContain('falling back to all 1 draft in this section');
  });

  it('defaults to board Decided screens when nothing is selected', () => {
    const res = buildImplementPrompt({
      board,
      artboards,
      sections: [secA, secB],
    });

    expect(res.scopeKind).toBe('board-decided');
    expect(res.targetArtboards.map((a) => a.id)).toEqual(['a1', 'b1', 'b2']);
    expect(res.toastText).toBe('Copied Implement Prompt · Product Suite (3 Decided)');
    expect(res.prompt).toContain('export_handoff({ boardId: "board-1", includePreviews: true })');
  });

  it('falls back to all board drafts with explicit notice when 0 screens are Decided', () => {
    const drafts = artboards.map((a) => ({ ...a, status: 'draft' as const }));
    const res = buildImplementPrompt({
      board,
      artboards: drafts,
      sections: [secA, secB],
    });

    expect(res.scopeKind).toBe('board-drafts-fallback');
    expect(res.targetArtboards).toHaveLength(4);
    expect(res.toastText).toBe('Copied Implement Prompt · Product Suite (4 drafts · none Decided)');
    expect(res.prompt).toContain('No screens are marked Decided yet');
  });

  it('keeps board/section prompt length O(1), counts responsive references, and rejects empty scopes', () => {
    const twoScreens = [
      makeArtboard({ id: 's1', title: 'Screen 1', status: 'decided', x: 0, y: 0 }),
      makeArtboard({ id: 's2', title: 'Screen 2', status: 'decided', x: 500, y: 0 }),
    ];
    const twentyScreens = Array.from({ length: 20 }, (_, idx) =>
      makeArtboard({
        id: `screen-${idx + 1}`,
        title: `Screen ${idx + 1}`,
        status: 'decided',
        x: idx * 450,
        y: 0,
      }),
    );

    const prompt2 = buildImplementPrompt({ board, artboards: twoScreens });
    const prompt20 = buildImplementPrompt({ board, artboards: twentyScreens });
    expect(Math.abs(prompt20.prompt.length - prompt2.prompt.length)).toBeLessThan(20);
    expect(prompt20.prompt).not.toContain('Screen 20');

    // Exact-source draft at different viewport attaches as responsive reference
    const desktopTarget = makeArtboard({
      id: 'e01',
      title: 'Empty Board Desktop',
      status: 'decided',
      viewportPreset: 'desktop',
      width: 1280,
      height: 800,
      html: '<main>Empty</main>',
      x: 100,
      y: 100,
    });
    const tabletRef = makeArtboard({
      id: 't01',
      title: 'Empty Board Tablet',
      status: 'draft',
      viewportPreset: 'tablet',
      width: 768,
      height: 1024,
      html: '<main>Empty</main>',
      x: 1500,
      y: 100,
    });
    const nonMatchingDraft = makeArtboard({
      id: 'alt-1',
      title: 'Alt Desktop',
      status: 'draft',
      viewportPreset: 'tablet',
      width: 768,
      height: 1024,
      html: '<main>Different</main>',
      x: 2400,
      y: 100,
    });

    const withRef = buildImplementPrompt({
      board,
      artboards: [desktopTarget, tabletRef, nonMatchingDraft],
    });
    expect(withRef.targetArtboards.map((a) => a.id)).toEqual(['e01']);
    expect(withRef.responsiveReferences.map((a) => a.id)).toEqual(['t01']);
    expect(withRef.toastText).toBe(
      'Copied Implement Prompt · Product Suite (1 Decided) · 1 responsive ref',
    );

    // Empty board & empty section return isEmpty: true with empty prompt
    const emptyBoard = buildImplementPrompt({ board, artboards: [] });
    expect(emptyBoard.scopeKind).toBe('empty');
    expect(emptyBoard.isEmpty).toBe(true);
    expect(emptyBoard.prompt).toBe('');
    expect(emptyBoard.toastText).toContain('No screens to hand off');

    const emptySec = buildImplementPrompt({
      board,
      artboards: [desktopTarget],
      sections: [makeSection({ id: 'sec-empty', title: 'Empty Sec', x: 5000, y: 5000 })],
      selectedSectionId: 'sec-empty',
    });
    expect(emptySec.isEmpty).toBe(true);
    expect(emptySec.prompt).toBe('');
    expect(emptySec.toastText).toBe('No screens to hand off in "Empty Sec"');
  });

  it('orders targets with Prototype Start first, then canvas reading order', () => {
    const startBoard = makeBoard({ prototypeStartArtboardId: 'o02' });
    const c14 = makeArtboard({ id: 'c14', title: 'C14', status: 'decided', x: 0, y: 800 });
    const e01 = makeArtboard({ id: 'e01', title: 'E01', status: 'decided', x: 500, y: 100 });
    const o02 = makeArtboard({ id: 'o02', title: 'O02', status: 'decided', x: 100, y: 100 });

    const res = buildImplementPrompt({
      board: startBoard,
      artboards: [c14, e01, o02],
    });
    expect(res.targetArtboards.map((a) => a.id)).toEqual(['o02', 'e01', 'c14']);
  });
});
