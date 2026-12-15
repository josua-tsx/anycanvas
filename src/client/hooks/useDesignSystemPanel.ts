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
import type { Artboard, Board, DesignSystemApplyMode } from '../../shared/types.js';
import * as api from '../lib/api.js';

export type DesignSystemPanelTab = 'skill' | 'tokens' | 'references';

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

export function mergeOrReplaceTokensCss(
  existingTokensCss: string,
  incomingTokensCss: string,
  mode: DesignSystemApplyMode,
): string {
  const incomingEntries = extractRootCssVariables(incomingTokensCss, 'board-tokens');
  const incomingRecord: Record<string, string> = {};
  for (const entry of incomingEntries) {
    incomingRecord[entry.name] = entry.value;
  }
  if (mode === 'replace') {
    return incomingEntries.length > 0 ? serializeRootTokensCss(incomingRecord) : incomingTokensCss;
  }
  return upsertRootCssVariables(existingTokensCss, incomingRecord);
}

export function mergeOrReplaceDesignMd(
  existingDesignMd: string,
  incomingDesignMd: string,
  mode: DesignSystemApplyMode,
): string {
  const next = incomingDesignMd.trim();
  if (!next) {
    return existingDesignMd;
  }
  if (mode === 'replace' || existingDesignMd.trim().length === 0) {
    return next;
  }
  return `${existingDesignMd.trim()}\n\n${next}`;
}

export function shouldSyncIncomingBoardDraft(input: {
  prevBoardId: string | null;
  nextBoardId: string | null;
  dirty: boolean;
}): boolean {
  if (input.prevBoardId !== input.nextBoardId) {
    return true;
  }
  return !input.dirty;
}

export function applyTokensDraftUpdate(
  _prevTokensCss: string,
  nextTokensCss: string,
): { tokensCss: string; dirty: boolean } {
  return { tokensCss: nextTokensCss, dirty: true };
}

export interface UseDesignSystemPanelOptions {
  board: Board | null;
  artboards: Artboard[];
  setBoards: Dispatch<SetStateAction<Board[]>>;
  readOnly?: boolean;
}

export function useDesignSystemPanel({
  board,
  artboards,
  setBoards,
  readOnly = false,
}: UseDesignSystemPanelOptions) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<DesignSystemPanelTab>('skill');
  const [draftTokensCss, setDraftTokensCss] = useState('');
  const [draftDesignMd, setDraftDesignMd] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const prevBoardIdRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const triggerRef = useRef<HTMLElement | null>(null);

  const baselineTokensCss = useMemo(
    () => (board ? resolveInitialDraftTokensCss(board.tokensCss, artboards) : ''),
    [board, artboards],
  );
  const boardId = board?.id ?? null;
  const boardDesignMd = board?.designMd ?? '';

  useEffect(() => {
    if (!boardId) {
      prevBoardIdRef.current = null;
      setOpen(false);
      setDirty(false);
      return;
    }
    const prevBoardId = prevBoardIdRef.current;
    prevBoardIdRef.current = boardId;
    if (shouldSyncIncomingBoardDraft({ prevBoardId, nextBoardId: boardId, dirty })) {
      setDraftTokensCss(baselineTokensCss);
      setDraftDesignMd(boardDesignMd);
      setDirty(false);
      setErrorMessage(null);
      setStatusMessage(null);
    }
  }, [boardId, boardDesignMd, baselineTokensCss, dirty]);

  const openPanel = useCallback(
    (initialTab?: DesignSystemPanelTab, trigger?: HTMLElement | null) => {
      if (trigger) {
        triggerRef.current = trigger;
      }
      if (initialTab) {
        setTab(initialTab);
      }
      setErrorMessage(null);
      setStatusMessage(null);
      setOpen(true);
    },
    [],
  );

  const closePanel = useCallback(() => {
    setOpen(false);
    setErrorMessage(null);
    setStatusMessage(null);
    const trigger = triggerRef.current;
    if (trigger && typeof trigger.focus === 'function') {
      requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  const updateDraftTokensCss = useCallback((value: string) => {
    setDraftTokensCss(value);
    setDirty(true);
    setErrorMessage(null);
  }, []);

  const updateDraftDesignMd = useCallback((value: string) => {
    setDraftDesignMd(value);
    setDirty(true);
    setErrorMessage(null);
  }, []);

  const stageIncomingDraft = useCallback(
    (input: {
      tokensCss?: string;
      designMd?: string;
      mode: DesignSystemApplyMode;
      label?: string;
    }) => {
      if (input.tokensCss !== undefined) {
        setDraftTokensCss((prev) =>
          mergeOrReplaceTokensCss(prev, input.tokensCss ?? '', input.mode),
        );
      }
      if (input.designMd !== undefined) {
        setDraftDesignMd((prev) => mergeOrReplaceDesignMd(prev, input.designMd ?? '', input.mode));
      }
      setDirty(true);
      setErrorMessage(null);
      setStatusMessage(
        input.label ? `Staged ${input.label} into draft. Click Save to apply.` : 'Staged to draft.',
      );
    },
    [],
  );

  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (!board || readOnly || savingRef.current) {
      return false;
    }
    savingRef.current = true;
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const updated = await api.updateBoard(board.id, {
        tokensCss: draftTokensCss,
        designMd: draftDesignMd,
      });
      setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setDirty(false);
      setStatusMessage('Design system saved.');
      return true;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save design system.');
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [board, readOnly, draftTokensCss, draftDesignMd, setBoards]);

  const discardDraft = useCallback(() => {
    setDraftTokensCss(baselineTokensCss);
    setDraftDesignMd(boardDesignMd);
    setDirty(false);
    setErrorMessage(null);
    setStatusMessage(null);
  }, [baselineTokensCss, boardDesignMd]);

  return {
    open,
    tab,
    setTab,
    draftTokensCss,
    draftDesignMd,
    dirty,
    saving,
    errorMessage,
    setErrorMessage,
    statusMessage,
    setStatusMessage,
    openPanel,
    closePanel,
    updateDraftTokensCss,
    updateDraftDesignMd,
    stageIncomingDraft,
    saveDraft,
    discardDraft,
  };
}
