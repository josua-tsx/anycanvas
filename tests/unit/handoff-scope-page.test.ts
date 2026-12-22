import { describe, expect, it } from 'vitest';
import { resolveHandoffScope } from '../../src/shared/handoff-scope.js';
import type { Artboard, Board, BoardSection } from '../../src/shared/types.js';

function makeBoard(overrides: Partial<Board> = {}): Board {
  return {
    id: 'board-1',
    name: 'Multi-Page Board',
    designMd: '# System',
    linkedDesignMdPath: null,
    tokensCss: '',
    designSkillId: 'neutral',
    decidedArtboardId: null,
    prototypeStartArtboardId: null,
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
    ...overrides,
  };
}

function makeArtboard(overrides: Partial<Artboard>): Artboard {
  return {
    id: 'art-1',
    boardId: 'board-1',
    pageId: 'page-1',
    idempotencyKey: null,
    title: 'Screen',
    x: 48,
    y: 64,
    width: 390,
    height: 844,
    viewportPreset: 'mobile',
    html: '<main>Shared</main>',
    tokensCss: '',
    tweakControls: [],
    source: { agent: 'test' },
    currentVersionId: 'ver-1',
    status: 'decided',
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
    ...overrides,
  };
}

function makeSection(overrides: Partial<BoardSection>): BoardSection {
  return {
    id: 'sec-1',
    boardId: 'board-1',
    pageId: 'page-1',
    title: 'Section 1',
    x: 0,
    y: 0,
    width: 800,
    height: 1000,
    color: 'sky',
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
    ...overrides,
  };
}

describe('resolveHandoffScope page mode & section pageId guard (AC-9)', () => {
  it('scopes targets and responsive-reference drafts strictly to targetPage.id', () => {
    const board = makeBoard();
    const p1Screen = makeArtboard({
      id: 'p1-screen',
      pageId: 'page-1',
      title: 'P1 Desktop',
      viewportPreset: 'desktop',
      width: 1440,
      status: 'decided',
    });
    const p1DraftRef = makeArtboard({
      id: 'p1-draft-ref',
      pageId: 'page-1',
      title: 'P1 Mobile Ref',
      viewportPreset: 'mobile',
      width: 390,
      status: 'draft',
    });
    const p2Screen = makeArtboard({
      id: 'p2-screen',
      pageId: 'page-2',
      title: 'P2 Desktop',
      viewportPreset: 'desktop',
      width: 1440,
      status: 'decided',
    });
    const p2DraftRef = makeArtboard({
      id: 'p2-draft-ref',
      pageId: 'page-2',
      title: 'P2 Tablet Ref',
      viewportPreset: 'tablet',
      width: 768,
      status: 'draft',
    });

    const result = resolveHandoffScope({
      board,
      artboards: [p1Screen, p1DraftRef, p2Screen, p2DraftRef],
      sections: [],
      mode: 'page',
      targetPage: { id: 'page-1', name: 'Page 1' },
      statusFilter: 'decided',
    });

    expect(result.scope).toEqual({
      mode: 'page',
      pageId: 'page-1',
      pageName: 'Page 1',
      status: 'decided',
      fallbackToDrafts: false,
    });
    expect(result.targets.map((a) => a.id)).toEqual(['p1-screen']);
    expect(result.responsiveReferences.map((a) => a.id)).toEqual(['p1-draft-ref']);
  });

  it('falls back to drafts only on the target page and warns on empty pages', () => {
    const board = makeBoard();
    const p1Decided = makeArtboard({ id: 'p1-decided', pageId: 'page-1', status: 'decided' });
    const p2Draft = makeArtboard({ id: 'p2-draft', pageId: 'page-2', status: 'draft' });

    const p2Result = resolveHandoffScope({
      board,
      artboards: [p1Decided, p2Draft],
      sections: [],
      mode: 'page',
      targetPage: { id: 'page-2', name: 'Settings' },
      statusFilter: 'decided',
    });
    expect(p2Result.scope.fallbackToDrafts).toBe(true);
    expect(p2Result.targets.map((a) => a.id)).toEqual(['p2-draft']);
    expect(p2Result.warnings.some((w) => w.includes('Settings'))).toBe(true);

    const emptyResult = resolveHandoffScope({
      board,
      artboards: [p1Decided, p2Draft],
      sections: [],
      mode: 'page',
      targetPage: { id: 'page-3', name: 'Empty' },
      statusFilter: 'all',
    });
    expect(emptyResult.targets).toEqual([]);
    expect(emptyResult.warnings.some((w) => w.includes('0 artboards'))).toBe(true);
  });

  it('excludes overlapping artboards on other pages when resolving section scope', () => {
    const board = makeBoard();
    const secP1 = makeSection({
      id: 'sec-p1',
      pageId: 'page-1',
      x: 0,
      y: 0,
      width: 600,
      height: 900,
    });
    const onP1 = makeArtboard({ id: 'on-p1', pageId: 'page-1', x: 48, y: 64, status: 'decided' });
    const onP2SameCoords = makeArtboard({
      id: 'on-p2',
      pageId: 'page-2',
      x: 48,
      y: 64,
      status: 'decided',
    });

    const result = resolveHandoffScope({
      board,
      artboards: [onP1, onP2SameCoords],
      sections: [secP1],
      mode: 'section',
      targetSection: secP1,
      statusFilter: 'all',
    });

    expect(result.targets.map((a) => a.id)).toEqual(['on-p1']);
  });
});
