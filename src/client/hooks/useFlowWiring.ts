import {
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Artboard, Board, Flow, FlowTransition, UpdateFlowInput } from '../../shared/types.js';
import type { FlowWiringState } from '../components/ArtboardFrame.js';
import * as api from '../lib/api.js';
import { computeRubberBandPath } from '../lib/flow-geometry.js';
import { type HistoryCommand, snapshotFlow } from '../lib/history.js';
import type { ToolMode } from '../lib/iframe-bridge.js';
import { formatFlowToastText } from '../lib/toast-utils.js';
import { useBoardFlowStarts } from './useBoardFlowStarts.js';
import type { CameraState } from './useCamera.js';

export interface UseFlowWiringOptions {
  toolMode: ToolMode;
  activeBoardId: string | null;
  activeBoardIdRef: MutableRefObject<string | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  flowsRef: MutableRefObject<Flow[]>;
  cameraRef: MutableRefObject<CameraState>;
  canvasViewportRef: MutableRefObject<HTMLElement | null>;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setFlows: Dispatch<SetStateAction<Flow[]>>;
  setToolMode: Dispatch<SetStateAction<ToolMode>>;
  setSelectedArtboardIds?: Dispatch<SetStateAction<string[]>>;
  setWorkspaceMode?: Dispatch<SetStateAction<'design' | 'prototype'>>;
  fitArtboards?: (targets: Artboard[], animate?: boolean) => void;
  focusWorldPoint?: (
    worldX: number,
    worldY: number,
    zoom: number,
    opts?: { forcePan?: boolean },
  ) => void;
  readOnly?: boolean;
  recordHistory: (cmd: HistoryCommand) => number | undefined;
  showToast: (
    text: string,
    opts?: {
      actionLabel?: string;
      undoHistoryEntryId?: number;
      variant?: 'success' | 'info' | 'error';
    },
  ) => void;
}

