import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Artboard } from '../../shared/types.js';
import type { DecidedPromotePreviewState } from '../components/CanvasModals.js';

export type SingleViewMode = 'single' | 'three-up' | 'live';

export function useStudioModals(artboards: Artboard[]) {
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [singleViewArtboardId, setSingleViewArtboardId] = useState<string | null>(null);
  const [singleViewInitialMode, setSingleViewInitialMode] = useState<SingleViewMode>('single');
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [decidedPromotePreview, setDecidedPromotePreview] =
    useState<DecidedPromotePreviewState | null>(null);

  useEffect(() => {
    if (!singleViewArtboardId) {
      setSingleViewInitialMode('single');
    }
  }, [singleViewArtboardId]);

  const compareArtboardIds = useMemo(() => {
    const validIds = new Set(artboards.map((a) => a.id));
    return compareIds.filter((id) => validIds.has(id)).slice(0, 4);
  }, [compareIds, artboards]);

  const openCompare = useCallback((ids: string[]) => {
    setCompareIds(ids.slice(0, 4));
    setShowCompareModal(true);
  }, []);

  const openLiveCompare = useCallback(
    (selectedArtboardIds: string[]) => {
      const selectedId = selectedArtboardIds[0];
      const target =
        (selectedId ? artboards.find((a) => a.id === selectedId) : undefined) ??
        artboards.find((a) => a.status === 'decided') ??
        artboards[0];
      if (!target) {
        return;
      }
      setSingleViewInitialMode('live');
      setSingleViewArtboardId(target.id);
    },
    [artboards],
  );

  const resetBoardModals = useCallback(() => {
    setShowCompareModal(false);
    setCompareIds([]);
    setSingleViewArtboardId(null);
  }, []);

  const closeOverlayModals = useCallback(() => {
    setSingleViewArtboardId(null);
    setShowCompareModal(false);
  }, []);

  const hasModalOpen =
    showCommandPalette ||
    showShortcutsModal ||
    showCompareModal ||
    Boolean(singleViewArtboardId) ||
    Boolean(decidedPromotePreview);

  return {
    compareIds,
    setCompareIds,
    compareArtboardIds,
    showCompareModal,
    setShowCompareModal,
    openCompare,
    singleViewArtboardId,
    setSingleViewArtboardId,
    singleViewInitialMode,
    openLiveCompare,
    showCommandPalette,
    setShowCommandPalette,
    showShortcutsModal,
    setShowShortcutsModal,
    decidedPromotePreview,
    setDecidedPromotePreview,
    resetBoardModals,
    closeOverlayModals,
    hasModalOpen,
  };
}
