import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
  useState,
} from 'react';
import type { ArtboardInspectTab } from '../components/CanvasRightDrawers.js';
import type { DesignSystemTab } from '../components/DesignSystemPanel.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import { type InspectDiscardIntent, requiresInspectDiscardGuard } from '../lib/inspect-guard.js';

export interface UseInspectDrawerStateOptions {
  activeBoardIdRef: MutableRefObject<string | null>;
  setActiveBoardId: Dispatch<SetStateAction<string | null>>;
  setRuntimeErrors: Dispatch<SetStateAction<Record<string, string>>>;
}

export function useInspectDrawerState({
  activeBoardIdRef,
  setActiveBoardId,
  setRuntimeErrors,
}: UseInspectDrawerStateOptions) {
  const [rightDrawer, setRightDrawer] = useState<RightDrawerKind>(null);
  const [designSystemTab, setDesignSystemTab] = useState<DesignSystemTab>('sources');
  const [inspectTab, setInspectTab] = useState<ArtboardInspectTab>('tweaks');
  const [tweakArtboardId, setTweakArtboardId] = useState<string | null>(null);
  const [codeDirty, setCodeDirty] = useState(false);
  const [tweaksDirty, setTweaksDirty] = useState(false);
  const [previewHtmlByArtboardId, setPreviewHtmlByArtboardId] = useState<Record<string, string>>(
    {},
  );
  const [codeDiscardNonce, setCodeDiscardNonce] = useState(0);
  const [tweakDiscardNonce, setTweakDiscardNonce] = useState(0);
  const [pendingDiscardIntent, setPendingDiscardIntent] = useState<InspectDiscardIntent | null>(
    null,
  );

  const codeDirtyRef = useRef(codeDirty);
  codeDirtyRef.current = codeDirty;
  const tweaksDirtyRef = useRef(tweaksDirty);
  tweaksDirtyRef.current = tweaksDirty;
  const rightDrawerRef = useRef(rightDrawer);
  rightDrawerRef.current = rightDrawer;
  const inspectTabRef = useRef(inspectTab);
  inspectTabRef.current = inspectTab;
  const tweakArtboardIdRef = useRef(tweakArtboardId);
  tweakArtboardIdRef.current = tweakArtboardId;

  const executeIntent = useCallback(
    (intent: InspectDiscardIntent) => {
      if (intent.kind === 'close') {
        setRightDrawer(null);
      } else if (intent.kind === 'switch-drawer') {
        setRightDrawer(intent.drawer);
      } else if (intent.kind === 'switch-tab') {
        setInspectTab(intent.tab);
      } else if (intent.kind === 'switch-artboard') {
        setTweakArtboardId(intent.artboardId);
      } else if (intent.kind === 'switch-board') {
        setActiveBoardId(intent.boardId);
      }
    },
    [setActiveBoardId],
  );

  const tryTransition = useCallback(
    (intent: InspectDiscardIntent): boolean => {
      const needsGuard = requiresInspectDiscardGuard({
        rightDrawer: rightDrawerRef.current,
        currentTab: inspectTabRef.current,
        tweaksDirty: tweaksDirtyRef.current,
        codeDirty: codeDirtyRef.current,
        intent,
      });
      if (needsGuard) {
        setPendingDiscardIntent(intent);
        return false;
      }
      executeIntent(intent);
      return true;
    },
    [executeIntent],
  );

  const keepEditing = useCallback(() => {
    setPendingDiscardIntent(null);
  }, []);

  const confirmDiscard = useCallback(() => {
    const intent = pendingDiscardIntent;
    codeDirtyRef.current = false;
    tweaksDirtyRef.current = false;
    setCodeDirty(false);
    setTweaksDirty(false);
    setPreviewHtmlByArtboardId({});
    setCodeDiscardNonce((prev) => prev + 1);
    setTweakDiscardNonce((prev) => prev + 1);
    setPendingDiscardIntent(null);
    if (intent) {
      executeIntent(intent);
    }
  }, [executeIntent, pendingDiscardIntent]);

  const guardedSetRightDrawer = useCallback(
    (action: RightDrawerKind | ((prev: RightDrawerKind) => RightDrawerKind)) => {
      const next = typeof action === 'function' ? action(rightDrawerRef.current) : action;
      if (rightDrawerRef.current === 'artboard-inspect' && next !== 'artboard-inspect') {
        tryTransition(next === null ? { kind: 'close' } : { kind: 'switch-drawer', drawer: next });
        return;
      }
      setRightDrawer(next);
    },
    [tryTransition],
  );

  const guardedSetInspectTab = useCallback(
    (action: ArtboardInspectTab | ((prev: ArtboardInspectTab) => ArtboardInspectTab)) => {
      const next = typeof action === 'function' ? action(inspectTabRef.current) : action;
      tryTransition({ kind: 'switch-tab', tab: next });
    },
    [tryTransition],
  );

  const guardedSetTweakArtboardId = useCallback(
    (action: string | null | ((prev: string | null) => string | null)) => {
      const next = typeof action === 'function' ? action(tweakArtboardIdRef.current) : action;
      if (next !== tweakArtboardIdRef.current) {
        tryTransition({ kind: 'switch-artboard', artboardId: next });
        return;
      }
      setTweakArtboardId(next);
    },
    [tryTransition],
  );

  const guardedSelectBoard = useCallback(
    (boardId: string) => {
      if (boardId !== activeBoardIdRef.current) {
        tryTransition({ kind: 'switch-board', boardId });
        return;
      }
      setActiveBoardId(boardId);
    },
    [activeBoardIdRef, setActiveBoardId, tryTransition],
  );

  const openHistoryDrawer = useCallback(() => {
    tryTransition({ kind: 'switch-drawer', drawer: 'version-history' });
  }, [tryTransition]);

  const guardInspectBeforeModeChange = useCallback((): boolean => {
    return tryTransition({ kind: 'close' });
  }, [tryTransition]);

  const handlePreviewHtmlChange = useCallback(
    (artboardId: string, html: string | null) => {
      setPreviewHtmlByArtboardId((prev) => {
        if (html === null) {
          if (!(artboardId in prev)) {
            return prev;
          }
          const next = { ...prev };
          delete next[artboardId];
          return next;
        }
        if (prev[artboardId] === html) {
          return prev;
        }
        return { ...prev, [artboardId]: html };
      });
      setRuntimeErrors((prev) => {
        if (!(artboardId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[artboardId];
        return next;
      });
    },
    [setRuntimeErrors],
  );

  const handleDiscardPreview = useCallback(
    (artboardId: string) => {
      setPreviewHtmlByArtboardId((prev) => {
        if (!(artboardId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[artboardId];
        return next;
      });
      setRuntimeErrors((prev) => {
        if (!(artboardId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[artboardId];
        return next;
      });
      setCodeDiscardNonce((prev) => prev + 1);
    },
    [setRuntimeErrors],
  );

  const resetInspectDrawerOnBoardChange = useCallback(() => {
    codeDirtyRef.current = false;
    tweaksDirtyRef.current = false;
    setCodeDirty(false);
    setTweaksDirty(false);
    setPendingDiscardIntent(null);
    setRightDrawer(null);
    setPreviewHtmlByArtboardId({});
  }, []);

  return {
    rightDrawer,
    setRightDrawer: guardedSetRightDrawer,
    designSystemTab,
    setDesignSystemTab,
    inspectTab,
    setInspectTab: guardedSetInspectTab,
    tweakArtboardId,
    setTweakArtboardId: guardedSetTweakArtboardId,
    setCodeDirty,
    previewHtmlByArtboardId,
    codeDiscardNonce,
    inspectGuardProps: {
      tweakDiscardNonce,
      onTweaksDirtyChange: setTweaksDirty,
      pendingDiscardIntent,
      onKeepEditing: keepEditing,
      onConfirmDiscard: confirmDiscard,
    },
    guardedSelectBoard,
    openHistoryDrawer,
    guardInspectBeforeModeChange,
    handlePreviewHtmlChange,
    handleDiscardPreview,
    resetInspectDrawerOnBoardChange,
  };
}
