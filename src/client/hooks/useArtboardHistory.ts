import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
} from 'react';
import type { Artboard, Board, BoardNote, BoardSection, Flow } from '../../shared/types.js';
import * as api from '../lib/api.js';
import type { BoardMeta } from '../lib/board-meta.js';
import {
  artboardSnapshotToCreateInput,
  canUndoEntryId,
  flowSnapshotToCreateInput,
  type HistoryStack,
  noteSnapshotToCreateInput,
  remapHistoryArtboardId,
  remapHistoryFlowId,
  remapHistoryNoteId,
  remapHistorySectionId,
  sectionSnapshotToCreateInput,
} from '../lib/history.js';

export interface UseArtboardHistoryOptions {
  activeBoardIdRef: MutableRefObject<string | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  historyRef: MutableRefObject<HistoryStack>;
  markLocalMutation: (artboardId: string) => void;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  loadArtboards: (boardId: string | null) => Promise<unknown>;
  loadFlows: (boardId: string | null) => Promise<void>;
  loadNotes: (boardId: string | null) => Promise<void>;
  loadSections: (boardId: string | null) => Promise<void>;
  showToast: (text: string, opts?: { variant?: 'success' | 'info' | 'error' }) => void;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setFlows: Dispatch<SetStateAction<Flow[]>>;
  setNotes: Dispatch<SetStateAction<BoardNote[]>>;
  setSections: Dispatch<SetStateAction<BoardSection[]>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setHistoryStack: Dispatch<SetStateAction<HistoryStack>>;
}

