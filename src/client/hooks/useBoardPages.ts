import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Artboard, BoardNote, BoardPage, BoardSection } from '../../shared/types.js';
import type { ConfirmDeleteTarget } from '../components/CanvasModals.js';
import * as api from '../lib/api.js';
import { allocateHistoryEntryId, type HistoryCommand } from '../lib/history.js';

export function nextDefaultPageName(pages: readonly BoardPage[]): string {
  const used = new Set(pages.map((p) => p.name.trim().toLowerCase()));
  let idx = pages.length + 1;
  while (used.has(`page ${idx}`)) {
    idx += 1;
  }
  return `Page ${idx}`;
}

export function resolveFallbackPageId(
  pages: readonly BoardPage[],
  currentActivePageId: string | null,
): string | null {
  if (pages.length === 0) {
    return null;
  }
  if (currentActivePageId && pages.some((p) => p.id === currentActivePageId)) {
    return currentActivePageId;
  }
  return pages[0]!.id;
}

export function filterEntitiesByPage<T extends { pageId?: string }>(
  items: readonly T[],
  pages: readonly BoardPage[],
  activePageId: string | null,
): T[] {
  const effectivePageId = resolveFallbackPageId(pages, activePageId);
  if (!effectivePageId) {
    return [...items];
  }
  const isFirstPage = pages[0]?.id === effectivePageId;
  return items.filter((item) =>
    item.pageId !== undefined ? item.pageId === effectivePageId : isFirstPage,
  );
}

export function buildPageDeleteConfirmTitle(pageName: string, screenCount: number): string {
  if (screenCount > 0) {
    return `Delete '${pageName}' and its ${screenCount} ${screenCount === 1 ? 'screen' : 'screens'}?`;
  }
  return `Delete '${pageName}'?`;
}

export interface SidebarPagesControl {
  pages: BoardPage[];
  activePageId: string | null;
  screenCountByPageId: Record<string, number>;
  totalBoardScreenCount: number;
  onSelectPage: (pageId: string) => void;
  onCreatePage: (name?: string) => Promise<void>;
  onRenamePage: (pageId: string, name: string) => Promise<void>;
  onReorderPages: (pageIds: string[]) => Promise<void>;
  onRequestDeletePage: (page: BoardPage) => void;
  onMoveArtboardsToPage: (artboardIds: string[], targetPageId: string) => Promise<void>;
}

export interface UseBoardPagesOptions {
  activeBoardId: string | null;
  artboards: Artboard[];
  sections: BoardSection[];
  notes: BoardNote[];
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setSelectedSectionId?: Dispatch<SetStateAction<string | null>>;
  setSelectedNoteId?: Dispatch<SetStateAction<string | null>>;
  setConfirmDelete: Dispatch<SetStateAction<ConfirmDeleteTarget | null>>;
  markLocalMutation: (artboardId: string) => void;
  recordHistory: (cmd: HistoryCommand) => number;
  showToast: (
    text: string,
    opts?: {
      actionLabel?: string;
      undoHistoryEntryId?: number;
      variant?: 'success' | 'info' | 'error';
    },
  ) => void;
  onReloadBoardAfterDelete?: (boardId: string) => void;
  onClearPageSelectionOverlays?: () => void;
  readOnly?: boolean;
}

