import { describe, expect, it } from 'vitest';
import { deriveBoardStage } from '../../src/client/hooks/useBoardStage.js';

describe('deriveBoardStage (AC-1)', () => {
  it('returns loading until boardsLoaded and activeBoardId match loadedBoardId', () => {
    expect(
      deriveBoardStage({
        boardsLoaded: false,
        boardLoadError: null,
        activeBoardId: null,
        loadedBoardId: null,
        artboardCount: 0,
      }),
    ).toBe('loading');

    expect(
      deriveBoardStage({
        boardsLoaded: true,
        boardLoadError: null,
        activeBoardId: 'b1',
        loadedBoardId: 'b0',
        artboardCount: 2,
      }),
    ).toBe('loading');

    expect(
      deriveBoardStage({
        boardsLoaded: true,
        boardLoadError: null,
        activeBoardId: null,
        loadedBoardId: null,
        artboardCount: 0,
        boardCount: 3,
      }),
    ).toBe('loading');
  });

  it('returns load-error when boardLoadError is present and board is unloaded', () => {
    expect(
      deriveBoardStage({
        boardsLoaded: true,
        boardLoadError: 'Network error',
        activeBoardId: 'b1',
        loadedBoardId: null,
        artboardCount: 0,
      }),
    ).toBe('load-error');
  });

  it('returns empty for 0-board workspaces or 0-artboard boards (no first-visit tour)', () => {
    expect(
      deriveBoardStage({
        boardsLoaded: true,
        boardLoadError: null,
        activeBoardId: null,
        loadedBoardId: null,
        artboardCount: 0,
      }),
    ).toBe('empty');

    expect(
      deriveBoardStage({
        boardsLoaded: true,
        boardLoadError: null,
        activeBoardId: 'b1',
        loadedBoardId: 'b1',
        artboardCount: 0,
      }),
    ).toBe('empty');
  });

  it('returns canvas when board is loaded with at least 1 artboard', () => {
    expect(
      deriveBoardStage({
        boardsLoaded: true,
        boardLoadError: null,
        activeBoardId: 'b1',
        loadedBoardId: 'b1',
        artboardCount: 1,
      }),
    ).toBe('canvas');
  });
});
