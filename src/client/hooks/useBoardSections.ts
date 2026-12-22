import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Artboard, BoardSection, UpdateBoardSectionInput } from '../../shared/types.js';
import * as api from '../lib/api.js';
import type { BoardMeta } from '../lib/board-meta.js';
import {
  allocateHistoryEntryId,
  type HistoryCommand,
  type SectionSnapshot,
  snapshotBoardSection,
} from '../lib/history.js';

export interface UseBoardSectionsOptions {
  activeBoardId: string | null;
  activePageIdRef?: MutableRefObject<string | null>;
  loadedBoardId: string | null;
  sections: BoardSection[];
  setSections: Dispatch<SetStateAction<BoardSection[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  boardMeta: BoardMeta;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  markLocalMutation: (artboardId: string) => void;
  showToast: (
    text: string,
    opts?: {
      actionLabel?: string;
      undoHistoryEntryId?: number;
      variant?: 'success' | 'info' | 'error';
    },
  ) => void;
}

function upsertSections(prev: BoardSection[], incoming: BoardSection[]): BoardSection[] {
  const next = [...prev];
  for (const item of incoming) {
    const idx = next.findIndex((s) => s.id === item.id);
    if (idx >= 0) {
      next[idx] = item;
    } else {
      next.push(item);
    }
  }
  return next;
}

export function useBoardSections({
  activeBoardId,
  activePageIdRef,
  loadedBoardId: _loadedBoardId,
  sections,
  setSections,
  setArtboards,
  boardMeta: _boardMeta,
  updateBoardMeta: _updateBoardMeta,
  recordHistory,
  markLocalMutation,
  showToast,
}: UseBoardSectionsOptions) {
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const sectionsRef = useRef<BoardSection[]>(sections);
  sectionsRef.current = sections;
  const activeBoardIdRef = useRef<string | null>(activeBoardId);
  activeBoardIdRef.current = activeBoardId;

  useEffect(() => {
    void activeBoardId;
    setSelectedSectionId(null);
  }, [activeBoardId]);

  const createSection = useCallback(
    async (
      input: Omit<Parameters<typeof api.createBoardSection>[1], 'id'>,
      historyLabel?: string,
      toastText?: string,
    ): Promise<BoardSection | null> => {
      if (!activeBoardId) return null;
      const entryId = allocateHistoryEntryId();
      try {
        const pageId =
          input.pageId ?? (activePageIdRef ? activePageIdRef.current : null) ?? undefined;
        const created = await api.createBoardSection(activeBoardId, {
          ...input,
          ...(pageId ? { pageId } : {}),
        });
        setSections((prev) => upsertSections(prev, [created]));
        recordHistory({
          type: 'section-create',
          label: historyLabel ?? `Create section "${created.title}"`,
          sectionId: created.id,
          snapshot: snapshotBoardSection(created),
          entryId,
        });
        if (toastText) {
          showToast(toastText, { actionLabel: 'Undo', undoHistoryEntryId: entryId });
        }
        return created;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to create section', {
          variant: 'error',
        });
        return null;
      }
    },
    [activeBoardId, activePageIdRef, recordHistory, setSections, showToast],
  );

  const updateSection = useCallback(
    async (
      sectionId: string,
      patch: UpdateBoardSectionInput,
      historyLabel = 'Update section',
      beforeSnapshot?: SectionSnapshot,
    ) => {
      const existing = sectionsRef.current.find((s) => s.id === sectionId);
      if (!existing && !beforeSnapshot) return;
      const before = beforeSnapshot ?? snapshotBoardSection(existing!);
      const optimistic: BoardSection = {
        ...(existing ?? {
          id: sectionId,
          boardId: activeBoardId ?? '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          ...before,
        }),
        ...patch,
      };
      const changed =
        before.title !== optimistic.title ||
        before.x !== optimistic.x ||
        before.y !== optimistic.y ||
        before.width !== optimistic.width ||
        before.height !== optimistic.height ||
        before.color !== optimistic.color;
      if (!changed) return;

      setSections((prev) => prev.map((s) => (s.id === sectionId ? optimistic : s)));
      try {
        const updated = await api.updateBoardSection(sectionId, patch);
        setSections((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        const entryId = allocateHistoryEntryId();
        recordHistory({
          type: 'section-update',
          label: historyLabel,
          sectionId: updated.id,
          before,
          after: snapshotBoardSection(updated),
          entryId,
        });
      } catch (err) {
        setSections((prev) => prev.map((s) => (s.id === sectionId ? { ...s, ...before } : s)));
        showToast(err instanceof Error ? err.message : 'Failed to update section', {
          variant: 'error',
        });
      }
    },
    [activeBoardId, recordHistory, setSections, showToast],
  );

  const deleteSection = useCallback(
    async (section: BoardSection) => {
      const snapshot = snapshotBoardSection(section);
      const entryId = allocateHistoryEntryId();
      setSelectedSectionId((curr) => (curr === section.id ? null : curr));
      setSections((prev) => prev.filter((s) => s.id !== section.id));
      try {
        await api.deleteBoardSection(section.id);
        recordHistory({
          type: 'section-delete',
          label: `Ungroup "${section.title}"`,
          sectionId: section.id,
          snapshot,
          entryId,
        });
        showToast(`Ungrouped ${section.title}`, {
          actionLabel: 'Undo',
          undoHistoryEntryId: entryId,
        });
      } catch (err) {
        setSections((prev) => upsertSections(prev, [section]));
        showToast(err instanceof Error ? err.message : 'Failed to delete section', {
          variant: 'error',
        });
      }
    },
    [recordHistory, setSections, showToast],
  );

  const moveSectionWithChildren = useCallback(
    async (
      sectionId: string,
      beforePos: { x: number; y: number },
      afterPos: { x: number; y: number },
      childBefore: Record<string, { x: number; y: number }>,
      childAfter: Record<string, { x: number; y: number }>,
    ) => {
      setSections((prev) => prev.map((s) => (s.id === sectionId ? { ...s, ...afterPos } : s)));
      if (Object.keys(childAfter).length > 0) {
        setArtboards((prev) =>
          prev.map((a) => (childAfter[a.id] ? { ...a, ...childAfter[a.id]! } : a)),
        );
      }
      try {
        const updatedSec = await api.updateBoardSection(sectionId, afterPos);
        setSections((prev) => prev.map((s) => (s.id === updatedSec.id ? updatedSec : s)));
        await Promise.all(
          Object.entries(childAfter).map(([id, pos]) => {
            markLocalMutation(id);
            return api.updateArtboardLayout(id, pos);
          }),
        );
        recordHistory({
          type: 'move',
          label: 'Move section',
          before: childBefore,
          after: childAfter,
          sectionMove: { sectionId, before: beforePos, after: afterPos },
        });
      } catch (err) {
        setSections((prev) => prev.map((s) => (s.id === sectionId ? { ...s, ...beforePos } : s)));
        if (Object.keys(childBefore).length > 0) {
          setArtboards((prev) =>
            prev.map((a) => (childBefore[a.id] ? { ...a, ...childBefore[a.id]! } : a)),
          );
        }
        showToast(err instanceof Error ? err.message : 'Failed to move section', {
          variant: 'error',
        });
      }
    },
    [markLocalMutation, recordHistory, setArtboards, setSections, showToast],
  );

  return {
    selectedSectionId,
    setSelectedSectionId,
    createSection,
    updateSection,
    deleteSection,
    moveSectionWithChildren,
  };
}
