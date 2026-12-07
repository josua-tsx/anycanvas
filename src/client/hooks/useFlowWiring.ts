import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Artboard, Board, Flow, UpdateFlowInput } from '../../shared/types.js';
import type { FlowWiringState } from '../components/ArtboardFrame.js';
import * as api from '../lib/api.js';
import { type HistoryCommand, snapshotFlow } from '../lib/history.js';
import type { ToolMode } from '../lib/iframe-bridge.js';

export interface UseFlowWiringOptions {
  toolMode: ToolMode;
  activeBoardIdRef: MutableRefObject<string | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  flowsRef: MutableRefObject<Flow[]>;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setFlows: Dispatch<SetStateAction<Flow[]>>;
  setToolMode: Dispatch<SetStateAction<ToolMode>>;
  recordHistory: (cmd: HistoryCommand) => void;
  showToast: (text: string) => void;
}

export function useFlowWiring({
  toolMode,
  activeBoardIdRef,
  artboardsRef,
  flowsRef,
  setBoards,
  setFlows,
  setToolMode,
  recordHistory,
  showToast,
}: UseFlowWiringOptions) {
  const [flowWiringState, setFlowWiringState] = useState<FlowWiringState>({ kind: 'idle' });
  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(null);
  const [flowSelectorStatusById, setFlowSelectorStatusById] = useState<Record<string, boolean>>({});
  const flowWiringStateRef = useRef<FlowWiringState>(flowWiringState);
  flowWiringStateRef.current = flowWiringState;

  useEffect(() => {
    if (toolMode !== 'flow') {
      setFlowWiringState({ kind: 'idle' });
    }
  }, [toolMode]);

  const resetFlowUiState = useCallback(() => {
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
        setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
        showToast(nextStart ? 'Pinned Start Screen' : 'Cleared Start Screen');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to update Start Screen');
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
          showToast(err instanceof Error ? err.message : 'Could not update flow trigger');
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
          showToast(err instanceof Error ? err.message : 'Could not update flow trigger');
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
        });
      }
    },
    [recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleFlowTargetPick = useCallback(
    async (toArtboardId: string) => {
      const wiring = flowWiringStateRef.current;
      if (wiring.kind !== 'picking-target') {
        return;
      }
      if (toArtboardId === wiring.fromArtboardId) {
        setFlowWiringState({ kind: 'idle' });
        return;
      }
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        setFlowWiringState({ kind: 'idle' });
        return;
      }
      const toArt = artboardsRef.current.find((a) => a.id === toArtboardId);
      const label = wiring.suggestedLabel.trim() || toArt?.title || '';
      try {
        const created = await api.createFlow(boardId, {
          fromArtboardId: wiring.fromArtboardId,
          toArtboardId,
          triggerSelector: wiring.triggerSelector,
          triggerSnippet: wiring.triggerSnippet,
          label,
          transition: 'fade',
        });
        setFlows((prev) => [...prev, created]);
        recordHistory({
          type: 'flow-create',
          label: `Create flow to ${toArt?.title ?? 'screen'}`,
          flowId: created.id,
          snapshot: snapshotFlow(created),
        });
        setFlowWiringState({ kind: 'idle' });
        setSelectedFlowId(created.id);
      } catch (err) {
        setFlowWiringState({ kind: 'idle' });
        showToast(err instanceof Error ? err.message : 'Could not create flow');
      }
    },
    [recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: React state setters are stable
  const handleFlowEscape = useCallback(() => {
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
        showToast(err instanceof Error ? err.message : 'Could not update flow');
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
        recordHistory({
          type: 'flow-delete',
          label: 'Delete flow',
          flowId: existing.id,
          snapshot: snapshotFlow(existing),
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not delete flow');
      }
    },
    [recordHistory, showToast],
  );

  return {
    flowWiringState,
    setFlowWiringState,
    flowWiringStateRef,
    selectedFlowId,
    setSelectedFlowId,
    flowSelectorStatusById,
    resetFlowUiState,
    handleTogglePrototypeStart,
    handleFlowTriggerPicked,
    handleFlowHeaderClick,
    handleFlowTargetPick,
    handleFlowEscape,
    handleFlowSelectorStatus,
    handleUpdateFlow,
    handleDeleteFlow,
  };
}
