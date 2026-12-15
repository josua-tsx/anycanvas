import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Artboard } from '../../shared/types.js';
import type { DecidedPromotePreviewState } from '../components/CanvasModals.js';

export type SingleViewMode = 'single' | 'three-up';

export function useStudioModals(artboards: Artboard[]) {
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [singleViewArtboardId, setSingleViewArtboardId] = useState<string | null>(null);
  const [singleViewInitialMode, setSingleViewInitialMode] = useState<SingleViewMode>('single');
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [versionPopoverArtboardId, setVersionPopoverArtboardId] = useState<string | null>(null);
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

  const resetBoardModals = useCallback(() => {
    setShowCompareModal(false);
    setCompareIds([]);
    setSingleViewArtboardId(null);
    setVersionPopoverArtboardId(null);
  }, []);

  const closeOverlayModals = useCallback(() => {
    setSingleViewArtboardId(null);
    setShowCompareModal(false);
    setVersionPopoverArtboardId(null);
  }, []);

  const hasModalOpen =
    showCommandPalette ||
    showShortcutsModal ||
    showCompareModal ||
    Boolean(singleViewArtboardId) ||
    Boolean(versionPopoverArtboardId) ||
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
    showCommandPalette,
    setShowCommandPalette,
    showShortcutsModal,
    setShowShortcutsModal,
    versionPopoverArtboardId,
    setVersionPopoverArtboardId,
    decidedPromotePreview,
    setDecidedPromotePreview,
    resetBoardModals,
    closeOverlayModals,
    hasModalOpen,
  };
}