export function useArtboardHistory({
  activeBoardIdRef,
  artboardsRef,
  historyRef,
  markLocalMutation,
  updateBoardMeta,
  loadArtboards,
  loadFlows,
  loadNotes,
  loadSections,
  showToast,
  setBoards,
  setArtboards,
  setFlows,
  setNotes,
  setSections,
  setSelectedArtboardIds,
  setHistoryStack,
}: UseArtboardHistoryOptions) {
  const undoBusyRef = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const performUndo = useCallback(async () => {
    if (undoBusyRef.current) {
      return;
    }
    const stack = historyRef.current;
    if (stack.past.length === 0) {
      return;
    }
    undoBusyRef.current = true;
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
          if (cmd.sectionMove) {
            const { sectionId, before } = cmd.sectionMove;
            const updatedSec = await api.updateBoardSection(sectionId, before);
            setSections((prev) => prev.map((s) => (s.id === updatedSec.id ? updatedSec : s)));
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
          const idMap = new Map<string, string>();
          for (const entry of cmd.snapshots) {
            const recreated = await api.createArtboard(
              boardId,
              artboardSnapshotToCreateInput(entry.snapshot, { note: 'Restored via Undo' }),
            );
            markLocalMutation(recreated.id);
            restoredIds.push(recreated.id);
            idMap.set(entry.oldId, recreated.id);
            nextStack = remapHistoryArtboardId(nextStack, entry.oldId, recreated.id);
          }
          await loadArtboards(boardId);
          setSelectedArtboardIds(restoredIds);

          if (cmd.deletedFlows && cmd.deletedFlows.length > 0) {
            const existingIds = new Set(artboardsRef.current.map((a) => a.id));
            for (const id of restoredIds) {
              existingIds.add(id);
            }
            const seenFlows = new Set<string>();
            for (const df of cmd.deletedFlows) {
              if (seenFlows.has(df.oldFlowId)) {
                continue;
              }
              seenFlows.add(df.oldFlowId);
              const fromId = idMap.get(df.snapshot.fromArtboardId) ?? df.snapshot.fromArtboardId;
              const toId = idMap.get(df.snapshot.toArtboardId) ?? df.snapshot.toArtboardId;
              if (!existingIds.has(fromId) || !existingIds.has(toId)) {
                continue;
              }
              try {
                const recreatedFlow = await api.createFlow(boardId, {
                  ...flowSnapshotToCreateInput(df.snapshot),
                  fromArtboardId: fromId,
                  toArtboardId: toId,
                });
                nextStack = remapHistoryFlowId(nextStack, df.oldFlowId, recreatedFlow.id);
              } catch (err) {
                if (err instanceof api.ApiError && (err.status === 400 || err.status === 404)) {
                  continue;
                }
                throw err;
              }
            }
            await loadFlows(boardId);
          }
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
            const updated = await api.updateBoard(cmd.targetId, {
              tokensCss: cmd.beforeCss,
              ...(cmd.beforeDesignMd !== undefined ? { designMd: cmd.beforeDesignMd } : {}),
            });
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
        case 'text-notes': {
          updateBoardMeta((prev) => ({ ...prev, textNotes: cmd.before }));
          break;
        }
        case 'flow-create': {
          await api.deleteFlow(cmd.flowId);
          setFlows((prev) => prev.filter((f) => f.id !== cmd.flowId));
          break;
        }
        case 'flow-update': {
          const updated = await api.updateFlow(cmd.flowId, {
            toArtboardId: cmd.before.toArtboardId,
            triggerSelector: cmd.before.triggerSelector,
            triggerSnippet: cmd.before.triggerSnippet,
            label: cmd.before.label,
            transition: cmd.before.transition,
          });
          setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
          break;
        }
        case 'flow-delete': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createFlow(boardId, flowSnapshotToCreateInput(cmd.snapshot));
          nextStack = remapHistoryFlowId(nextStack, cmd.flowId, recreated.id);
          await loadFlows(boardId);
          break;
        }
        case 'note-create': {
          await api.deleteBoardNote(cmd.noteId);
          setNotes((prev) => prev.filter((n) => n.id !== cmd.noteId));
          break;
        }
        case 'note-update': {
          const updated = await api.updateBoardNote(cmd.noteId, cmd.before);
          setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
          break;
        }
        case 'note-delete': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createBoardNote(
            boardId,
            noteSnapshotToCreateInput(cmd.snapshot),
          );
          nextStack = remapHistoryNoteId(nextStack, cmd.noteId, recreated.id);
          await loadNotes(boardId);
          break;
        }
        case 'section-create': {
          await api.deleteBoardSection(cmd.sectionId);
          setSections((prev) => prev.filter((s) => s.id !== cmd.sectionId));
          break;
        }
        case 'section-update': {
          const updated = await api.updateBoardSection(cmd.sectionId, cmd.before);
          setSections((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
          break;
        }
        case 'section-delete': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createBoardSection(boardId, {
            id: cmd.sectionId,
            ...sectionSnapshotToCreateInput(cmd.snapshot),
          });
          nextStack = remapHistorySectionId(nextStack, cmd.sectionId, recreated.id);
          await loadSections(boardId);
          break;
        }
        case 'page-move': {
          const updatedList = await Promise.all(
            cmd.moves.map((m) => {
              markLocalMutation(m.artboardId);
              return api.updateArtboard(m.artboardId, { pageId: m.beforePageId });
            }),
          );
          const byId = new Map(updatedList.map((a) => [a.id, a]));
          setArtboards((prev) => prev.map((a) => byId.get(a.id) ?? a));
          break;
        }
      }
      setHistoryStack(nextStack);
      showToast(`Undid ${cmd.label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nothing to undo', { variant: 'error' });
    } finally {
      undoBusyRef.current = false;
    }
  }, [loadArtboards, loadFlows, loadNotes, markLocalMutation, showToast, updateBoardMeta]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const performUndoIfTop = useCallback(
    async (entryId: number): Promise<boolean> => {
      if (!canUndoEntryId(historyRef.current, entryId)) {
        showToast('Nothing to undo for this action');
        return false;
      }
      await performUndo();
      return true;
    },
    [performUndo, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const performRedo = useCallback(async () => {
    if (undoBusyRef.current) {
      return;
    }
    const stack = historyRef.current;
    if (stack.future.length === 0) {
      return;
    }
    undoBusyRef.current = true;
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
          if (cmd.sectionMove) {
            const { sectionId, after } = cmd.sectionMove;
            const updatedSec = await api.updateBoardSection(sectionId, after);
            setSections((prev) => prev.map((s) => (s.id === updatedSec.id ? updatedSec : s)));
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
            await Promise.all([loadArtboards(boardId), loadFlows(boardId)]);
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
            const updated = await api.updateBoard(cmd.targetId, {
              tokensCss: cmd.afterCss,
              ...(cmd.afterDesignMd !== undefined ? { designMd: cmd.afterDesignMd } : {}),
            });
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
        case 'text-notes': {
          updateBoardMeta((prev) => ({ ...prev, textNotes: cmd.after }));
          break;
        }
        case 'flow-create': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createFlow(boardId, flowSnapshotToCreateInput(cmd.snapshot));
          nextStack = remapHistoryFlowId(nextStack, cmd.flowId, recreated.id);
          await loadFlows(boardId);
          break;
        }
        case 'flow-update': {
          const updated = await api.updateFlow(cmd.flowId, {
            toArtboardId: cmd.after.toArtboardId,
            triggerSelector: cmd.after.triggerSelector,
            triggerSnippet: cmd.after.triggerSnippet,
            label: cmd.after.label,
            transition: cmd.after.transition,
          });
          setFlows((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
          break;
        }
        case 'flow-delete': {
          await api.deleteFlow(cmd.flowId);
          setFlows((prev) => prev.filter((f) => f.id !== cmd.flowId));
          break;
        }
        case 'note-create': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createBoardNote(
            boardId,
            noteSnapshotToCreateInput(cmd.snapshot),
          );
          nextStack = remapHistoryNoteId(nextStack, cmd.noteId, recreated.id);
          await loadNotes(boardId);
          break;
        }
        case 'note-update': {
          const updated = await api.updateBoardNote(cmd.noteId, cmd.after);
          setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
          break;
        }
        case 'note-delete': {
          await api.deleteBoardNote(cmd.noteId);
          setNotes((prev) => prev.filter((n) => n.id !== cmd.noteId));
          break;
        }
        case 'section-create': {
          if (!boardId) {
            break;
          }
          const recreated = await api.createBoardSection(boardId, {
            id: cmd.sectionId,
            ...sectionSnapshotToCreateInput(cmd.snapshot),
          });
          nextStack = remapHistorySectionId(nextStack, cmd.sectionId, recreated.id);
          await loadSections(boardId);
          break;
        }
        case 'section-update': {
          const updated = await api.updateBoardSection(cmd.sectionId, cmd.after);
          setSections((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
          break;
        }
        case 'section-delete': {
          await api.deleteBoardSection(cmd.sectionId);
          setSections((prev) => prev.filter((s) => s.id !== cmd.sectionId));
          break;
        }
        case 'page-move': {
          const updatedList = await Promise.all(
            cmd.moves.map((m) => {
              markLocalMutation(m.artboardId);
              return api.updateArtboard(m.artboardId, { pageId: m.afterPageId });
            }),
          );
          const byId = new Map(updatedList.map((a) => [a.id, a]));
          setArtboards((prev) => prev.map((a) => byId.get(a.id) ?? a));
          break;
        }
      }
      setHistoryStack(nextStack);
      showToast(`Redid ${cmd.label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Nothing to redo', { variant: 'error' });
    } finally {
      undoBusyRef.current = false;
    }
  }, [loadArtboards, loadFlows, loadNotes, markLocalMutation, showToast, updateBoardMeta]);

  return { performUndo, performUndoIfTop, performRedo };
}
