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
  const [previewHtmlByArtboardId, setPreviewHtmlByArtboardId] = useState<Record<string, string>>(
    {},
  );
  const [codeDiscardNonce, setCodeDiscardNonce] = useState(0);

  const codeDirtyRef = useRef(codeDirty);
  codeDirtyRef.current = codeDirty;
  const rightDrawerRef = useRef(rightDrawer);
  rightDrawerRef.current = rightDrawer;
  const inspectTabRef = useRef(inspectTab);
  inspectTabRef.current = inspectTab;
  const tweakArtboardIdRef = useRef(tweakArtboardId);
  tweakArtboardIdRef.current = tweakArtboardId;

  const confirmDiscardDirtyCode = useCallback((): boolean => {
    if (
      rightDrawerRef.current === 'artboard-inspect' &&
      inspectTabRef.current === 'code' &&
      codeDirtyRef.current
    ) {
      if (!window.confirm('Discard unsaved HTML edits in Code tab?')) {
        return false;
      }
      codeDirtyRef.current = false;
      setCodeDirty(false);
      setPreviewHtmlByArtboardId({});
    }
    return true;
  }, []);

  const guardedSetRightDrawer = useCallback(
    (action: RightDrawerKind | ((prev: RightDrawerKind) => RightDrawerKind)) => {
      const next = typeof action === 'function' ? action(rightDrawerRef.current) : action;
      if (
        rightDrawerRef.current === 'artboard-inspect' &&
        next !== 'artboard-inspect' &&
        !confirmDiscardDirtyCode()
      ) {
        return;
      }
      setRightDrawer(next);
    },
    [confirmDiscardDirtyCode],
  );

  const guardedSetInspectTab = useCallback(
    (action: ArtboardInspectTab | ((prev: ArtboardInspectTab) => ArtboardInspectTab)) => {
      const next = typeof action === 'function' ? action(inspectTabRef.current) : action;
      if (inspectTabRef.current === 'code' && next !== 'code' && !confirmDiscardDirtyCode()) {
        return;
      }
      setInspectTab(next);
    },
    [confirmDiscardDirtyCode],
  );

  const guardedSetTweakArtboardId = useCallback(
    (action: string | null | ((prev: string | null) => string | null)) => {
      const next = typeof action === 'function' ? action(tweakArtboardIdRef.current) : action;
      if (next !== tweakArtboardIdRef.current && !confirmDiscardDirtyCode()) {
        return;
      }
      setTweakArtboardId(next);
    },
    [confirmDiscardDirtyCode],
  );

  const guardedSelectBoard = useCallback(
    (boardId: string) => {
      if (boardId !== activeBoardIdRef.current && !confirmDiscardDirtyCode()) {
        return;
      }
      setActiveBoardId(boardId);
    },
    [activeBoardIdRef, confirmDiscardDirtyCode, setActiveBoardId],
  );

  const openHistoryDrawer = useCallback(() => {
    if (!confirmDiscardDirtyCode()) {
      return;
    }
    setInspectTab('versions');
    setRightDrawer('artboard-inspect');
  }, [confirmDiscardDirtyCode]);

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
    setCodeDirty(false);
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
    confirmDiscardDirtyCode,
    previewHtmlByArtboardId,
    codeDiscardNonce,
    guardedSelectBoard,
    openHistoryDrawer,
    handlePreviewHtmlChange,
    handleDiscardPreview,
    resetInspectDrawerOnBoardChange,
  };
}
