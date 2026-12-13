import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  resolveEffectiveTokens,
  resolveEffectiveTweakValue,
  upsertRootCssVariables,
} from '../../shared/css-tokens.js';
import type { Artboard, Board, CssTokenEntry, TweakControl } from '../../shared/types.js';
import type { TweakPreviewPayload } from '../components/TweakPanel.js';

export interface UseInspectTweaksDraftOptions {
  board: Board | null;
  artboard: Artboard | null;
  onPreviewTweaks: (artboardId: string, payload: TweakPreviewPayload) => void;
}

export interface UseInspectTweaksDraftResult {
  effectiveTokens: CssTokenEntry[];
  effectiveTokenMap: ReadonlyMap<string, CssTokenEntry>;
  customControls: TweakControl[];
  draftValues: Record<string, string>;
  dirtyCssVars: Record<string, string>;
  draftControlValues: Record<string, string>;
  dirtyDataAttrs: Record<string, string>;
  tweaksDirty: boolean;
  isDirtyCss: boolean;
  previewFixApplied: boolean;
  updateTokenDraft: (name: string, nextVal: string) => void;
  updateCustomControlDraft: (control: TweakControl, nextVal: string) => void;
  previewTokenFix: (tokenName: string, fixedHex: string) => void;
  resetDraftToSaved: () => void;
  clearDirtyAfterSave: (clearAttrs?: boolean) => void;
}

export function useInspectTweaksDraft({
  board,
  artboard,
  onPreviewTweaks,
}: UseInspectTweaksDraftOptions): UseInspectTweaksDraftResult {
  const boardTokensCss = board?.tokensCss ?? '';
  const customControls = useMemo(() => artboard?.tweakControls ?? [], [artboard?.tweakControls]);

  const effectiveTokens = useMemo(() => {
    if (!artboard) {
      return resolveEffectiveTokens('', boardTokensCss, null);
    }
    return resolveEffectiveTokens(
      artboard.html,
      boardTokensCss,
      artboard.tokensCss,
      artboard.tweakControls,
    );
  }, [artboard, boardTokensCss]);

  const effectiveTokenMap = useMemo(
    () => new Map(effectiveTokens.map((t) => [t.name, t])),
    [effectiveTokens],
  );

  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [dirtyCssVars, setDirtyCssVars] = useState<Record<string, string>>({});
  const [draftControlValues, setDraftControlValues] = useState<Record<string, string>>({});
  const [dirtyDataAttrs, setDirtyDataAttrs] = useState<Record<string, string>>({});
  const [previewFixApplied, setPreviewFixApplied] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset dirty drafts when selected artboard or saved tokens/controls change
  useEffect(() => {
    const nextTokens: Record<string, string> = {};
    for (const token of effectiveTokens) {
      nextTokens[token.name] = token.value;
    }
    const nextControls: Record<string, string> = {};
    for (const control of customControls) {
      nextControls[control.id] = resolveEffectiveTweakValue(control, effectiveTokenMap);
    }
    setDraftValues(nextTokens);
    setDraftControlValues(nextControls);
    setDirtyCssVars({});
    setDirtyDataAttrs({});
    setPreviewFixApplied(false);
  }, [effectiveTokens, effectiveTokenMap, customControls, artboard?.id]);

  const sendPreview = useCallback(
    (nextDirtyCssVars: Record<string, string>, nextDirtyDataAttrs: Record<string, string>) => {
      if (!artboard) {
        return;
      }
      const css =
        Object.keys(nextDirtyCssVars).length > 0
          ? upsertRootCssVariables(artboard.tokensCss ?? '', nextDirtyCssVars)
          : (artboard.tokensCss ?? '');
      onPreviewTweaks(artboard.id, {
        layer: 'artboard',
        css,
        dataAttrs: Object.keys(nextDirtyDataAttrs).length > 0 ? nextDirtyDataAttrs : undefined,
      });
    },
    [artboard, onPreviewTweaks],
  );

  const updateTokenDraft = useCallback(
    (name: string, nextVal: string) => {
      setDraftValues((prev) => ({ ...prev, [name]: nextVal }));
      setDirtyCssVars((prev) => {
        const next = { ...prev, [name]: nextVal };
        sendPreview(next, dirtyDataAttrs);
        return next;
      });
      setPreviewFixApplied(false);
    },
    [dirtyDataAttrs, sendPreview],
  );

  const updateCustomControlDraft = useCallback(
    (control: TweakControl, nextVal: string) => {
      setDraftControlValues((prev) => ({ ...prev, [control.id]: nextVal }));
      setPreviewFixApplied(false);
      if (control.target.type === 'css-var') {
        const targetName = control.target.name;
        setDraftValues((prev) => ({ ...prev, [targetName]: nextVal }));
        setDirtyCssVars((prev) => {
          const next = { ...prev, [targetName]: nextVal };
          sendPreview(next, dirtyDataAttrs);
          return next;
        });
      } else {
        const attrName = control.target.name;
        setDirtyDataAttrs((prev) => {
          const next = { ...prev, [attrName]: nextVal };
          sendPreview(dirtyCssVars, next);
          return next;
        });
      }
    },
    [dirtyCssVars, dirtyDataAttrs, sendPreview],
  );

  const previewTokenFix = useCallback(
    (tokenName: string, fixedHex: string) => {
      setDraftValues((prev) => ({ ...prev, [tokenName]: fixedHex }));
      setDirtyCssVars((prev) => {
        const next = { ...prev, [tokenName]: fixedHex };
        sendPreview(next, dirtyDataAttrs);
        return next;
      });
      setPreviewFixApplied(true);
    },
    [dirtyDataAttrs, sendPreview],
  );

  const resetDraftToSaved = useCallback(() => {
    const savedTokens: Record<string, string> = {};
    for (const token of effectiveTokens) {
      savedTokens[token.name] = token.value;
    }
    const savedControls: Record<string, string> = {};
    const savedDataAttrs: Record<string, string> = {};
    for (const control of customControls) {
      const val = resolveEffectiveTweakValue(control, effectiveTokenMap);
      savedControls[control.id] = val;
      if (control.target.type === 'data-attr') {
        savedDataAttrs[control.target.name] = val;
      }
    }
    setDraftValues(savedTokens);
    setDraftControlValues(savedControls);
    setDirtyCssVars({});
    setDirtyDataAttrs({});
    setPreviewFixApplied(false);
    if (artboard) {
      onPreviewTweaks(artboard.id, {
        layer: 'artboard',
        css: artboard.tokensCss ?? '',
        dataAttrs: Object.keys(savedDataAttrs).length > 0 ? savedDataAttrs : undefined,
      });
    }
  }, [artboard, customControls, effectiveTokenMap, effectiveTokens, onPreviewTweaks]);

  const clearDirtyAfterSave = useCallback((clearAttrs = true) => {
    setDirtyCssVars({});
    if (clearAttrs) {
      setDirtyDataAttrs({});
    }
    setPreviewFixApplied(false);
  }, []);

  const isDirtyCss = Object.keys(dirtyCssVars).length > 0;
  const isDirtyAttrs = Object.keys(dirtyDataAttrs).length > 0;
  const tweaksDirty = isDirtyCss || isDirtyAttrs;

  return {
    effectiveTokens,
    effectiveTokenMap,
    customControls,
    draftValues,
    dirtyCssVars,
    draftControlValues,
    dirtyDataAttrs,
    tweaksDirty,
    isDirtyCss,
    previewFixApplied,
    updateTokenDraft,
    updateCustomControlDraft,
    previewTokenFix,
    resetDraftToSaved,
    clearDirtyAfterSave,
  };
}
