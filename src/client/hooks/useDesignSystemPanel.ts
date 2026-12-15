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
import { extractGoogleFontImports, prependGoogleFontImports } from '../../shared/google-fonts.js';
import type {
  Artboard,
  Board,
  DesignSkill,
  DesignSkillId,
  DesignSystemApplyMode,
} from '../../shared/types.js';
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
  const incomingFonts = extractGoogleFontImports(incomingTokensCss);
  const incomingEntries = extractRootCssVariables(incomingFonts.cleanedCss, 'board-tokens');
  const incomingRecord: Record<string, string> = {};
  for (const entry of incomingEntries) {
    incomingRecord[entry.name] = entry.value;
  }
  if (mode === 'replace') {
    const replaced =
      incomingEntries.length > 0
        ? serializeRootTokensCss(incomingRecord)
        : incomingFonts.cleanedCss;
    return prependGoogleFontImports(replaced, incomingFonts.googleFontUrls);
  }
  const merged = extractGoogleFontImports(
    upsertRootCssVariables(existingTokensCss, incomingRecord),
  );
  return prependGoogleFontImports(merged.cleanedCss, [
    ...merged.googleFontUrls,
    ...incomingFonts.googleFontUrls,
  ]);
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

export function stageCuratedSkillDraft(input: {
  existingTokensCss: string;
  existingDesignMd: string;
  skill: Pick<DesignSkill, 'id' | 'tokensCss' | 'designMd'>;
  mode: DesignSystemApplyMode;
}): { tokensCss: string; designMd: string; designSkillId: DesignSkillId } {
  return {
    tokensCss: mergeOrReplaceTokensCss(input.existingTokensCss, input.skill.tokensCss, input.mode),
    designMd: mergeOrReplaceDesignMd(input.existingDesignMd, input.skill.designMd, input.mode),
    designSkillId: input.skill.id,
  };
}

export function keepDraftsWhenSelectingNeutral(input: {
  draftTokensCss: string;
  draftDesignMd: string;
}): {
  draftTokensCss: string;
  draftDesignMd: string;
  draftDesignSkillId: 'neutral';
} {
  return {
    draftTokensCss: input.draftTokensCss,
    draftDesignMd: input.draftDesignMd,
    draftDesignSkillId: 'neutral',
  };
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
  const [draftDesignSkillId, setDraftDesignSkillId] = useState<DesignSkillId>('neutral');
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
  const boardDesignSkillId = board?.designSkillId ?? 'neutral';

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
      setDraftDesignSkillId(boardDesignSkillId);
      setDirty(false);
      setErrorMessage(null);
      setStatusMessage(null);
    }
  }, [boardId, boardDesignMd, boardDesignSkillId, baselineTokensCss, dirty]);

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
        designSkillId: draftDesignSkillId,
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
  }, [board, readOnly, draftTokensCss, draftDesignMd, draftDesignSkillId, setBoards]);

  const discardDraft = useCallback(() => {
    setDraftTokensCss(baselineTokensCss);
    setDraftDesignMd(boardDesignMd);
    setDraftDesignSkillId(boardDesignSkillId);
    setDirty(false);
    setErrorMessage(null);
    setStatusMessage(null);
  }, [baselineTokensCss, boardDesignMd, boardDesignSkillId]);

  const applyNeutralSkill = useCallback(async () => {
    if (!board || readOnly) {
      return;
    }
    setDraftDesignSkillId(
      keepDraftsWhenSelectingNeutral({ draftTokensCss, draftDesignMd }).draftDesignSkillId,
    );
    setErrorMessage(null);
    try {
      const updated = await api.updateBoard(board.id, { designSkillId: 'neutral' });
      setBoards((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setStatusMessage('Using your own skill. Existing tokens and DESIGN.md were kept.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to switch to Neutral.');
    }
  }, [board, readOnly, setBoards, draftTokensCss, draftDesignMd]);

  const stageCuratedSkill = useCallback(
    (skill: DesignSkill, mode: DesignSystemApplyMode) => {
      if (readOnly) {
        return;
      }
      setDraftTokensCss((prev) => mergeOrReplaceTokensCss(prev, skill.tokensCss, mode));
      setDraftDesignMd((prev) => mergeOrReplaceDesignMd(prev, skill.designMd, mode));
      setDraftDesignSkillId(skill.id);
      setDirty(true);
      setErrorMessage(null);
      setStatusMessage(`Staged ${skill.name} into draft. Click Save to apply.`);
      setTab('tokens');
    },
    [readOnly],
  );

  return {
    open,
    tab,
    setTab,
    draftTokensCss,
    draftDesignMd,
    draftDesignSkillId,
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
    applyNeutralSkill,
    stageCuratedSkill,
  };
}
