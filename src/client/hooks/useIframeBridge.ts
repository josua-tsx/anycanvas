import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Artboard, Comment, Flow } from '../../shared/types.js';
import type { PendingCommentPick } from '../components/CommentsPanel.js';
import * as api from '../lib/api.js';
import type { HistoryCommand } from '../lib/history.js';
import {
  type IframeBridgeEvent,
  postToIframe,
  type ResolvedPinPosition,
  type ToolMode,
} from '../lib/iframe-bridge.js';
import type { CameraState } from './useCamera.js';

export interface UseIframeBridgeOptions {
  iframeRefs: MutableRefObject<Map<string, HTMLIFrameElement>>;
  pendingPngRequestsRef: MutableRefObject<
    Map<string, (result: { dataUrl?: string; error?: string }) => void>
  >;
  cameraRef: MutableRefObject<CameraState>;
  canvasViewportRef: MutableRefObject<HTMLElement | null>;
  zoomRef: MutableRefObject<number>;
  toolModeRef: MutableRefObject<ToolMode>;
  commentsRef: MutableRefObject<Comment[]>;
  artboardsRef: MutableRefObject<Artboard[]>;
  flowsRef: MutableRefObject<Flow[]>;
  activeBoardIdRef: MutableRefObject<string | null>;
  globalPlayAnimationsRef: MutableRefObject<boolean>;
  playingAnimationIdsRef: MutableRefObject<string[]>;
  toolMode: ToolMode;
  comments: Comment[];
  artboards: Artboard[];
  flows: Flow[];
  globalPlayAnimations: boolean;
  playingAnimationIds: string[];
  scheduleWheelFlush: (
    panDx: number,
    panDy: number,
    zoomFactor: number,
    clientX: number,
    clientY: number,
  ) => void;
  markLocalMutation: (artboardId: string) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  loadArtboards: (boardId: string | null) => Promise<unknown>;
  setIsSpacePressed: Dispatch<SetStateAction<boolean>>;
  setRuntimeErrors: Dispatch<SetStateAction<Record<string, string>>>;
  setPendingCommentPick: Dispatch<SetStateAction<PendingCommentPick | null>>;
  setInlineEditWarning: Dispatch<SetStateAction<string | null>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setPinPositionsByArtboard: Dispatch<SetStateAction<Record<string, ResolvedPinPosition[]>>>;
  onFlowTriggerPicked?: (pick: {
    artboardId: string;
    selector: string;
    elementSnippet: string;
    suggestedLabel: string;
    anchorX: number;
    anchorY: number;
  }) => void;
  onFlowScreenPicked?: (pick: { artboardId: string; anchorX: number; anchorY: number }) => void;
  onFlowNonInteractiveClick?: () => void;
  onFlowEscape?: () => void;
  onFlowSelectorStatus?: (artboardId: string, statusByFlowId: Record<string, boolean>) => void;
  onCommentPickFocus?: (artboard: Artboard, worldX: number, worldY: number) => Promise<boolean>;
  onCommentEscape?: () => void;
}

export interface IframeSyncSignature {
  mode: ToolMode;
  animating: boolean;
  pinsKey: string;
  flowsKey: string;
}

export interface IframeSyncPayload {
  mode: ToolMode;
  animating: boolean;
  pins: Array<{
    id: string;
    selector: string;
    xPct: number;
    yPct: number;
    wPct: number | null;
    hPct: number | null;
  }>;
  flows: Array<{ id: string; triggerSelector: string | null }>;
}

export function syncIframeStateWithSignature(
  artboardId: string,
  win: Window,
  signatures: Map<string, IframeSyncSignature>,
  payload: IframeSyncPayload,
  force = false,
): void {
  const pinsKey = JSON.stringify(payload.pins);
  const flowsKey = JSON.stringify(payload.flows);
  const prev = force ? undefined : signatures.get(artboardId);

  if (!prev || prev.mode !== payload.mode) {
    postToIframe(win, { type: 'oc:set-mode', mode: payload.mode });
  }
  if (!prev || prev.animating !== payload.animating) {
    postToIframe(win, { type: 'oc:set-animations', playing: payload.animating });
  }
  if (!prev || prev.pinsKey !== pinsKey) {
    postToIframe(win, { type: 'oc:resolve-pins', pins: payload.pins });
  }
  if (!prev || prev.flowsKey !== flowsKey) {
    postToIframe(win, { type: 'oc:check-flow-selectors', flows: payload.flows });
  }

  signatures.set(artboardId, {
    mode: payload.mode,
    animating: payload.animating,
    pinsKey,
    flowsKey,
  });
}

