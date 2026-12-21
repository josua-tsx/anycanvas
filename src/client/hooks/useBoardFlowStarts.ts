import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Board, BoardFlowStart } from '../../shared/types.js';
import * as api from '../lib/api.js';

export interface BoardFlowStartsControl {
  flowStarts: BoardFlowStart[];
  onCreateFlowStart: (artboardId: string, name?: string) => Promise<BoardFlowStart | null>;
  onRenameFlowStart: (flowStartId: string, name: string) => Promise<BoardFlowStart | null>;
  onDeleteFlowStart: (flowStartId: string) => Promise<void>;
}

export interface UseBoardFlowStartsOptions {
  activeBoardId: string | null;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  showToast: (text: string, opts?: { variant?: 'success' | 'info' | 'error' }) => void;
  readOnly?: boolean;
}

export function useBoardFlowStarts({
  activeBoardId,
  setBoards,
  showToast,
  readOnly = false,
}: UseBoardFlowStartsOptions) {
  const [flowStarts, setFlowStarts] = useState<BoardFlowStart[]>([]);
  const activeBoardIdRef = useRef<string | null>(activeBoardId);
  activeBoardIdRef.current = activeBoardId;
  const flowStartsRef = useRef<BoardFlowStart[]>(flowStarts);
  flowStartsRef.current = flowStarts;

  useEffect(() => {
    void activeBoardId;
    setFlowStarts([]);
  }, [activeBoardId]);

  const syncLegacyBoardStart = useCallback(
    (boardId: string, nextStarts: BoardFlowStart[]) => {
      const sorted = nextStarts.slice().sort((a, b) => a.position - b.position);
      const nextPrimary = sorted[0]?.artboardId ?? null;
      setBoards((prev) =>
        prev.map((b) => (b.id === boardId ? { ...b, prototypeStartArtboardId: nextPrimary } : b)),
      );
    },
    [setBoards],
  );

  const createFlowStart = useCallback(
    async (artboardId: string, name?: string): Promise<BoardFlowStart | null> => {
      const boardId = activeBoardIdRef.current;
      if (!boardId || readOnly) {
        return null;
      }
      try {
        const trimmed = name?.trim();
        const created = await api.createBoardFlowStart(boardId, {
          artboardId,
          ...(trimmed ? { name: trimmed } : {}),
        });
        const nextStarts = flowStartsRef.current.some((fs) => fs.id === created.id)
          ? flowStartsRef.current.map((fs) => (fs.id === created.id ? created : fs))
          : [...flowStartsRef.current, created];
        setFlowStarts(nextStarts);
        syncLegacyBoardStart(boardId, nextStarts);
        showToast(`Added flow "${created.name}"`);
        return created;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to add flow starting point', {
          variant: 'error',
        });
        return null;
      }
    },
    [readOnly, showToast, syncLegacyBoardStart],
  );

  const renameFlowStart = useCallback(
    async (flowStartId: string, rawName: string): Promise<BoardFlowStart | null> => {
      if (readOnly) {
        return null;
      }
      const trimmed = rawName.trim();
      const existing = flowStartsRef.current.find((fs) => fs.id === flowStartId);
      if (!existing || !trimmed || existing.name === trimmed) {
        return existing ?? null;
      }
      setFlowStarts((prev) =>
        prev.map((fs) => (fs.id === flowStartId ? { ...fs, name: trimmed } : fs)),
      );
      try {
        const updated = await api.updateBoardFlowStart(flowStartId, { name: trimmed });
        setFlowStarts((prev) => prev.map((fs) => (fs.id === updated.id ? updated : fs)));
        return updated;
      } catch (err) {
        setFlowStarts((prev) => prev.map((fs) => (fs.id === flowStartId ? existing : fs)));
        showToast(err instanceof Error ? err.message : 'Failed to rename flow', {
          variant: 'error',
        });
        return null;
      }
    },
    [readOnly, showToast],
  );

  const deleteFlowStart = useCallback(
    async (flowStartId: string): Promise<void> => {
      const boardId = activeBoardIdRef.current;
      if (!boardId || readOnly) {
        return;
      }
      const existing = flowStartsRef.current.find((fs) => fs.id === flowStartId);
      if (!existing) {
        return;
      }
      const remaining = flowStartsRef.current
        .filter((fs) => fs.id !== flowStartId)
        .map((fs, idx) => ({ ...fs, position: idx }));
      setFlowStarts(remaining);
      syncLegacyBoardStart(boardId, remaining);
      try {
        await api.deleteBoardFlowStart(flowStartId);
        showToast(`Removed flow "${existing.name}"`);
      } catch (err) {
        setFlowStarts(flowStartsRef.current);
        syncLegacyBoardStart(boardId, flowStartsRef.current);
        showToast(err instanceof Error ? err.message : 'Failed to remove flow', {
          variant: 'error',
        });
      }
    },
    [readOnly, showToast, syncLegacyBoardStart],
  );

  const control: BoardFlowStartsControl = useMemo(
    () => ({
      flowStarts,
      onCreateFlowStart: createFlowStart,
      onRenameFlowStart: renameFlowStart,
      onDeleteFlowStart: deleteFlowStart,
    }),
    [flowStarts, createFlowStart, renameFlowStart, deleteFlowStart],
  );

  return {
    flowStarts,
    setFlowStarts,
    createFlowStart,
    renameFlowStart,
    deleteFlowStart,
    control,
  };
}
