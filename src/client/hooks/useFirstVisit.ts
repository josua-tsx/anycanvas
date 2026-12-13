import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useMemo,
  useState,
} from 'react';
import type { Board, BoardBrief, ViewportPreset } from '../../shared/types.js';
import * as api from '../lib/api.js';
import { loadUiPrefs, saveUiPrefs } from '../lib/ui-prefs.js';

export type WorkspaceStage = 'loading' | 'load-error' | 'first-visit' | 'empty-prompt' | 'canvas';

export interface UseFirstVisitOptions {
  boardsLoaded: boolean;
  boardLoadError?: string | null;
  boardCount: number;
  activeBoardId: string | null;
  loadedBoardId: string | null;
  artboardCount: number;
  activeBoardIdRef: MutableRefObject<string | null>;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setActiveBoardId: Dispatch<SetStateAction<string | null>>;
  setLoadedBoardId: Dispatch<SetStateAction<string | null>>;
  setBriefs: Dispatch<SetStateAction<BoardBrief[]>>;
  createPresetArtboard: (preset: ViewportPreset) => Promise<void>;
}

export function useFirstVisit({
  boardsLoaded,
  boardLoadError = null,
  boardCount,
  activeBoardId,
  loadedBoardId,
  artboardCount,
  activeBoardIdRef,
  setBoards,
  setActiveBoardId,
  setLoadedBoardId,
  setBriefs,
  createPresetArtboard,
}: UseFirstVisitOptions) {
  const [hasCompletedFirstVisit, setHasCompletedFirstVisit] = useState(
    () => loadUiPrefs().hasCompletedFirstVisit,
  );
  const [manualOnboardingOpen, setManualOnboardingOpen] = useState(false);

  const completeFirstVisit = useCallback(() => {
    setHasCompletedFirstVisit(true);
    setManualOnboardingOpen(false);
    saveUiPrefs({ ...loadUiPrefs(), hasCompletedFirstVisit: true, hasSeenQuickTour: true });
  }, []);

  const openOnboardingTour = useCallback(() => {
    setManualOnboardingOpen(true);
  }, []);

  const closeOnboardingTour = useCallback(() => {
    if (manualOnboardingOpen) {
      setManualOnboardingOpen(false);
      return;
    }
    if (!hasCompletedFirstVisit) {
      setHasCompletedFirstVisit(true);
      saveUiPrefs({ ...loadUiPrefs(), hasCompletedFirstVisit: true, hasSeenQuickTour: true });
    }
  }, [hasCompletedFirstVisit, manualOnboardingOpen]);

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

  const saveNewPrompt = useCallback(
    async (prompt: string) => {
      const boardId = await ensureActiveBoardId();
      const created = await api.createBoardBrief(boardId, {
        intent: 'explore',
        fidelity: 'high-fi',
        prompt,
        targetArtboardIds: [],
      });
      setBriefs((prev) => [created, ...prev]);
    },
    [ensureActiveBoardId, setBriefs],
  );

  const updatePrompt = useCallback(
    async (briefId: string, prompt: string) => {
      const updated = await api.updateBoardBrief(briefId, { prompt });
      setBriefs((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    },
    [setBriefs],
  );

  const addScreenManually = useCallback(async () => {
    await ensureActiveBoardId();
    await createPresetArtboard('desktop');
  }, [ensureActiveBoardId, createPresetArtboard]);

  const stage: WorkspaceStage = useMemo(() => {
    if (manualOnboardingOpen) {
      return 'first-visit';
    }
    const boardUnloaded =
      !boardsLoaded || activeBoardId === null || loadedBoardId !== activeBoardId;
    if (boardLoadError !== null && boardUnloaded) {
      return 'load-error';
    }
    if (!boardsLoaded || (activeBoardId !== null && loadedBoardId !== activeBoardId)) {
      return 'loading';
    }
    if (boardCount === 0 && !hasCompletedFirstVisit) {
      return 'first-visit';
    }
    if (activeBoardId === null || (loadedBoardId === activeBoardId && artboardCount === 0)) {
      return 'empty-prompt';
    }
    return 'canvas';
  }, [
    manualOnboardingOpen,
    boardsLoaded,
    boardLoadError,
    activeBoardId,
    loadedBoardId,
    boardCount,
    hasCompletedFirstVisit,
    artboardCount,
  ]);

  return {
    stage,
    hasCompletedFirstVisit,
    manualOnboardingOpen,
    completeFirstVisit,
    openOnboardingTour,
    closeOnboardingTour,
    saveNewPrompt,
    updatePrompt,
    addScreenManually,
  };
}
