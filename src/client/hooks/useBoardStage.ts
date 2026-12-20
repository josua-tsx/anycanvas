import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useMemo,
} from 'react';
import type { Board, ViewportPreset } from '../../shared/types.js';
import * as api from '../lib/api.js';

export type BoardStage = 'loading' | 'load-error' | 'empty' | 'canvas';

export interface DeriveBoardStageInput {
  boardsLoaded: boolean;
  boardLoadError: string | null;
  activeBoardId: string | null;
  loadedBoardId: string | null;
  artboardCount: number;
  boardCount?: number;
}

/**
 * Derives the primary board stage without any onboarding tour, first-visit tip, or brief queue.
 */
export function deriveBoardStage(input: DeriveBoardStageInput): BoardStage {
  const {
    boardsLoaded,
    boardLoadError,
    activeBoardId,
    loadedBoardId,
    artboardCount,
    boardCount = 0,
  } = input;
  const boardUnloaded = !boardsLoaded || activeBoardId === null || loadedBoardId !== activeBoardId;
  if (boardLoadError !== null && boardUnloaded) {
    return 'load-error';
  }
  if (
    !boardsLoaded ||
    (activeBoardId !== null && loadedBoardId !== activeBoardId) ||
    (activeBoardId === null && boardCount > 0)
  ) {
    return 'loading';
  }
  if (activeBoardId === null || (loadedBoardId === activeBoardId && artboardCount === 0)) {
    return 'empty';
  }
  return 'canvas';
}

export interface UseBoardStageOptions {
  boardsLoaded: boolean;
  boardLoadError?: string | null;
  activeBoardId: string | null;
  loadedBoardId: string | null;
  artboardCount: number;
  boardCount?: number;
  activeBoardIdRef: MutableRefObject<string | null>;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setActiveBoardId: Dispatch<SetStateAction<string | null>>;
  setLoadedBoardId: Dispatch<SetStateAction<string | null>>;
  createPresetArtboard: (preset: ViewportPreset) => Promise<void>;
}

export function useBoardStage({
  boardsLoaded,
  boardLoadError = null,
  activeBoardId,
  loadedBoardId,
  artboardCount,
  boardCount = 0,
  activeBoardIdRef,
  setBoards,
  setActiveBoardId,
  setLoadedBoardId,
  createPresetArtboard,
}: UseBoardStageOptions) {
  const ensureActiveBoardId = useCallback(async (): Promise<string> => {
    const existing = activeBoardIdRef.current;
    if (existing) {
      return existing;
    }
    const created = await api.createBoard({ name: 'Untitled board' });
    activeBoardIdRef.current = created.id;
    setBoards((prev) => (prev.some((b) => b.id === created.id) ? prev : [...prev, created]));
    setActiveBoardId(created.id);
    setLoadedBoardId(created.id);
    return created.id;
  }, [activeBoardIdRef, setActiveBoardId, setBoards, setLoadedBoardId]);

  const addScreenManually = useCallback(async () => {
    await ensureActiveBoardId();
    await createPresetArtboard('desktop');
  }, [ensureActiveBoardId, createPresetArtboard]);

  const stage = useMemo(
    () =>
      deriveBoardStage({
        boardsLoaded,
        boardLoadError,
        activeBoardId,
        loadedBoardId,
        artboardCount,
        boardCount,
      }),
    [boardsLoaded, boardLoadError, activeBoardId, loadedBoardId, artboardCount, boardCount],
  );

  return {
    stage,
    ensureActiveBoardId,
    addScreenManually,
  };
}
