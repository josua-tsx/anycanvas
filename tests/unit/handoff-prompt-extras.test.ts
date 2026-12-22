import { describe, expect, it } from 'vitest';
import {
  buildScopedHandoffPrompt,
  DEFAULT_HANDOFF_PROMPT_EXTRAS,
  resolveInitialHandoffScope,
} from '../../src/client/lib/handoff-prompt-extras.js';
import type { Artboard, Board, BoardSection, Flow } from '../../src/shared/types.js';

function makeBoard(overrides: Partial<Board> = {}): Board {
  return {
    id: 'board-1',
    name: 'Checkout Suite',
    designMd: '# Design',
    linkedDesignMdPath: null,
    tokensCss: ':root { --brand: #0284c7; }',
    designSkillId: 'neutral',
    decidedArtboardId: null,
    prototypeStartArtboardId: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

function makeArtboard(overrides: Partial<Artboard>): Artboard {
  return {
    id: 'art-1',
    boardId: 'board-1',
    idempotencyKey: null,
    title: 'Screen',
    x: 0,
    y: 0,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
    html: '<div>Screen</div>',
    tokensCss: null,
    tweakControls: [],
    source: { agent: 'test' },
    currentVersionId: 'ver-1',
    status: 'decided',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

function makeSection(overrides: Partial<BoardSection>): BoardSection {
  return {
    id: 'sec-1',
    boardId: 'board-1',
    title: 'Checkout',
    x: 0,
    y: 0,
    width: 900,
    height: 900,
    color: '#0284c7',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  };
}

function makeFlow(id: string, fromArtboardId: string, toArtboardId: string): Flow {
  return {
    id,
    boardId: 'board-1',
    fromArtboardId,
    toArtboardId,
    triggerSelector: '#next',
    triggerSnippet: 'Next',
    label: 'Next',
    transition: 'instant',
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
}

describe('handoff-prompt-extras (AC-11)', () => {
  const board = makeBoard();
  const secA = makeSection({ id: 'sec-a', title: 'Auth', x: 0, y: 0, width: 900, height: 900 });
  const secB = makeSection({
    id: 'sec-b',
    title: 'Billing',
    x: 1200,
    y: 0,
    width: 900,
    height: 900,
  });
  const a1 = makeArtboard({ id: 'a1', title: 'Login', x: 50, y: 50 });
  const b1 = makeArtboard({ id: 'b1', title: 'Cart', x: 1250, y: 50 });
  const artboards = [a1, b1];
  const sections = [secA, secB];
  const flows = [makeFlow('f1', 'a1', 'b1')];

  it('resolves initial handoff scope from canvas context precedence', () => {
    expect(
      resolveInitialHandoffScope({
        selectedArtboardIds: ['a1'],
        selectedSectionId: 'sec-b',
        sections,
      }),
    ).toBe('selection');

    expect(
      resolveInitialHandoffScope({
        selectedArtboardIds: [],
        selectedSectionId: 'sec-b',
        sections,
      }),
    ).toBe('section');

    expect(
      resolveInitialHandoffScope({
        selectedArtboardIds: [],
        selectedSectionId: 'missing',
        sections,
      }),
    ).toBe('board');
  });

  it('respects explicit scope switching without leaking selection/section args', () => {
    const boardScoped = buildScopedHandoffPrompt({
      board,
      artboards,
      sections,
      flows,
      scope: 'board',
      selectedArtboardIds: ['a1'],
      selectedSectionId: 'sec-b',
    });
    expect(boardScoped.scopeMode).toBe('board');
    expect(boardScoped.scopedArtboardIds).toEqual(['a1', 'b1']);
    expect(boardScoped.zipQueryParams).toBe('');

    const sectionScoped = buildScopedHandoffPrompt({
      board,
      artboards,
      sections,
      flows,
      scope: 'section',
      selectedArtboardIds: ['a1'],
      selectedSectionId: 'sec-b',
    });
    expect(sectionScoped.scopeMode).toBe('section');
    expect(sectionScoped.scopedArtboardIds).toEqual(['b1']);
    expect(sectionScoped.zipQueryParams).toBe('sectionId=sec-b');

    const selectionScoped = buildScopedHandoffPrompt({
      board,
      artboards,
      sections,
      flows,
      scope: 'selection',
      selectedArtboardIds: ['a1'],
      selectedSectionId: 'sec-b',
    });
    expect(selectionScoped.scopeMode).toBe('selection');
    expect(selectionScoped.scopedArtboardIds).toEqual(['a1']);
    expect(selectionScoped.zipQueryParams).toBe('artboardIds=a1');
  });

  it('returns empty result when requested scope has 0 screens without falling back to board', () => {
    const emptySelection = buildScopedHandoffPrompt({
      board,
      artboards,
      sections,
      scope: 'selection',
      selectedArtboardIds: [],
    });
    expect(emptySelection.isEmpty).toBe(true);
    expect(emptySelection.prompt).toBe('');
    expect(emptySelection.scopedArtboardIds).toEqual([]);
    expect(emptySelection.zipQueryParams).toBeNull();

    const emptySection = buildScopedHandoffPrompt({
      board,
      artboards,
      sections: [makeSection({ id: 'sec-empty', title: 'Empty', x: 5000, y: 0 })],
      scope: 'section',
      selectedSectionId: 'sec-empty',
    });
    expect(emptySection.isEmpty).toBe(true);
    expect(emptySection.zipQueryParams).toBeNull();
  });

  it('applies extras toggles to generated Implement prompt', () => {
    const allOn = buildScopedHandoffPrompt({
      board,
      artboards,
      sections,
      flows,
      scope: 'board',
      extras: DEFAULT_HANDOFF_PROMPT_EXTRAS,
    });
    expect(allOn.prompt).toContain('Shared styles: include');
    expect(allOn.prompt).toContain('Assets: include');
    expect(allOn.prompt).toContain('Prototype links: include screen flow transitions (1 flow)');

    const custom = buildScopedHandoffPrompt({
      board,
      artboards,
      sections,
      flows,
      scope: 'board',
      extras: {
        includeSharedStyles: false,
        includeAssets: true,
        includePrototypeLinks: false,
      },
    });
    expect(custom.prompt).toContain('Shared styles: exclude');
    expect(custom.prompt).toContain('Assets: include');
    expect(custom.prompt).toContain('Prototype links: exclude');
  });

  it('scopes prompt and zipQueryParams strictly to activePageId when scope is page', () => {
    const p1Art = makeArtboard({ id: 'p1', pageId: 'page-1', title: 'Home' });
    const p2Art = makeArtboard({ id: 'p2', pageId: 'page-2', title: 'Billing' });
    const p1Sec = makeSection({ id: 'sec-p1', pageId: 'page-1', x: 0, y: 0 });
    const p2Sec = makeSection({ id: 'sec-p2', pageId: 'page-2', x: 0, y: 0 });

    const pageScoped = buildScopedHandoffPrompt({
      board,
      artboards: [p1Art, p2Art],
      sections: [p1Sec, p2Sec],
      flows,
      scope: 'page',
      activePageId: 'page-1',
      activePageName: 'Page 1',
    });
    expect(pageScoped.scopeMode).toBe('page');
    expect(pageScoped.scopedArtboardIds).toEqual(['p1']);
    expect(pageScoped.zipQueryParams).toBe('pageId=page-1');
    expect(pageScoped.prompt).toContain('Scope: Page "Page 1"');
    expect(pageScoped.prompt).toContain('pageId: "page-1"');
    expect(pageScoped.prompt).not.toContain('Billing');

    const emptyPage = buildScopedHandoffPrompt({
      board,
      artboards: [p1Art, p2Art],
      sections: [p1Sec, p2Sec],
      scope: 'page',
      activePageId: 'page-empty',
      activePageName: 'Empty',
    });
    expect(emptyPage.isEmpty).toBe(true);
    expect(emptyPage.zipQueryParams).toBeNull();
  });
});