export function useBoardPages({
  activeBoardId,
  artboards,
  sections,
  notes,
  setArtboards,
  setSelectedArtboardIds,
  setSelectedSectionId,
  setSelectedNoteId,
  setConfirmDelete,
  markLocalMutation,
  recordHistory,
  showToast,
  onReloadBoardAfterDelete,
  onClearPageSelectionOverlays,
  readOnly = false,
}: UseBoardPagesOptions) {
  const [pages, setPages] = useState<BoardPage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);

  const pagesRef = useRef<BoardPage[]>(pages);
  pagesRef.current = pages;
  const activePageIdRef = useRef<string | null>(activePageId);
  activePageIdRef.current = activePageId;
  const activeBoardIdRef = useRef<string | null>(activeBoardId);
  activeBoardIdRef.current = activeBoardId;
  const artboardsRef = useRef<Artboard[]>(artboards);
  artboardsRef.current = artboards;
  const sectionsRef = useRef<BoardSection[]>(sections);
  sectionsRef.current = sections;
  const notesRef = useRef<BoardNote[]>(notes);
  notesRef.current = notes;
  const reloadRef = useRef(onReloadBoardAfterDelete);
  reloadRef.current = onReloadBoardAfterDelete;
  const clearOverlaysRef = useRef(onClearPageSelectionOverlays);
  clearOverlaysRef.current = onClearPageSelectionOverlays;

  // Reset pages on board switch.
  useEffect(() => {
    void activeBoardId;
    setPages([]);
    setActivePageId(null);
  }, [activeBoardId]);

  // Fall back cleanly to the board's first remaining page whenever pages change (including external WS delete).
  useEffect(() => {
    const resolved = resolveFallbackPageId(pages, activePageId);
    if (resolved !== activePageId) {
      setActivePageId(resolved);
    }
  }, [pages, activePageId]);

  const effectivePageId = useMemo(
    () => resolveFallbackPageId(pages, activePageId),
    [pages, activePageId],
  );
  activePageIdRef.current = effectivePageId;

  const activePage = useMemo(
    () => (effectivePageId ? (pages.find((p) => p.id === effectivePageId) ?? null) : null),
    [pages, effectivePageId],
  );

  const pageArtboards = useMemo(
    () => filterEntitiesByPage(artboards, pages, effectivePageId),
    [artboards, pages, effectivePageId],
  );
  const pageSections = useMemo(
    () => filterEntitiesByPage(sections, pages, effectivePageId),
    [sections, pages, effectivePageId],
  );
  const pageNotes = useMemo(
    () => filterEntitiesByPage(notes, pages, effectivePageId),
    [notes, pages, effectivePageId],
  );

  const pageArtboardsRef: MutableRefObject<Artboard[]> = useRef(pageArtboards);
  pageArtboardsRef.current = pageArtboards;
  const pageSectionsRef: MutableRefObject<BoardSection[]> = useRef(pageSections);
  pageSectionsRef.current = pageSections;

  const screenCountByPageId = useMemo(() => {
    const counts: Record<string, number> = {};
    const firstId = pages[0]?.id;
    for (const p of pages) {
      counts[p.id] = 0;
    }
    for (const art of artboards) {
      const targetId = art.pageId ?? firstId;
      if (targetId && counts[targetId] !== undefined) {
        counts[targetId] += 1;
      }
    }
    return counts;
  }, [artboards, pages]);

  const selectPage = useCallback(
    (pageId: string) => {
      if (pageId === activePageIdRef.current) {
        return;
      }
      if (!pagesRef.current.some((p) => p.id === pageId)) {
        return;
      }
      setActivePageId(pageId);
      setSelectedArtboardIds([]);
      setSelectedSectionId?.(null);
      setSelectedNoteId?.(null);
      clearOverlaysRef.current?.();
    },
    [setSelectedArtboardIds, setSelectedNoteId, setSelectedSectionId],
  );

  const createPage = useCallback(
    async (name?: string) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId || readOnly) {
        return;
      }
      const nextName = name?.trim() || nextDefaultPageName(pagesRef.current);
      try {
        const created = await api.createBoardPage(boardId, { name: nextName });
        setPages((prev) =>
          prev.some((p) => p.id === created.id)
            ? prev.map((p) => (p.id === created.id ? created : p))
            : [...prev, created],
        );
        setActivePageId(created.id);
        setSelectedArtboardIds([]);
        setSelectedSectionId?.(null);
        setSelectedNoteId?.(null);
        clearOverlaysRef.current?.();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to create page', {
          variant: 'error',
        });
      }
    },
    [readOnly, setSelectedArtboardIds, setSelectedNoteId, setSelectedSectionId, showToast],
  );

  const renamePage = useCallback(
    async (pageId: string, rawName: string) => {
      if (readOnly) {
        return;
      }
      const trimmed = rawName.trim();
      const existing = pagesRef.current.find((p) => p.id === pageId);
      if (!existing || !trimmed || existing.name === trimmed) {
        return;
      }
      setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, name: trimmed } : p)));
      try {
        const updated = await api.updateBoardPage(pageId, { name: trimmed });
        setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      } catch (err) {
        setPages((prev) => prev.map((p) => (p.id === pageId ? existing : p)));
        showToast(err instanceof Error ? err.message : 'Failed to rename page', {
          variant: 'error',
        });
      }
    },
    [readOnly, showToast],
  );

  const reorderPages = useCallback(
    async (nextPageIds: string[]) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId || readOnly || nextPageIds.length < 2) {
        return;
      }
      const prevPages = pagesRef.current;
      const byId = new Map(prevPages.map((p) => [p.id, p]));
      const optimistic = nextPageIds
        .map((id, idx) => {
          const item = byId.get(id);
          return item ? { ...item, position: idx } : null;
        })
        .filter((item): item is BoardPage => item !== null);
      if (optimistic.length !== prevPages.length) {
        return;
      }
      setPages(optimistic);
      try {
        const ordered = await api.reorderBoardPages(boardId, nextPageIds);
        setPages(ordered);
      } catch (err) {
        setPages(prevPages);
        showToast(err instanceof Error ? err.message : 'Failed to reorder pages', {
          variant: 'error',
        });
      }
    },
    [readOnly, showToast],
  );

  const executeDeletePage = useCallback(
    async (page: BoardPage) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId || readOnly || pagesRef.current.length <= 1) {
        return;
      }
      try {
        await api.deleteBoardPage(page.id);
        const remaining = pagesRef.current.filter((p) => p.id !== page.id);
        setPages(remaining);
        if (activePageIdRef.current === page.id) {
          setActivePageId(remaining[0]?.id ?? null);
          setSelectedArtboardIds([]);
          setSelectedSectionId?.(null);
          setSelectedNoteId?.(null);
        }
        reloadRef.current?.(boardId);
        showToast(`Deleted "${page.name}"`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to delete page', {
          variant: 'error',
        });
      }
    },
    [readOnly, setSelectedArtboardIds, setSelectedNoteId, setSelectedSectionId, showToast],
  );

  const requestDeletePage = useCallback(
    (page: BoardPage) => {
      if (readOnly || pagesRef.current.length <= 1) {
        return;
      }
      const firstId = pagesRef.current[0]?.id;
      const matches = (pid?: string) => (pid !== undefined ? pid === page.id : firstId === page.id);
      const screenCount = artboardsRef.current.filter((a) => matches(a.pageId)).length;
      const sectionCount = sectionsRef.current.filter((s) => matches(s.pageId)).length;
      const noteCount = notesRef.current.filter((n) => matches(n.pageId)).length;
      if (screenCount > 0 || sectionCount > 0 || noteCount > 0) {
        setConfirmDelete({ type: 'page', page, screenCount });
        return;
      }
      void executeDeletePage(page);
    },
    [executeDeletePage, readOnly, setConfirmDelete],
  );

  const moveArtboardsToPage = useCallback(
    async (artboardIds: string[], targetPageId: string) => {
      if (readOnly || artboardIds.length === 0) {
        return;
      }
      const targetPage = pagesRef.current.find((p) => p.id === targetPageId);
      if (!targetPage) {
        return;
      }
      const firstId = pagesRef.current[0]?.id;
      const toMove = artboardsRef.current.filter((a) => {
        if (!artboardIds.includes(a.id)) {
          return false;
        }
        const currentPageId = a.pageId ?? firstId;
        return currentPageId !== targetPageId;
      });
      if (toMove.length === 0) {
        return;
      }
      const moves = toMove.map((a) => ({
        artboardId: a.id,
        beforePageId: a.pageId ?? firstId ?? targetPageId,
        afterPageId: targetPageId,
      }));
      try {
        const updatedList = await Promise.all(
          toMove.map((a) => {
            markLocalMutation(a.id);
            return api.updateArtboard(a.id, { pageId: targetPageId });
          }),
        );
        const byId = new Map(updatedList.map((a) => [a.id, a]));
        setArtboards((prev) => prev.map((a) => byId.get(a.id) ?? a));
        const movedIdSet = new Set(toMove.map((a) => a.id));
        if (activePageIdRef.current !== targetPageId) {
          setSelectedArtboardIds((prev) => prev.filter((id) => !movedIdSet.has(id)));
        }
        const entryId = allocateHistoryEntryId();
        recordHistory({
          type: 'page-move',
          label:
            toMove.length === 1
              ? `Move "${toMove[0]!.title}" to ${targetPage.name}`
              : `Move ${toMove.length} screens to ${targetPage.name}`,
          moves,
          entryId,
        });
        showToast(
          toMove.length === 1
            ? `Moved "${toMove[0]!.title}" to ${targetPage.name}`
            : `Moved ${toMove.length} screens to ${targetPage.name}`,
          { actionLabel: 'Undo', undoHistoryEntryId: entryId },
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to move screens', {
          variant: 'error',
        });
      }
    },
    [markLocalMutation, readOnly, recordHistory, setArtboards, setSelectedArtboardIds, showToast],
  );

  const sidebarProps: SidebarPagesControl = useMemo(
    () => ({
      pages,
      activePageId: effectivePageId,
      screenCountByPageId,
      totalBoardScreenCount: artboards.length,
      onSelectPage: selectPage,
      onCreatePage: createPage,
      onRenamePage: renamePage,
      onReorderPages: reorderPages,
      onRequestDeletePage: requestDeletePage,
      onMoveArtboardsToPage: moveArtboardsToPage,
    }),
    [
      artboards.length,
      createPage,
      effectivePageId,
      moveArtboardsToPage,
      pages,
      renamePage,
      reorderPages,
      requestDeletePage,
      screenCountByPageId,
      selectPage,
    ],
  );

  return {
    pages,
    setPages,
    activePage,
    activePageId: effectivePageId,
    setActivePageId,
    activePageIdRef,
    pageArtboards,
    pageSections,
    pageNotes,
    pageArtboardsRef,
    pageSectionsRef,
    screenCountByPageId,
    selectPage,
    createPage,
    renamePage,
    reorderPages,
    requestDeletePage,
    executeDeletePage,
    moveArtboardsToPage,
    sidebarProps,
  };
}
