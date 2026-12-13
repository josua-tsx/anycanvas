import { useCallback, useEffect, useRef, useState } from 'react';
import type { Artboard, ArtboardVersion, BoardVersionEntry } from '../../shared/types.js';
import * as api from '../lib/api.js';

export interface UseVisualHistoryOptions {
  activeBoardId: string | null;
  artboards: readonly Artboard[];
  selectedArtboardIds: readonly string[];
  onRevertVersion: (artboardId: string, versionId: string) => Promise<void>;
}

export function useVisualHistory({
  activeBoardId,
  artboards,
  selectedArtboardIds,
  onRevertVersion,
}: UseVisualHistoryOptions) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activeArtboardId, setActiveArtboardId] = useState<string | null>(null);
  const [boardVersionEntries, setBoardVersionEntries] = useState<BoardVersionEntry[]>([]);
  const [versionsByArtboardId, setVersionsByArtboardId] = useState<
    Record<string, ArtboardVersion[]>
  >({});
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [compareMode, setCompareMode] = useState(false);
  const [compareSplitPct, setCompareSplitPct] = useState(50);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restoringRef = useRef(false);

  useEffect(() => {
    void activeBoardId;
    setHistoryOpen(false);
    setActiveArtboardId(null);
    setBoardVersionEntries([]);
    setVersionsByArtboardId({});
    setCompareMode(false);
    setRestoreConfirmOpen(false);
    setErrorMessage(null);
  }, [activeBoardId]);

  const loadScreenVersions = useCallback(
    async (artboardId: string, targetVersionId?: string, force = false) => {
      const cached = !force ? versionsByArtboardId[artboardId] : undefined;
      if (cached) {
        setErrorMessage(null);
        if (targetVersionId) {
          const idx = cached.findIndex((v) => v.id === targetVersionId);
          setSelectedIndex(idx >= 0 ? idx : Math.max(0, cached.length - 1));
        } else {
          setSelectedIndex(Math.max(0, cached.length - 1));
        }
        return;
      }
      setLoading(true);
      setErrorMessage(null);
      try {
        const raw = await api.listArtboardVersions(artboardId);
        const sorted = [...raw].sort((a, b) => a.versionNumber - b.versionNumber);
        setVersionsByArtboardId((prev) => ({ ...prev, [artboardId]: sorted }));
        if (targetVersionId) {
          const idx = sorted.findIndex((v) => v.id === targetVersionId);
          setSelectedIndex(idx >= 0 ? idx : Math.max(0, sorted.length - 1));
        } else {
          setSelectedIndex(Math.max(0, sorted.length - 1));
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load version history.');
      } finally {
        setLoading(false);
      }
    },
    [versionsByArtboardId],
  );

  const openHistory = useCallback(
    (artboardId?: string | null) => {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const explicitId =
        typeof artboardId === 'string' && artboardId.length > 0 ? artboardId : null;
      const targetId = explicitId ?? selectedArtboardIds[0] ?? artboards[0]?.id ?? null;
      setHistoryOpen(true);
      setActiveArtboardId(targetId);
      setCompareMode(false);
      setCompareSplitPct(50);
      setRestoreConfirmOpen(false);
      if (activeBoardId) {
        void api
          .listBoardVersions(activeBoardId, 100)
          .then((entries) => setBoardVersionEntries(entries))
          .catch(() => {
            // Board-wide jump entries are supplemental; screen history still works.
          });
      }
      if (targetId) {
        void loadScreenVersions(targetId, undefined, true);
      }
    },
    [activeBoardId, artboards, loadScreenVersions, selectedArtboardIds],
  );

  const selectArtboard = useCallback(
    (artboardId: string, targetVersionId?: string) => {
      setActiveArtboardId(artboardId);
      setCompareMode(false);
      setRestoreConfirmOpen(false);
      void loadScreenVersions(artboardId, targetVersionId);
    },
    [loadScreenVersions],
  );

  const retryLoad = useCallback(() => {
    if (activeArtboardId) {
      void loadScreenVersions(activeArtboardId, undefined, true);
    }
  }, [activeArtboardId, loadScreenVersions]);

  const closeHistory = useCallback(() => {
    setHistoryOpen(false);
    setCompareMode(false);
    setRestoreConfirmOpen(false);
    const prev = previousFocusRef.current;
    if (prev?.isConnected) {
      window.requestAnimationFrame(() => prev.focus());
    }
  }, []);

  const confirmRestore = useCallback(async () => {
    if (!activeArtboardId || restoringRef.current) {
      return;
    }
    const versions = versionsByArtboardId[activeArtboardId] ?? [];
    const viewed = versions[selectedIndex];
    if (!viewed) {
      return;
    }
    restoringRef.current = true;
    setRestoring(true);
    try {
      await onRevertVersion(activeArtboardId, viewed.id);
      setRestoreConfirmOpen(false);
      setCompareMode(false);
      await loadScreenVersions(activeArtboardId, undefined, true);
      if (activeBoardId) {
        void api
          .listBoardVersions(activeBoardId, 100)
          .then((entries) => setBoardVersionEntries(entries))
          .catch(() => {});
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to restore version.');
    } finally {
      restoringRef.current = false;
      setRestoring(false);
    }
  }, [
    activeArtboardId,
    activeBoardId,
    loadScreenVersions,
    onRevertVersion,
    selectedIndex,
    versionsByArtboardId,
  ]);

  const activeVersions = activeArtboardId ? (versionsByArtboardId[activeArtboardId] ?? []) : [];

  return {
    historyOpen,
    activeArtboardId,
    activeVersions,
    boardVersionEntries,
    loading,
    errorMessage,
    selectedIndex,
    setSelectedIndex,
    compareMode,
    setCompareMode,
    compareSplitPct,
    setCompareSplitPct,
    restoreConfirmOpen,
    setRestoreConfirmOpen,
    restoring,
    openHistory,
    selectArtboard,
    retryLoad,
    closeHistory,
    confirmRestore,
  };
}
