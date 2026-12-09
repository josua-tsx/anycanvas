import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  type Artboard,
  type BoardSection,
  MIN_SECTION_HEIGHT,
  MIN_SECTION_WIDTH,
  SECTION_COLORS,
  type UpdateBoardSectionInput,
} from '../../shared/types.js';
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
  loadedBoardId: string | null;
  sections: BoardSection[];
  setSections: Dispatch<SetStateAction<BoardSection[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  boardMeta: BoardMeta;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  markLocalMutation: (artboardId: string) => void;
  showToast: (text: string, opts?: { actionLabel?: string; undoHistoryEntryId?: number }) => void;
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
  loadedBoardId,
  sections,
  setSections,
  setArtboards,
  boardMeta,
  updateBoardMeta,
  recordHistory,
  markLocalMutation,
  showToast,
}: UseBoardSectionsOptions) {
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const migratedBoardsRef = useRef<Set<string>>(new Set());
  const sectionsRef = useRef<BoardSection[]>(sections);
  sectionsRef.current = sections;
  const activeBoardIdRef = useRef<string | null>(activeBoardId);
  activeBoardIdRef.current = activeBoardId;

  useEffect(() => {
    void activeBoardId;
    setSelectedSectionId(null);
  }, [activeBoardId]);

  // One-time idempotent migration of legacy localStorage BoardMeta.sections -> SQLite board_sections
  useEffect(() => {
    if (!activeBoardId || loadedBoardId !== activeBoardId) return;
    if (migratedBoardsRef.current.has(activeBoardId)) return;
    if (boardMeta.sections.length === 0) return;

    const targetBoardId = activeBoardId;
    migratedBoardsRef.current.add(targetBoardId);
    const legacySections = [...boardMeta.sections];

    void (async () => {
      try {
        for (let i = 0; i < legacySections.length; i += 1) {
          const legacy = legacySections[i]!;
          const title = legacy.title.trim() || `Section ${i + 1}`;
          const color = legacy.color.trim() || SECTION_COLORS[i % SECTION_COLORS.length]!;
          const created = await api.createBoardSection(targetBoardId, {
            id: legacy.id,
            title,
            x: Math.round(legacy.x),
            y: Math.round(legacy.y),
            width: Math.max(MIN_SECTION_WIDTH, Math.round(legacy.width)),
            height: Math.max(MIN_SECTION_HEIGHT, Math.round(legacy.height)),
            color,
          });
          if (activeBoardIdRef.current !== targetBoardId) {
            return;
          }
          setSections((prev) => upsertSections(prev, [created]));
          updateBoardMeta((prev) => ({
            ...prev,
            sections: prev.sections.filter((s) => s.id !== legacy.id),
          }));
        }
      } catch {
        migratedBoardsRef.current.delete(targetBoardId);
      }
    })();
  }, [activeBoardId, loadedBoardId, boardMeta.sections, setSections, updateBoardMeta]);

  const createSection = useCallback(
    async (
      input: Omit<Parameters<typeof api.createBoardSection>[1], 'id'>,
      historyLabel?: string,
      toastText?: string,
    ): Promise<BoardSection | null> => {
      if (!activeBoardId) return null;
      const entryId = allocateHistoryEntryId();
      try {
        const created = await api.createBoardSection(activeBoardId, input);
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
        showToast(err instanceof Error ? err.message : 'Failed to create section');
        return null;
      }
    },
    [activeBoardId, recordHistory, setSections, showToast],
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
        showToast(err instanceof Error ? err.message : 'Failed to update section');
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
        showToast(err instanceof Error ? err.message : 'Failed to delete section');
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
        showToast(err instanceof Error ? err.message : 'Failed to move section');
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