export interface ArtboardContentHeight {
  scrollHeight: number;
  viewportHeight: number;
}

export function useIframeBridge(options: UseIframeBridgeOptions) {
  const {
    iframeRefs,
    pendingPngRequestsRef,
    cameraRef,
    canvasViewportRef,
    zoomRef,
    toolModeRef,
    commentsRef,
    artboardsRef,
    flowsRef,
    activeBoardIdRef,
    globalPlayAnimationsRef,
    playingAnimationIdsRef,
    toolMode,
    comments,
    artboards,
    flows,
    globalPlayAnimations,
    playingAnimationIds,
    scheduleWheelFlush,
    markLocalMutation,
    recordHistory,
    loadArtboards,
    setIsSpacePressed,
    setRuntimeErrors,
    setPendingCommentPick,
    setInlineEditWarning,
    setArtboards,
    setPinPositionsByArtboard,
    onFlowTriggerPicked,
    onFlowScreenPicked,
    onFlowNonInteractiveClick,
    onFlowEscape,
    onFlowSelectorStatus,
    onCommentPickFocus,
    onCommentEscape,
  } = options;

  const lastSyncSignatureRef = useRef<Map<string, IframeSyncSignature>>(new Map());
  const [contentHeightByArtboard, setContentHeightByArtboard] = useState<
    Record<string, ArtboardContentHeight>
  >({});

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable React RefObjects passed from App
  const isArtboardAnimating = useCallback((artboardId: string): boolean => {
    return (
      globalPlayAnimationsRef.current ||
      toolModeRef.current === 'interact' ||
      playingAnimationIdsRef.current.includes(artboardId)
    );
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable React RefObjects passed from App
  const syncIframeState = useCallback(
    (artboardId: string, iframeEl: HTMLIFrameElement, force = false) => {
      const win = iframeEl.contentWindow;
      if (!win) {
        return;
      }
      const pins = commentsRef.current
        .filter((c) => c.artboardId === artboardId && c.status === 'open')
        .map((c) => ({
          id: c.id,
          selector: c.selector,
          xPct: c.xPct,
          yPct: c.yPct,
          wPct: c.wPct,
          hPct: c.hPct,
        }));
      const outgoingFlows = flowsRef.current
        .filter((f) => f.fromArtboardId === artboardId && f.triggerSelector !== null)
        .map((f) => ({ id: f.id, triggerSelector: f.triggerSelector }));

      syncIframeStateWithSignature(
        artboardId,
        win,
        lastSyncSignatureRef.current,
        {
          mode: toolModeRef.current,
          animating: isArtboardAnimating(artboardId),
          pins,
          flows: outgoingFlows,
        },
        force,
      );
    },
    [isArtboardAnimating],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: iframeRefs is a stable Map ref from App
  useLayoutEffect(() => {
    for (const [artboardId, iframeEl] of iframeRefs.current) {
      syncIframeState(artboardId, iframeEl);
    }
  }, [toolMode, syncIframeState]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-sync iframes whenever mode, comments, artboards, flows, or animation state changes
  useEffect(() => {
    for (const [artboardId, iframeEl] of iframeRefs.current) {
      syncIframeState(artboardId, iframeEl);
    }
  }, [
    toolMode,
    comments,
    artboards,
    flows,
    globalPlayAnimations,
    playingAnimationIds,
    syncIframeState,
  ]);

  // Verified postMessage handler for sandboxed iframes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable across renders
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as Partial<IframeBridgeEvent> | null;
      if (!msg || typeof msg !== 'object' || typeof msg.artboardId !== 'string') {
        return;
      }
      const expectedIframe = iframeRefs.current.get(msg.artboardId);
      if (!expectedIframe || event.source !== expectedIframe.contentWindow) {
        return;
      }
      if (msg.type === 'oc:ready') {
        lastSyncSignatureRef.current.delete(msg.artboardId);
        syncIframeState(msg.artboardId, expectedIframe, true);
        return;
      }
      if (msg.type === 'oc:space-key' && typeof msg.pressed === 'boolean') {
        setIsSpacePressed(msg.pressed);
        document.body.classList.toggle('oc-space-pan', msg.pressed);
        return;
      }
      if (msg.type === 'oc:export-png-result' && typeof msg.requestId === 'string') {
        const resolver = pendingPngRequestsRef.current.get(msg.requestId);
        if (resolver) {
          pendingPngRequestsRef.current.delete(msg.requestId);
          resolver({
            dataUrl: typeof msg.dataUrl === 'string' ? msg.dataUrl : undefined,
            error: typeof msg.error === 'string' ? msg.error : undefined,
          });
        }
        return;
      }
      if (
        msg.type === 'oc:wheel-zoom' &&
        typeof msg.deltaY === 'number' &&
        typeof msg.clientX === 'number' &&
        typeof msg.clientY === 'number'
      ) {
        const iframeRect = expectedIframe.getBoundingClientRect();
        const parentClientX = iframeRect.left + msg.clientX * zoomRef.current;
        const parentClientY = iframeRect.top + msg.clientY * zoomRef.current;
        const deltaMode = typeof msg.deltaMode === 'number' ? msg.deltaMode : 0;
        const deltaPx =
          deltaMode === 1 ? msg.deltaY * 16 : deltaMode === 2 ? msg.deltaY * 100 : msg.deltaY;
        const clamped = Math.max(-100, Math.min(100, deltaPx));
        const sensitivity = deltaMode === 0 ? 0.007 : 0.0045;
        const factor = Math.exp(-clamped * sensitivity);
        scheduleWheelFlush(0, 0, factor, parentClientX, parentClientY);
        return;
      }
      if (msg.type === 'oc:runtime-error' && typeof msg.message === 'string') {
        setRuntimeErrors((prev) => ({
          ...prev,
          [msg.artboardId!]: msg.message!,
        }));
        return;
      }
      if (msg.type === 'oc:comment-escape') {
        onCommentEscape?.();
        return;
      }
      if (
        msg.type === 'oc:element-picked' &&
        toolModeRef.current === 'comment' &&
        typeof msg.selector === 'string' &&
        typeof msg.xPct === 'number' &&
        typeof msg.yPct === 'number'
      ) {
        const art = artboardsRef.current.find((a) => a.id === msg.artboardId);
        if (!art) {
          return;
        }
        const pick: PendingCommentPick = {
          artboardId: msg.artboardId,
          artboardTitle: art.title,
          selector: msg.selector,
          elementSnippet: typeof msg.elementSnippet === 'string' ? msg.elementSnippet : '',
          xPct: msg.xPct,
          yPct: msg.yPct,
          wPct: null,
          hPct: null,
        };
        const worldX = art.x + (msg.xPct / 100) * art.width;
        const worldY = art.y + (msg.yPct / 100) * art.height;
        if (onCommentPickFocus) {
          void onCommentPickFocus(art, worldX, worldY).then((ok) => {
            if (ok && artboardsRef.current.some((a) => a.id === art.id)) {
              setPendingCommentPick(pick);
            }
          });
        } else {
          setPendingCommentPick(pick);
        }
        return;
      }
      if (
        msg.type === 'oc:inline-text-commit' &&
        toolModeRef.current === 'edit' &&
        typeof msg.oldText === 'string' &&
        typeof msg.newText === 'string'
      ) {
        const artboardId = msg.artboardId;
        const beforeArt = artboardsRef.current.find((a) => a.id === artboardId);
        markLocalMutation(artboardId);
        void api
          .applyInlineTextPatch(artboardId, {
            selector: typeof msg.selector === 'string' ? msg.selector : undefined,
            nodePath: Array.isArray(msg.nodePath) ? msg.nodePath : undefined,
            oldText: msg.oldText,
            newText: msg.newText,
          })
          .then((updated) => {
            setInlineEditWarning(null);
            setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            if (beforeArt) {
              recordHistory({
                type: 'version',
                label: `Edit text on ${updated.title}`,
                artboardId,
                beforeVersionId: beforeArt.currentVersionId,
                afterVersionId: updated.currentVersionId,
              });
            }
          })
          .catch((err) => {
            setInlineEditWarning(
              err instanceof Error
                ? err.message
                : 'Cannot edit dynamically generated element in source HTML.',
            );
            if (activeBoardIdRef.current) {
              void loadArtboards(activeBoardIdRef.current);
            }
          });
        return;
      }
      if (
        msg.type === 'oc:flow-trigger-picked' &&
        toolModeRef.current === 'flow' &&
        typeof msg.selector === 'string'
      ) {
        const iframeRect = expectedIframe.getBoundingClientRect();
        const viewportRect = canvasViewportRef.current?.getBoundingClientRect();
        const z = Math.max(zoomRef.current, 0.1);
        const cam = cameraRef.current;
        const localX =
          typeof msg.clientX === 'number' ? msg.clientX : expectedIframe.clientWidth / 2;
        const localY =
          typeof msg.clientY === 'number' ? msg.clientY : expectedIframe.clientHeight / 2;
        const screenX = iframeRect.left + localX * z;
        const screenY = iframeRect.top + localY * z;
        const anchorX = (screenX - (viewportRect?.left ?? 0) - cam.panX) / z;
        const anchorY = (screenY - (viewportRect?.top ?? 0) - cam.panY) / z;
        onFlowTriggerPicked?.({
          artboardId: msg.artboardId,
          selector: msg.selector,
          elementSnippet: typeof msg.elementSnippet === 'string' ? msg.elementSnippet : '',
          suggestedLabel: typeof msg.suggestedLabel === 'string' ? msg.suggestedLabel : '',
          anchorX,
          anchorY,
        });
        return;
      }
      if (msg.type === 'oc:flow-screen-picked' && toolModeRef.current === 'flow') {
        const iframeRect = expectedIframe.getBoundingClientRect();
        const viewportRect = canvasViewportRef.current?.getBoundingClientRect();
        const z = Math.max(zoomRef.current, 0.1);
        const cam = cameraRef.current;
        const localX =
          typeof msg.clientX === 'number' ? msg.clientX : expectedIframe.clientWidth / 2;
        const localY =
          typeof msg.clientY === 'number' ? msg.clientY : expectedIframe.clientHeight / 2;
        const screenX = iframeRect.left + localX * z;
        const screenY = iframeRect.top + localY * z;
        const anchorX = (screenX - (viewportRect?.left ?? 0) - cam.panX) / z;
        const anchorY = (screenY - (viewportRect?.top ?? 0) - cam.panY) / z;
        onFlowScreenPicked?.({
          artboardId: msg.artboardId,
          anchorX,
          anchorY,
        });
        return;
      }
      if (msg.type === 'oc:flow-non-interactive-click' && toolModeRef.current === 'flow') {
        onFlowNonInteractiveClick?.();
        return;
      }
      if (msg.type === 'oc:flow-escape' && toolModeRef.current === 'flow') {
        onFlowEscape?.();
        return;
      }
      if (
        msg.type === 'oc:flow-selector-status' &&
        msg.statusByFlowId &&
        typeof msg.statusByFlowId === 'object'
      ) {
        onFlowSelectorStatus?.(msg.artboardId, msg.statusByFlowId);
        return;
      }
      if (msg.type === 'oc:pin-positions' && Array.isArray(msg.positions)) {
        const artboardId = msg.artboardId;
        const positions = msg.positions;
        setPinPositionsByArtboard((prev) => ({
          ...prev,
          [artboardId]: positions,
        }));
        return;
      }
      if (
        msg.type === 'oc:content-height' &&
        typeof msg.scrollHeight === 'number' &&
        Number.isFinite(msg.scrollHeight) &&
        typeof msg.viewportHeight === 'number' &&
        Number.isFinite(msg.viewportHeight)
      ) {
        const artboardId = msg.artboardId;
        const nextScrollHeight = Math.ceil(msg.scrollHeight);
        const nextViewportHeight = Math.round(msg.viewportHeight);
        setContentHeightByArtboard((prev) => {
          const existing = prev[artboardId];
          if (
            existing &&
            existing.scrollHeight === nextScrollHeight &&
            existing.viewportHeight === nextViewportHeight
          ) {
            return prev;
          }
          return {
            ...prev,
            [artboardId]: {
              scrollHeight: nextScrollHeight,
              viewportHeight: nextViewportHeight,
            },
          };
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadArtboards, markLocalMutation, recordHistory, scheduleWheelFlush, syncIframeState]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: iframeRefs is a stable React RefObject
  const registerIframe = useCallback((artboardId: string, el: HTMLIFrameElement | null) => {
    if (el) {
      iframeRefs.current.set(artboardId, el);
    } else {
      iframeRefs.current.delete(artboardId);
      lastSyncSignatureRef.current.delete(artboardId);
      setContentHeightByArtboard((prev) => {
        if (!(artboardId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[artboardId];
        return next;
      });
    }
  }, []);

  return {
    isArtboardAnimating,
    syncIframeState,
    registerIframe,
    contentHeightByArtboard,
  };
}
