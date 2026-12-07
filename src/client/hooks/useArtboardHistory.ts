import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react';
import type { Artboard, Board } from '../../shared/types.js';
import * as api from '../lib/api.js';
import type { BoardMeta } from '../lib/board-meta.js';
import {
  artboardSnapshotToCreateInput,
  type HistoryStack,
  remapHistoryArtboardId,
} from '../lib/history.js';

export interface UseArtboardHistoryOptions {
  activeBoardIdRef: MutableRefObject<string | null>;
  historyRef: MutableRefObject<HistoryStack>;
  markLocalMutation: (artboardId: string) => void;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  loadArtboards: (boardId: string | null) => Promise<void>;
  showToast: (text: string) => void;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setHistoryStack: Dispatch<SetStateAction<HistoryStack>>;
}

export function useArtboardHistory({
  activeBoardIdRef,
  historyRef,
  markLocalMutation,
  updateBoardMeta,
  loadArtboards,
  showToast,
  setBoards,
  setArtboards,
  setSelectedArtboardIds,
  setHistoryStack,
}: UseArtboardHistoryOptions) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const performUndo = useCallback(async () => {
    const stack = historyRef.current;
    if (stack.past.length === 0) {
      return;
    }
    const cmd = stack.past[stack.past.length - 1]!;
    let nextStack: HistoryStack = {
      past: stack.past.slice(0, -1),
      future: [cmd, ...stack.future],
    };
    const boardId = activeBoardIdRef.current;

    try {
      switch (cmd.type) {
        case 'move': {
          setArtboards((prev) =>
            prev.map((a) => (cmd.before[a.id] ? { ...a, ...cmd.before[a.id]! } : a)),
          );
          await Promise.all(
            Object.entries(cmd.before).map(([id, pos]) => {
              markLocalMutation(id);
              return api.updateArtboardLayout(id, { x: pos.x, y: pos.y });
            }),
          );
          if (cmd.sectionsBefore) {
            updateBoardMeta((prev) => ({ ...prev, sections: cmd.sectionsBefore! }));
          }
          break;
        }
        case 'resize': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboardLayout(cmd.artboardId, cmd.before);
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'rename': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboard(cmd.artboardId, { title: cmd.beforeTitle });
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'create': {
          markLocalMutation(cmd.artboardId);
          await api.deleteArtboard(cmd.artboardId);
          if (boardId) {
            await loadArtboards(boardId);
          }
          break;
        }
        case 'delete': {
          if (!boardId) {
            break;
          }
          const restoredIds: string[] = [];
          for (const entry of cmd.snapshots) {
            const recreated = await api.createArtboard(
              boardId,
              artboardSnapshotToCreateInput(entry.snapshot, { note: 'Restored via Undo' }),
            );
            markLocalMutation(recreated.id);
            restoredIds.push(recreated.id);
            nextStack = remapHistoryArtboardId(nextStack, entry.oldId, recreated.id);
          }
          await loadArtboards(boardId);
          setSelectedArtboardIds(restoredIds);
          break;
        }
        case 'version': {
          markLocalMutation(cmd.artboardId);
          const reverted = await api.revertArtboardVersion(cmd.artboardId, cmd.beforeVersionId);
          setArtboards((prev) => prev.map((a) => (a.id === reverted.id ? reverted : a)));
          break;
        }
        case 'tokens': {
          if (cmd.scope === 'board') {
            const updated = await api.updateBoard(cmd.targetId, { tokensCss: cmd.beforeCss });
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          } else {
            markLocalMutation(cmd.targetId);
            const updated = await api.updateArtboard(cmd.targetId, { tokensCss: cmd.beforeCss });
            setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          }
          break;
        }
        case 'tweaks': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboard(cmd.artboardId, {
            tokensCss: cmd.beforeCss,
            tweakControls: cmd.beforeTweakControls,
          });
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'sections': {
          updateBoardMeta((prev) => ({ ...prev, sections: cmd.before }));
          break;
        }
        case 'text-notes': {
          updateBoardMeta((prev) => ({ ...prev, textNotes: cmd.before }));
          break;
        }
      }
      setHistoryStack(nextStack);
      showToast(`Undid ${cmd.label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nothing to undo');
    }
  }, [loadArtboards, markLocalMutation, showToast, updateBoardMeta]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const performRedo = useCallback(async () => {
    const stack = historyRef.current;
    if (stack.future.length === 0) {
      return;
    }
    const cmd = stack.future[0]!;
    let nextStack: HistoryStack = {
      past: [...stack.past, cmd],
      future: stack.future.slice(1),
    };
    const boardId = activeBoardIdRef.current;

    try {
      switch (cmd.type) {
        case 'move': {
          setArtboards((prev) =>
            prev.map((a) => (cmd.after[a.id] ? { ...a, ...cmd.after[a.id]! } : a)),
          );
          await Promise.all(
            Object.entries(cmd.after).map(([id, pos]) => {
              markLocalMutation(id);
              return api.updateArtboardLayout(id, { x: pos.x, y: pos.y });
            }),
          );
          if (cmd.sectionsAfter) {
            updateBoardMeta((prev) => ({ ...prev, sections: cmd.sectionsAfter! }));
          }
          break;
        }
        case 'resize': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboardLayout(cmd.artboardId, cmd.after);
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'rename': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboard(cmd.artboardId, { title: cmd.afterTitle });
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'create': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createArtboard(
            boardId,
            artboardSnapshotToCreateInput(cmd.snapshot, { note: 'Redid create' }),
          );
          markLocalMutation(recreated.id);
          nextStack = remapHistoryArtboardId(nextStack, cmd.artboardId, recreated.id);
          await loadArtboards(boardId);
          setSelectedArtboardIds([recreated.id]);
          break;
        }
        case 'delete': {
          for (const entry of cmd.snapshots) {
            markLocalMutation(entry.oldId);
            await api.deleteArtboard(entry.oldId);
          }
          if (boardId) {
            await loadArtboards(boardId);
          }
          break;
        }
        case 'version': {
          markLocalMutation(cmd.artboardId);
          const reverted = await api.revertArtboardVersion(cmd.artboardId, cmd.afterVersionId);
          setArtboards((prev) => prev.map((a) => (a.id === reverted.id ? reverted : a)));
          break;
        }
        case 'tokens': {
          if (cmd.scope === 'board') {
            const updated = await api.updateBoard(cmd.targetId, { tokensCss: cmd.afterCss });
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          } else {
            markLocalMutation(cmd.targetId);
            const updated = await api.updateArtboard(cmd.targetId, { tokensCss: cmd.afterCss });
            setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          }
          break;
        }
        case 'tweaks': {
          markLocalMutation(cmd.artboardId);
          const updated = await api.updateArtboard(cmd.artboardId, {
            tokensCss: cmd.afterCss,
            tweakControls: cmd.afterTweakControls,
          });
          setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
          break;
        }
        case 'sections': {
          updateBoardMeta((prev) => ({ ...prev, sections: cmd.after }));
          break;
        }
        case 'text-notes': {
          updateBoardMeta((prev) => ({ ...prev, textNotes: cmd.after }));
          break;
        }
      }
      setHistoryStack(nextStack);
      showToast(`Redid ${cmd.label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nothing to redo');
    }
  }, [loadArtboards, markLocalMutation, showToast, updateBoardMeta]);

  return { performUndo, performRedo };
}
