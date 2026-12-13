import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  extractRootCssVariables,
  extractStyleBlocksFromHtml,
  serializeRootTokensCss,
  upsertRootCssVariables,
} from '../../shared/css-tokens.js';
import type {
  Artboard,
  Board,
  CodebaseScanResult,
  DesignSystemApplyMode,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import {
  diffTokensCss,
  findTokenUsageArtboardIds,
  type TokenDiffEntry,
} from '../lib/design-system-tokens.js';
import type { HistoryCommand } from '../lib/history.js';

export type DesignSystemWorkspaceTab = 'styles' | 'sources' | 'guidelines' | 'assets';

export interface PendingDesignSystemSource {
  kind: 'blueprint' | 'import' | 'scan';
  label: string;
  tokensCss: string;
  designMd?: string;
  presetId?: string;
  scan?: CodebaseScanResult;
  applyMode: DesignSystemApplyMode;
}

export interface PendingReviewSummary {
  diffs: TokenDiffEntry[];
  affectedArtboards: Artboard[];
}

export function resolveInitialDraftTokensCss(
  boardTokensCss: string,
  artboards: readonly Artboard[],
): string {
  if (boardTokensCss.trim().length > 0) {
    return boardTokensCss;
  }
  const merged: Record<string, string> = {};
  for (const artboard of artboards) {
    for (const block of extractStyleBlocksFromHtml(artboard.html)) {
      for (const entry of extractRootCssVariables(block, 'artboard-style')) {
        if (!(entry.name in merged)) {
          merged[entry.name] = entry.value;
        }
      }
    }
    if (artboard.tokensCss) {
      for (const entry of extractRootCssVariables(artboard.tokensCss, 'artboard-tokens')) {
        merged[entry.name] = entry.value;
      }
    }
  }
  return serializeRootTokensCss(merged);
}

export function computePendingReviewSummary(
  savedTokensCss: string,
  draftTokensCss: string,
  artboards: readonly Artboard[],
): PendingReviewSummary {
  const diffs = diffTokensCss(savedTokensCss, draftTokensCss);
  if (diffs.length === 0) {
    return { diffs, affectedArtboards: [] };
  }
  const affectedSet = new Set<string>();
  for (const diff of diffs) {
    for (const id of findTokenUsageArtboardIds(diff.name, artboards)) {
      affectedSet.add(id);
    }
  }
  const affectedArtboards = artboards.filter((a) => affectedSet.has(a.id));
  return {
    diffs,
    affectedArtboards: affectedArtboards.length > 0 ? affectedArtboards : [...artboards],
  };
}

export interface UseDesignSystemWorkspaceOptions {
  board: Board | null;
  artboards: Artboard[];
  selectedArtboardIds: string[];
  setBoards: Dispatch<SetStateAction<Board[]>>;
  recordHistory: (cmd: HistoryCommand) => number | undefined;
  performUndoIfTop: (entryId: number) => Promise<boolean>;
}

export function useDesignSystemWorkspace({
  board,
  artboards,
  selectedArtboardIds,
  setBoards,
  recordHistory,
  performUndoIfTop,
}: UseDesignSystemWorkspaceOptions) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DesignSystemWorkspaceTab>('styles');
  const [reviewMode, setReviewMode] = useState(false);
  const [previewArtboardId, setPreviewArtboardId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareCut, setCompareCut] = useState(50);
  const [draftTokensCss, setDraftTokensCss] = useState('');
  const [draftDesignMd, setDraftDesignMd] = useState('');
  const [rawCssMode, setRawCssMode] = useState(false);
  const [pendingSource, setPendingSource] = useState<PendingDesignSystemSource | null>(null);
  const [lastUndoEntryId, setLastUndoEntryId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);

  const baselineTokensCss = useMemo(
    () => (board ? resolveInitialDraftTokensCss(board.tokensCss, artboards) : ''),
    [board, artboards],
  );

  const isBoardPopulated = Boolean(
    board && (board.designMd.trim().length > 0 || board.tokensCss.trim().length > 0),
  );

  const boardId = board?.id ?? null;
  const boardDesignMd = board?.designMd ?? '';

  // Sync drafts when switching boards or when saved board state updates cleanly.
  useEffect(() => {
    if (!boardId) {
      setOpen(false);
      return;
    }
    setDraftTokensCss(baselineTokensCss);
    setDraftDesignMd(boardDesignMd);
    setPendingSource(null);
    setReviewMode(false);
    setCompareMode(false);
    setErrorMessage(null);
    setStatusMessage(null);
  }, [boardId, boardDesignMd, baselineTokensCss]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!previewArtboardId || !artboards.some((a) => a.id === previewArtboardId)) {
      const preferred =
        selectedArtboardIds.find((id) => artboards.some((a) => a.id === id)) ??
        artboards[0]?.id ??
        null;
      setPreviewArtboardId(preferred);
    }
  }, [open, artboards, previewArtboardId, selectedArtboardIds]);

  const effectiveDraftTokensCss = useMemo(() => {
    if (!pendingSource) {
      return draftTokensCss;
    }
    if (pendingSource.applyMode === 'replace') {
      return pendingSource.tokensCss;
    }
    const incoming = Object.fromEntries(
      extractRootCssVariables(pendingSource.tokensCss).map((t) => [t.name, t.value]),
    );
    return upsertRootCssVariables(draftTokensCss, incoming);
  }, [draftTokensCss, pendingSource]);

  const reviewSummary = useMemo(
    () => computePendingReviewSummary(board?.tokensCss ?? '', effectiveDraftTokensCss, artboards),
    [board?.tokensCss, effectiveDraftTokensCss, artboards],
  );

  const hasTokenChanges =
    pendingSource !== null ||
    reviewSummary.diffs.length > 0 ||
    effectiveDraftTokensCss.trim() !== (board?.tokensCss ?? '').trim();

  const openWorkspace = useCallback(
    (initialTab: DesignSystemWorkspaceTab = 'styles', trigger?: HTMLElement | null) => {
      if (trigger) {
        triggerRef.current = trigger;
      } else if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        triggerRef.current = document.activeElement;
      }
      setActiveTab(initialTab);
      setReviewMode(false);
      setCompareMode(false);
      setErrorMessage(null);
      setStatusMessage(null);
      setOpen(true);
    },
    [],
  );

  const closeWorkspace = useCallback(() => {
    setOpen(false);
    setReviewMode(false);
    setCompareMode(false);
    setPendingSource(null);
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger && typeof trigger.focus === 'function') {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  const updateTokenValue = useCallback((name: string, value: string) => {
    setPendingSource(null);
    setErrorMessage(null);
    setDraftTokensCss((prev) => upsertRootCssVariables(prev, { [name]: value }));
  }, []);

  const stageSource = useCallback(
    (
      source: Omit<PendingDesignSystemSource, 'applyMode'> & { applyMode?: DesignSystemApplyMode },
    ) => {
      const defaultMode: DesignSystemApplyMode =
        source.kind === 'import' ? 'merge' : isBoardPopulated ? 'merge' : 'replace';
      setPendingSource({
        ...source,
        applyMode: source.applyMode ?? defaultMode,
      });
      setActiveTab('styles');
      setReviewMode(true);
      setCompareMode(true);
      setErrorMessage(null);
      setStatusMessage(null);
    },
    [isBoardPopulated],
  );

  const setPendingApplyMode = useCallback((mode: DesignSystemApplyMode) => {
    setPendingSource((prev) => (prev ? { ...prev, applyMode: mode } : null));
  }, []);

  const discardChanges = useCallback(() => {
    setDraftTokensCss(baselineTokensCss);
    setPendingSource(null);
    setReviewMode(false);
    setCompareMode(false);
    setErrorMessage(null);
    setStatusMessage(null);
  }, [baselineTokensCss]);

  const applyChanges = useCallback(async () => {
    if (!board || savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    const beforeCss = board.tokensCss;
    const beforeDesignMd = board.designMd;

    try {
      let updated: Board;
      let label = 'Update design system styles';

      if (pendingSource?.kind === 'blueprint' && pendingSource.presetId) {
        updated = await api.applyDesignPreset(
          board.id,
          pendingSource.presetId,
          pendingSource.applyMode,
        );
        label = `Apply ${pendingSource.label} blueprint`;
      } else if (pendingSource?.kind === 'scan' && pendingSource.scan) {
        const res = await api.scanCodebaseDesignSystem(board.id, {
          rootPath: pendingSource.scan.rootPath,
          dryRun: false,
          mode: pendingSource.applyMode,
        });
        updated = res.board;
        label = 'Apply codebase scan';
      } else {
        updated = await api.updateBoard(board.id, { tokensCss: effectiveDraftTokensCss });
        if (pendingSource?.kind === 'import') {
          label = 'Import design tokens';
        }
      }

      setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      const entryId = recordHistory({
        type: 'tokens',
        label,
        scope: 'board',
        targetId: board.id,
        beforeCss,
        afterCss: updated.tokensCss,
        ...(updated.designMd !== beforeDesignMd
          ? { beforeDesignMd, afterDesignMd: updated.designMd }
          : {}),
      });
      setLastUndoEntryId(entryId ?? null);
      setPendingSource(null);
      setReviewMode(false);
      setCompareMode(false);
      setStatusMessage(
        `Applied to ${reviewSummary.affectedArtboards.length || artboards.length} screen${
          (reviewSummary.affectedArtboards.length || artboards.length) === 1 ? '' : 's'
        }.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to apply design system.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [
    board,
    pendingSource,
    effectiveDraftTokensCss,
    setBoards,
    recordHistory,
    reviewSummary.affectedArtboards.length,
    artboards.length,
  ]);

  const undoLastApply = useCallback(async () => {
    if (lastUndoEntryId === null || savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setErrorMessage(null);
    try {
      const ok = await performUndoIfTop(lastUndoEntryId);
      if (ok) {
        setLastUndoEntryId(null);
        setStatusMessage('Previous styles restored.');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to undo design system apply.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [lastUndoEntryId, performUndoIfTop]);

  const saveGuidelines = useCallback(async () => {
    if (!board || savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const updated = await api.updateBoard(board.id, { designMd: draftDesignMd });
      setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setStatusMessage('Saved guidelines.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save guidelines.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [board, draftDesignMd, setBoards]);

  return {
    open,
    activeTab,
    setActiveTab,
    reviewMode,
    setReviewMode,
    previewArtboardId,
    setPreviewArtboardId,
    compareMode,
    setCompareMode,
    compareCut,
    setCompareCut,
    draftTokensCss: effectiveDraftTokensCss,
    rawTokensCss: draftTokensCss,
    setDraftTokensCss: (val: string) => {
      setPendingSource(null);
      setDraftTokensCss(val);
    },
    draftDesignMd,
    setDraftDesignMd,
    rawCssMode,
    setRawCssMode,
    pendingSource,
    setPendingApplyMode,
    isBoardPopulated,
    reviewSummary,
    hasTokenChanges,
    lastUndoEntryId,
    saving,
    errorMessage,
    setErrorMessage,
    statusMessage,
    setStatusMessage,
    openWorkspace,
    closeWorkspace,
    updateTokenValue,
    stageSource,
    discardChanges,
    applyChanges,
    undoLastApply,
    saveGuidelines,
  };
}