export function useFlowWiring({
  toolMode,
  activeBoardId,
  activeBoardIdRef,
  artboardsRef,
  flowsRef,
  cameraRef,
  canvasViewportRef,
  setBoards,
  setFlows,
  setToolMode,
  setSelectedArtboardIds,
  setWorkspaceMode,
  fitArtboards,
  focusWorldPoint,
  readOnly = false,
  recordHistory,
  showToast,
}: UseFlowWiringOptions) {
  const boardFlowStarts = useBoardFlowStarts({
    activeBoardId,
    setBoards,
    showToast,
    readOnly,
  });
  const { setFlowStarts } = boardFlowStarts;
  const [flowWiringState, setFlowWiringState] = useState<FlowWiringState>({ kind: 'idle' });
  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(null);
  const [flowSelectorStatusById, setFlowSelectorStatusById] = useState<Record<string, boolean>>({});
  const flowWiringStateRef = useRef<FlowWiringState>(flowWiringState);
  flowWiringStateRef.current = flowWiringState;

  const rubberBandPathRef = useRef<SVGPathElement | null>(null);
  const rubberBandEndRef = useRef<SVGCircleElement | null>(null);
  const portDragCleanupRef = useRef<(() => void) | null>(null);
  const creatingFlowRef = useRef(false);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = canvasViewportRef.current?.getBoundingClientRect();
      const cam = cameraRef.current;
      const z = Math.max(cam.zoom, 0.1);
      return {
        x: (clientX - (rect?.left ?? 0) - cam.panX) / z,
        y: (clientY - (rect?.top ?? 0) - cam.panY) / z,
      };
    },
    [cameraRef, canvasViewportRef],
  );

  const updateRubberBandDom = useCallback(
    (startX: number, startY: number, endX: number, endY: number) => {
      if (rubberBandPathRef.current) {
        rubberBandPathRef.current.setAttribute(
          'd',
          computeRubberBandPath(startX, startY, endX, endY),
        );
      }
      if (rubberBandEndRef.current) {
        rubberBandEndRef.current.setAttribute('cx', endX.toFixed(1));
        rubberBandEndRef.current.setAttribute('cy', endY.toFixed(1));
      }
    },
    [],
  );

  useEffect(() => {
    if (toolMode !== 'flow') {
      portDragCleanupRef.current?.();
      setFlowWiringState({ kind: 'idle' });
    }
  }, [toolMode]);

  useEffect(() => {
    return () => {
      portDragCleanupRef.current?.();
    };
  }, []);

  // Cursor-following live rubber-band wire while in picking-target mode
  useEffect(() => {
    if (flowWiringState.kind !== 'picking-target') {
      return;
    }
    const { anchorX, anchorY } = flowWiringState;
    updateRubberBandDom(anchorX, anchorY, anchorX, anchorY);
    const onPointerMove = (e: PointerEvent) => {
      const world = clientToWorld(e.clientX, e.clientY);
      updateRubberBandDom(anchorX, anchorY, world.x, world.y);
    };
    window.addEventListener('pointermove', onPointerMove);
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, [clientToWorld, flowWiringState, updateRubberBandDom]);

  const resetFlowUiState = useCallback(() => {
    portDragCleanupRef.current?.();
    setFlowWiringState({ kind: 'idle' });
    setSelectedFlowId(null);
    setFlowSelectorStatusById({});
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleTogglePrototypeStart = useCallback(
    async (artboardId: string, nextStart: boolean) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        return;
      }
      try {
        const updated = await api.updateBoard(boardId, {
          prototypeStartArtboardId: nextStart ? artboardId : null,
        });
        if (!updated || !('prototypeStartArtboardId' in updated)) {
          showToast('Local server may be outdated. Restart AnyCanvas', { variant: 'error' });
          return;
        }
        setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        if (setFlowStarts) {
          void api
            .listBoardFlowStarts(boardId)
            .then((nextStarts) => {
              if (activeBoardIdRef.current === boardId) {
                setFlowStarts(nextStarts);
              }
            })
            .catch(() => {});
        }
        showToast(nextStart ? 'Pinned Start Screen' : 'Cleared Start Screen');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to update Start Screen', {
          variant: 'error',
        });
      }
    },
    [showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleFlowTriggerPicked = useCallback(
    async (pick: {
      artboardId: string;
      selector: string;
      elementSnippet: string;
      suggestedLabel: string;
      anchorX: number;
      anchorY: number;
    }) => {
      const wiring = flowWiringStateRef.current;
      if (wiring.kind === 'repicking-trigger') {
        if (pick.artboardId !== wiring.fromArtboardId) {
          return;
        }
        const existing = flowsRef.current.find((f) => f.id === wiring.flowId);
        if (!existing) {
          setFlowWiringState({ kind: 'idle' });
          return;
        }
        try {
          const updated = await api.updateFlow(existing.id, {
            triggerSelector: pick.selector,
            triggerSnippet: pick.elementSnippet || null,
            ...(existing.label.trim().length === 0 && pick.suggestedLabel
              ? { label: pick.suggestedLabel }
              : {}),
          });
          setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
          recordHistory({
            type: 'flow-update',
            label: 'Re-pick flow trigger',
            flowId: updated.id,
            before: snapshotFlow(existing),
            after: snapshotFlow(updated),
          });
          setFlowWiringState({ kind: 'idle' });
          setSelectedFlowId(updated.id);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not update flow trigger', {
            variant: 'error',
          });
        }
        return;
      }

      if (wiring.kind === 'idle') {
        setSelectedFlowId(null);
        setFlowWiringState({
          kind: 'picking-target',
          fromArtboardId: pick.artboardId,
          triggerSelector: pick.selector,
          triggerSnippet: pick.elementSnippet || null,
          suggestedLabel: pick.suggestedLabel,
          anchorX: pick.anchorX,
          anchorY: pick.anchorY,
        });
      }
    },
    [recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleFlowHeaderClick = useCallback(
    async (artboard: Artboard) => {
      const wiring = flowWiringStateRef.current;
      if (wiring.kind === 'repicking-trigger') {
        if (artboard.id !== wiring.fromArtboardId) {
          return;
        }
        const existing = flowsRef.current.find((f) => f.id === wiring.flowId);
        if (!existing) {
          setFlowWiringState({ kind: 'idle' });
          return;
        }
        try {
          const updated = await api.updateFlow(existing.id, {
            triggerSelector: null,
            triggerSnippet: null,
          });
          setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
          recordHistory({
            type: 'flow-update',
            label: 'Switch flow to screen-level',
            flowId: updated.id,
            before: snapshotFlow(existing),
            after: snapshotFlow(updated),
          });
          setFlowWiringState({ kind: 'idle' });
          setSelectedFlowId(updated.id);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not update flow trigger', {
            variant: 'error',
          });
        }
        return;
      }
      if (wiring.kind === 'idle') {
        setSelectedFlowId(null);
        setFlowWiringState({
          kind: 'picking-target',
          fromArtboardId: artboard.id,
          triggerSelector: null,
          triggerSnippet: null,
          suggestedLabel: '',
          anchorX: artboard.x + artboard.width / 2,
          anchorY: artboard.y,
        });
      }
    },
    [recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleFlowPortPointerDown = useCallback(
    (
      artboard: Artboard,
      _edge: 'top' | 'right' | 'bottom' | 'left',
      event: ReactPointerEvent<HTMLButtonElement>,
    ) => {
      portDragCleanupRef.current?.();
      const portRect = event.currentTarget.getBoundingClientRect();
      const startWorld = clientToWorld(
        portRect.left + portRect.width / 2,
        portRect.top + portRect.height / 2,
      );
      const startClientX = event.clientX;
      const startClientY = event.clientY;
      let didDrag = false;

      setSelectedFlowId(null);
      setFlowWiringState({
        kind: 'dragging-port',
        fromArtboardId: artboard.id,
        startX: startWorld.x,
        startY: startWorld.y,
      });
      document.body.classList.add('oc-dragging');
      window.requestAnimationFrame(() => {
        updateRubberBandDom(startWorld.x, startWorld.y, startWorld.x, startWorld.y);
      });

      const onPointerMove = (e: PointerEvent) => {
        if (Math.hypot(e.clientX - startClientX, e.clientY - startClientY) >= 6) {
          didDrag = true;
        }
        const cur = clientToWorld(e.clientX, e.clientY);
        updateRubberBandDom(startWorld.x, startWorld.y, cur.x, cur.y);
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        document.body.classList.remove('oc-dragging');
        if (portDragCleanupRef.current === cleanup) {
          portDragCleanupRef.current = null;
        }
      };

      const onPointerCancel = () => {
        cleanup();
        setFlowWiringState({ kind: 'idle' });
      };

      const onPointerUp = async (e: PointerEvent) => {
        cleanup();
        if (!didDrag) {
          setFlowWiringState({
            kind: 'picking-target',
            fromArtboardId: artboard.id,
            triggerSelector: null,
            triggerSnippet: null,
            suggestedLabel: '',
            anchorX: startWorld.x,
            anchorY: startWorld.y,
          });
          return;
        }

        const hitEl = document.elementFromPoint(e.clientX, e.clientY);
        let toId = hitEl?.closest('[data-artboard-id]')?.getAttribute('data-artboard-id') ?? null;

        if (!toId) {
          const dropWorld = clientToWorld(e.clientX, e.clientY);
          const fallbackTarget = artboardsRef.current.find(
            (a) =>
              dropWorld.x >= a.x &&
              dropWorld.x <= a.x + a.width &&
              dropWorld.y >= a.y &&
              dropWorld.y <= a.y + a.height,
          );
          toId = fallbackTarget?.id ?? null;
        }

        setFlowWiringState({ kind: 'idle' });

        if (!toId || toId === artboard.id) {
          return;
        }

        const boardId = activeBoardIdRef.current;
        const toArt = artboardsRef.current.find((a) => a.id === toId);
        if (!boardId || !toArt || creatingFlowRef.current) {
          return;
        }

        creatingFlowRef.current = true;
        try {
          const created = await api.createFlow(boardId, {
            fromArtboardId: artboard.id,
            toArtboardId: toId,
            triggerSelector: null,
            triggerSnippet: null,
            label: toArt.title,
            transition: 'fade',
          });
          setFlows((prev) => (prev.some((f) => f.id === created.id) ? prev : [...prev, created]));
          const entryId = recordHistory({
            type: 'flow-create',
            label: `Connect ${artboard.title} → ${toArt.title}`,
            flowId: created.id,
            snapshot: snapshotFlow(created),
          });
          showToast(formatFlowToastText(artboard.title, toArt.title), {
            actionLabel: 'Undo',
            undoHistoryEntryId: entryId,
          });
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Could not create flow', {
            variant: 'error',
          });
        } finally {
          creatingFlowRef.current = false;
        }
      };

      portDragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    },
    [clientToWorld, recordHistory, showToast, updateRubberBandDom],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleFlowTargetPick = useCallback(
    async (toArtboardId: string) => {
      const wiring = flowWiringStateRef.current;
      if (wiring.kind !== 'picking-target') {
        return;
      }
      setFlowWiringState({ kind: 'idle' });
      if (toArtboardId === wiring.fromArtboardId) {
        return;
      }
      const boardId = activeBoardIdRef.current;
      if (!boardId || creatingFlowRef.current) {
        return;
      }
      const fromArt = artboardsRef.current.find((a) => a.id === wiring.fromArtboardId);
      const toArt = artboardsRef.current.find((a) => a.id === toArtboardId);
      const label = wiring.suggestedLabel.trim() || toArt?.title || '';
      creatingFlowRef.current = true;
      try {
        const created = await api.createFlow(boardId, {
          fromArtboardId: wiring.fromArtboardId,
          toArtboardId,
          triggerSelector: wiring.triggerSelector,
          triggerSnippet: wiring.triggerSnippet,
          label,
          transition: 'fade',
        });
        setFlows((prev) => (prev.some((f) => f.id === created.id) ? prev : [...prev, created]));
        const entryId = recordHistory({
          type: 'flow-create',
          label: `Create flow to ${toArt?.title ?? 'screen'}`,
          flowId: created.id,
          snapshot: snapshotFlow(created),
        });
        setSelectedFlowId(created.id);
        showToast(formatFlowToastText(fromArt?.title ?? 'Screen', toArt?.title ?? 'Screen'), {
          actionLabel: 'Undo',
          undoHistoryEntryId: entryId,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not create flow', {
          variant: 'error',
        });
      } finally {
        creatingFlowRef.current = false;
      }
    },
    [recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleCreateFlowFromDrawer = useCallback(
    async (input: {
      fromArtboardId: string;
      toArtboardId: string;
      label: string;
      transition: FlowTransition;
    }): Promise<Flow | null> => {
      const boardId = activeBoardIdRef.current;
      if (!boardId || creatingFlowRef.current) {
        return null;
      }
      creatingFlowRef.current = true;
      try {
        const created = await api.createFlow(boardId, {
          fromArtboardId: input.fromArtboardId,
          toArtboardId: input.toArtboardId,
          triggerSelector: null,
          triggerSnippet: null,
          label: input.label,
          transition: input.transition,
        });
        setFlows((prev) => (prev.some((f) => f.id === created.id) ? prev : [...prev, created]));
        const fromArt = artboardsRef.current.find((a) => a.id === input.fromArtboardId);
        const toArt = artboardsRef.current.find((a) => a.id === input.toArtboardId);
        const entryId = recordHistory({
          type: 'flow-create',
          label: `Connect ${fromArt?.title ?? 'Screen'} → ${toArt?.title ?? 'Screen'}`,
          flowId: created.id,
          snapshot: snapshotFlow(created),
        });
        showToast(formatFlowToastText(fromArt?.title ?? 'Screen', toArt?.title ?? 'Screen'), {
          actionLabel: 'Undo',
          undoHistoryEntryId: entryId,
        });
        return created;
      } finally {
        creatingFlowRef.current = false;
      }
    },
    [recordHistory, showToast],
  );

  const handleFlowNonInteractiveClick = useCallback(() => {
    showToast('Click any button, link, or card to wire, or ⇧ Shift + Click for whole-screen link');
  }, [showToast]);

  const handleFlowScreenPicked = useCallback(
    (pick: { artboardId: string; anchorX: number; anchorY: number }) => {
      setSelectedFlowId(null);
      setFlowWiringState({
        kind: 'picking-target',
        fromArtboardId: pick.artboardId,
        triggerSelector: null,
        triggerSnippet: null,
        suggestedLabel: '',
        anchorX: pick.anchorX,
        anchorY: pick.anchorY,
      });
    },
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const handleFlowEscape = useCallback(() => {
    if (portDragCleanupRef.current) {
      portDragCleanupRef.current();
    }
    if (flowWiringStateRef.current.kind !== 'idle') {
      setFlowWiringState({ kind: 'idle' });
    } else {
      setToolMode('select');
    }
  }, []);

  const handleFlowSelectorStatus = useCallback(
    (_artboardId: string, statusByFlowId: Record<string, boolean>) => {
      setFlowSelectorStatusById((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [id, ok] of Object.entries(statusByFlowId)) {
          if (next[id] !== ok) {
            next[id] = ok;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleUpdateFlow = useCallback(
    async (flowId: string, patch: UpdateFlowInput) => {
      const existing = flowsRef.current.find((f) => f.id === flowId);
      if (!existing) {
        return;
      }
      try {
        const updated = await api.updateFlow(flowId, patch);
        setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
        recordHistory({
          type: 'flow-update',
          label: 'Update flow',
          flowId: updated.id,
          before: snapshotFlow(existing),
          after: snapshotFlow(updated),
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update flow', {
          variant: 'error',
        });
      }
    },
    [recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleDeleteFlow = useCallback(
    async (flowId: string) => {
      const existing = flowsRef.current.find((f) => f.id === flowId);
      if (!existing) {
        return;
      }
      try {
        await api.deleteFlow(flowId);
        setFlows((prev) => prev.filter((f) => f.id !== flowId));
        setSelectedFlowId((curr) => (curr === flowId ? null : curr));
        const entryId = recordHistory({
          type: 'flow-delete',
          label: 'Delete flow',
          flowId: existing.id,
          snapshot: snapshotFlow(existing),
        });
        showToast(`Deleted ${existing.label || 'flow'}`, {
          actionLabel: 'Undo',
          undoHistoryEntryId: entryId,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not delete flow', {
          variant: 'error',
        });
      }
    },
    [recordHistory, showToast],
  );

  const handleJumpToFlow = useCallback(
    (flow: Flow) => {
      const pair = artboardsRef.current.filter(
        (a) => a.id === flow.fromArtboardId || a.id === flow.toArtboardId,
      );
      if (pair.length > 0) fitArtboards?.(pair, true);
      setSelectedFlowId(flow.id);
    },
    [artboardsRef, fitArtboards],
  );

  const handleWireFlowsFromPrototype = useCallback(
    (artId: string) => {
      setWorkspaceMode?.('design');
      setToolMode('flow');
      setSelectedArtboardIds?.([artId]);
      const target = artboardsRef.current.find((a) => a.id === artId);
      if (target) {
        focusWorldPoint?.(target.x + target.width / 2, target.y + target.height / 2, 1.0, {
          forcePan: true,
        });
      }
    },
    [artboardsRef, focusWorldPoint, setSelectedArtboardIds, setToolMode, setWorkspaceMode],
  );

  return {
    flowWiringState,
    setFlowWiringState,
    flowWiringStateRef,
    selectedFlowId,
    setSelectedFlowId,
    flowSelectorStatusById,
    rubberBandPathRef,
    rubberBandEndRef,
    resetFlowUiState,
    handleTogglePrototypeStart,
    handleFlowTriggerPicked,
    handleFlowScreenPicked,
    handleFlowHeaderClick,
    handleFlowPortPointerDown,
    handleFlowTargetPick,
    handleCreateFlowFromDrawer,
    handleFlowNonInteractiveClick,
    handleFlowEscape,
    handleFlowSelectorStatus,
    handleUpdateFlow,
    handleDeleteFlow,
    handleJumpToFlow,
    handleWireFlowsFromPrototype,
    flowStartsControl: boardFlowStarts.control,
    setFlowStarts: boardFlowStarts.setFlowStarts,
  };
}
