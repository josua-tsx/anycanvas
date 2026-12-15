import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
  useState,
} from 'react';
import type { ArtboardInspectTab } from '../components/CanvasRightDrawers.js';
import type { RightDrawerKind } from '../lib/canvas-menus.js';
import { type InspectDiscardIntent, requiresInspectDiscardGuard } from '../lib/inspect-guard.js';

export interface UseInspectDrawerStateOptions {
  activeBoardIdRef: MutableRefObject<string | null>;
  setActiveBoardId: Dispatch<SetStateAction<string | null>>;
  setRuntimeErrors: Dispatch<SetStateAction<Record<string, string>>>;
  onBoardSwitched?: (boardId: string) => void;
}

export function useInspectDrawerState({
  activeBoardIdRef,
  setActiveBoardId,
  onBoardSwitched,
}: UseInspectDrawerStateOptions) {
  const onBoardSwitchedRef = useRef(onBoardSwitched);
  onBoardSwitchedRef.current = onBoardSwitched;
  const [rightDrawer, setRightDrawer] = useState<RightDrawerKind>(null);
  const [inspectTab, setInspectTab] = useState<ArtboardInspectTab>('tweaks');
  const [tweakArtboardId, setTweakArtboardId] = useState<string | null>(null);
  const [tweaksDirty, setTweaksDirty] = useState(false);
  const [tweakDiscardNonce, setTweakDiscardNonce] = useState(0);
  const [pendingDiscardIntent, setPendingDiscardIntent] = useState<InspectDiscardIntent | null>(
    null,
  );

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
        onBoardSwitchedRef.current?.(intent.boardId);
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
    tweaksDirtyRef.current = false;
    setTweaksDirty(false);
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
    (boardId: string): boolean => {
      if (boardId !== activeBoardIdRef.current) {
        return tryTransition({ kind: 'switch-board', boardId });
      }
      setActiveBoardId(boardId);
      onBoardSwitchedRef.current?.(boardId);
      return true;
    },
    [activeBoardIdRef, setActiveBoardId, tryTransition],
  );

  const guardInspectBeforeModeChange = useCallback((): boolean => {
    return tryTransition({ kind: 'close' });
  }, [tryTransition]);

  const resetInspectDrawerOnBoardChange = useCallback(() => {
    tweaksDirtyRef.current = false;
    setTweaksDirty(false);
    setPendingDiscardIntent(null);
    setRightDrawer(null);
  }, []);

  return {
    rightDrawer,
    setRightDrawer: guardedSetRightDrawer,
    inspectTab,
    setInspectTab: guardedSetInspectTab,
    tweakArtboardId,
    setTweakArtboardId: guardedSetTweakArtboardId,
    inspectGuardProps: {
      tweakDiscardNonce,
      onTweaksDirtyChange: setTweaksDirty,
      pendingDiscardIntent,
      onKeepEditing: keepEditing,
      onConfirmDiscard: confirmDiscard,
    },
    guardedSelectBoard,
    guardInspectBeforeModeChange,
    resetInspectDrawerOnBoardChange,
  };
}
