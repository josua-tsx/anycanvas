import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
} from 'react';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import {
  type Artboard,
  type ArtboardAuditReport,
  AUTO_STAGGER_GAP_PX,
  type Board,
  type BoardNote,
  type BoardSection,
  type Comment,
  type Flow,
  VIEWPORT_HEIGHTS,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import type { ConfirmDeleteTarget } from '../components/CanvasModals.js';
import * as api from '../lib/api.js';
import { clampArtboardHeight } from '../lib/artboard-height.js';
import {
  type BoardMeta,
  type CanvasTextNote,
  SECTION_COLORS,
  TEXT_NOTE_COLORS,
} from '../lib/board-meta.js';
import { slugFileBase } from '../lib/canvas-menus.js';
import {
  buildFeedbackPrompt,
  buildImplementPrompt,
  buildSingleCommentPrompt,
} from '../lib/feedback-prompt.js';
import {
  type ArtboardSnapshot,
  artboardSnapshotToCreateInput,
  type HistoryCommand,
  type HistoryStack,
  snapshotArtboard,
  snapshotFlow,
} from '../lib/history.js';
import { postToIframe } from '../lib/iframe-bridge.js';
import { useArtboardHistory } from './useArtboardHistory.js';

function blankArtboardHtml(title: string): string {
  return `<div class="min-h-screen bg-white text-slate-900 p-8"><div class="max-w-xl mx-auto"><h1 class="text-2xl font-semibold mb-2">${title}</h1><p class="text-slate-500 text-sm">Edit text with T, pin comments with C, or iterate via MCP.</p></div></div>`;
}

export interface UseBoardActionsOptions {
  boards: Board[];
  iframeRefs: MutableRefObject<Map<string, HTMLIFrameElement>>;
  pendingPngRequestsRef: MutableRefObject<
    Map<string, (result: { dataUrl?: string; error?: string }) => void>
  >;
  activeBoardIdRef: MutableRefObject<string | null>;
  activePageIdRef?: MutableRefObject<string | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  commentsRef: MutableRefObject<Comment[]>;
  flowsRef: MutableRefObject<Flow[]>;
  notesRef?: MutableRefObject<BoardNote[]>;
  boardMetaRef: MutableRefObject<BoardMeta>;
  sectionsRef: MutableRefObject<BoardSection[]>;
  createSection: (
    input: {
      title: string;
      x: number;
      y: number;
      width?: number;
      height?: number;
      color?: string;
    },
    historyLabel?: string,
    toastText?: string,
  ) => Promise<BoardSection | null>;
  historyRef: MutableRefObject<HistoryStack>;
  pendingLocalCreateCountRef: MutableRefObject<number>;
  markLocalMutation: (artboardId: string) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  loadBoards: (selectBoardId?: string | null) => Promise<unknown>;
  loadArtboards: (boardId: string | null) => Promise<unknown>;
  loadFlows: (boardId: string | null) => Promise<void>;
  loadNotes: (boardId: string | null) => Promise<void>;
  loadSections: (boardId: string | null) => Promise<void>;
  loadVersions: (artboardId: string) => Promise<void>;
  historyArtboardId: string | null;
  fitArtboards: (list: Artboard[], animate?: boolean) => void;
  showToast: (text: string, opts?: { variant?: 'success' | 'info' | 'error' }) => void;
  onBoardCreated?: (boardId: string) => void;
  authRequired?: boolean;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setFlows: Dispatch<SetStateAction<Flow[]>>;
  setNotes: Dispatch<SetStateAction<BoardNote[]>>;
  setSections: Dispatch<SetStateAction<BoardSection[]>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setSelectedTextNoteId: Dispatch<SetStateAction<string | null>>;
  setEditingTextNoteId: Dispatch<SetStateAction<string | null>>;
  setHistoryStack: Dispatch<SetStateAction<HistoryStack>>;
  setCopiedPrompt: Dispatch<SetStateAction<boolean>>;
  setCompareIds: Dispatch<SetStateAction<string[]>>;
  setHistoryArtboardId: Dispatch<SetStateAction<string | null>>;
  onOpenHistoryDrawer: (artboardId?: string) => void;
  setRuntimeErrors: Dispatch<SetStateAction<Record<string, string>>>;
  setConfirmDelete: Dispatch<SetStateAction<ConfirmDeleteTarget | null>>;
}

export function useBoardActions(options: UseBoardActionsOptions) {
  const {
    boards,
    iframeRefs,
    pendingPngRequestsRef,
    activeBoardIdRef,
    activePageIdRef,
    artboardsRef,
    commentsRef,
    flowsRef,
    notesRef,
    boardMetaRef,
    sectionsRef,
    createSection,
    historyRef,
    pendingLocalCreateCountRef,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    loadBoards,
    loadArtboards,
    loadFlows,
    loadNotes,
    loadSections,
    loadVersions,
    historyArtboardId,
    fitArtboards,
    showToast,
    onBoardCreated,
    authRequired = false,
    setBoards,
    setArtboards,
    setFlows,
    setSelectedArtboardIds,
    setSelectedTextNoteId,
    setEditingTextNoteId,
    setNotes,
    setSections,
    setHistoryStack,
    setCopiedPrompt,
    setCompareIds,
    onOpenHistoryDrawer,
    setRuntimeErrors,
    setConfirmDelete,
  } = options;

  const pngExportInFlightRef = useRef<Set<string>>(new Set());

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable React RefObjects passed from App
  const exportArtboardPng = useCallback(
    async (artboard: Artboard, copyToClipboard = false) => {
      if (pngExportInFlightRef.current.has(artboard.id)) {
        return;
      }
      pngExportInFlightRef.current.add(artboard.id);
      try {
        if (!copyToClipboard) {
          const serverRes = await api.fetchArtboardPngExport(artboard.id);
          if (serverRes.ok) {
            const objectUrl = URL.createObjectURL(serverRes.blob);
            const link = document.createElement('a');
            link.href = objectUrl;
            link.download = serverRes.filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(objectUrl);
            showToast(`Downloaded ${serverRes.filename}`);
            return;
          }
          if (serverRes.status === 403 && serverRes.code === 'PLAN_REQUIRED') {
            showToast(serverRes.message || 'Upgrade to Team to export PNG images.', {
              variant: 'error',
            });
            return;
          }
          if (serverRes.status === 429 && serverRes.code === 'RATE_LIMITED') {
            showToast(`Rate limited. Retry in ${serverRes.retryAfterSec ?? 10}s.`, {
              variant: 'error',
            });
            return;
          }
          if (!api.shouldFallbackToClientPngExport(serverRes, authRequired)) {
            showToast(serverRes.message, { variant: 'error' });
            return;
          }
        }

        const iframe = iframeRefs.current.get(artboard.id);
        if (!iframe?.contentWindow) {
          showToast('Zoom near the artboard first so it is active for PNG export.');
          return;
        }
        const requestId = `png-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const result = await new Promise<{ dataUrl?: string; error?: string }>((resolve) => {
          const timer = window.setTimeout(() => {
            pendingPngRequestsRef.current.delete(requestId);
            resolve({ error: 'Timed out waiting for PNG snapshot' });
          }, 5000);
          pendingPngRequestsRef.current.set(requestId, (res) => {
            window.clearTimeout(timer);
            resolve(res);
          });
          postToIframe(iframe.contentWindow, {
            type: 'oc:export-png',
            requestId,
            width: artboard.width,
            height: artboard.height,
          });
        });

        if (!result.dataUrl) {
          showToast(result.error ?? 'Could not export PNG.', { variant: 'error' });
          return;
        }

        if (copyToClipboard) {
          try {
            const blob = await (await fetch(result.dataUrl)).blob();
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            showToast(`Copied PNG for "${artboard.title}"`);
          } catch {
            showToast('Clipboard PNG copy not permitted; try Download PNG instead.', {
              variant: 'error',
            });
          }
          return;
        }

        const a = document.createElement('a');
        a.href = result.dataUrl;
        a.download = `${slugFileBase(artboard.title)}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast(`Downloaded ${slugFileBase(artboard.title)}.png`);
      } finally {
        pngExportInFlightRef.current.delete(artboard.id);
      }
    },
    [authRequired, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React RefObject
  const toggleLockArtboards = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) {
        return;
      }
      const currentLocked = new Set(boardMetaRef.current.lockedIds);
      const allLocked = ids.every((id) => currentLocked.has(id));
      updateBoardMeta((prev) => {
        const nextSet = new Set(prev.lockedIds);
        for (const id of ids) {
          if (allLocked) {
            nextSet.delete(id);
          } else {
            nextSet.add(id);
          }
        }
        return { ...prev, lockedIds: Array.from(nextSet) };
      });
      showToast(allLocked ? 'Unlocked selected' : 'Locked selected');
    },
    [showToast, updateBoardMeta],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable across renders
  const duplicateSnapshots = useCallback(
    async (snapshots: ArtboardSnapshot[], offset = 32) => {
      if (!activeBoardIdRef.current || snapshots.length === 0) {
        return;
      }
      const boardId = activeBoardIdRef.current;
      const createdList: Artboard[] = [];
      for (const snap of snapshots) {
        pendingLocalCreateCountRef.current += 1;
        try {
          const targetPageId = activePageIdRef?.current ?? snap.pageId ?? undefined;
          const created = await api.createArtboard(
            boardId,
            artboardSnapshotToCreateInput(snap, {
              ...(targetPageId ? { pageId: targetPageId } : {}),
              title: `${snap.title} copy`,
              x: Math.round(snap.x + offset),
              y: Math.round(snap.y + offset),
              note: 'Duplicated',
            }),
          );
          markLocalMutation(created.id);
          createdList.push(created);
          recordHistory({
            type: 'create',
            label: `Duplicate ${snap.title}`,
            artboardId: created.id,
            snapshot: snapshotArtboard(created),
          });
        } catch (err) {
          pendingLocalCreateCountRef.current = Math.max(0, pendingLocalCreateCountRef.current - 1);
          throw err;
        }
      }
      await loadArtboards(boardId);
      setSelectedArtboardIds(createdList.map((a) => a.id));
    },
    [loadArtboards, markLocalMutation, recordHistory],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable React RefObjects
  const executeDeleteArtboards = useCallback(
    async (targets: Artboard[]) => {
      const locked = new Set(boardMetaRef.current.lockedIds);
      const deletable = targets.filter((a) => !locked.has(a.id));
      if (deletable.length === 0) {
        showToast('Locked screens cannot be deleted. Press ⌘L to unlock.');
        return;
      }
      const snapshots = deletable.map((a) => ({
        oldId: a.id,
        snapshot: snapshotArtboard(a),
      }));
      const deletedIdSet = new Set(deletable.map((a) => a.id));
      const seenFlowIds = new Set<string>();
      const deletedFlows = flowsRef.current
        .filter((f) => deletedIdSet.has(f.fromArtboardId) || deletedIdSet.has(f.toArtboardId))
        .filter((f) => {
          if (seenFlowIds.has(f.id)) {
            return false;
          }
          seenFlowIds.add(f.id);
          return true;
        })
        .map((f) => ({ oldFlowId: f.id, snapshot: snapshotFlow(f) }));
      recordHistory({
        type: 'delete',
        label:
          deletable.length === 1
            ? `Delete ${deletable[0]!.title}`
            : `Delete ${deletable.length} artboards`,
        snapshots,
        deletedFlows: deletedFlows.length > 0 ? deletedFlows : undefined,
      });
      for (const a of deletable) {
        markLocalMutation(a.id);
        await api.deleteArtboard(a.id);
      }
      if (activeBoardIdRef.current) {
        await Promise.all([
          loadArtboards(activeBoardIdRef.current),
          loadFlows(activeBoardIdRef.current),
        ]);
      }
    },
    [loadArtboards, loadFlows, markLocalMutation, recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef and setConfirmDelete are stable
  const requestDeleteArtboards = useCallback(
    (targets: Artboard[]) => {
      const locked = new Set(boardMetaRef.current.lockedIds);
      const deletable = targets.filter((a) => !locked.has(a.id));
      if (deletable.length === 0) {
        showToast('Locked screens cannot be deleted. Press ⌘L to unlock.');
        return;
      }
      setConfirmDelete({ type: 'artboards', artboards: deletable });
    },
    [showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const createPresetArtboard = useCallback(
    async (
      preset: ViewportPreset,
      position?: { x: number; y: number; width?: number; height?: number },
    ) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        return;
      }
      const num = artboardsRef.current.length + 1;
      const title = `Artboard ${num}`;
      const width = position?.width ?? VIEWPORT_WIDTHS[preset];
      const height = position?.height ?? VIEWPORT_HEIGHTS[preset];
      pendingLocalCreateCountRef.current += 1;
      let created: Artboard;
      try {
        const pageId = activePageIdRef?.current ?? undefined;
        created = await api.createArtboard(boardId, {
          ...(pageId ? { pageId } : {}),
          title,
          html: blankArtboardHtml(title),
          viewportPreset: preset,
          width,
          height,
          x: position?.x,
          y: position?.y,
        });
      } catch (err) {
        pendingLocalCreateCountRef.current = Math.max(0, pendingLocalCreateCountRef.current - 1);
        throw err;
      }
      markLocalMutation(created.id);
      recordHistory({
        type: 'create',
        label: `Create ${title}`,
        artboardId: created.id,
        snapshot: snapshotArtboard(created),
      });
      await loadArtboards(boardId);
      setSelectedArtboardIds([created.id]);
      if (!position) {
        fitArtboards([created], true);
      }
    },
    [fitArtboards, loadArtboards, markLocalMutation, recordHistory],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const createScreenshotArtboard = useCallback(
    async (file: File, worldPos?: { x: number; y: number }) => {
      const boardId = activeBoardIdRef.current;
      if (!boardId) {
        return;
      }
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(file);
      });

      const prepared = await new Promise<{ dataUrl: string; width: number; height: number }>(
        (resolve) => {
          const img = new Image();
          img.onload = () => {
            try {
              const maxDim = 1920;
              const scale = Math.min(
                1,
                maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
              );
              const w = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
              const h = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                resolve({ dataUrl: rawDataUrl, width: w, height: h });
                return;
              }
              ctx.drawImage(img, 0, 0, w, h);
              const compressed = canvas.toDataURL('image/webp', 0.85);
              resolve({
                dataUrl: compressed.startsWith('data:image/') ? compressed : rawDataUrl,
                width: img.naturalWidth || w,
                height: img.naturalHeight || h,
              });
            } catch {
              resolve({ dataUrl: rawDataUrl, width: 800, height: 600 });
            }
          };
          img.onerror = () => resolve({ dataUrl: rawDataUrl, width: 800, height: 600 });
          img.src = rawDataUrl;
        },
      );

      let asset: Awaited<ReturnType<typeof api.uploadImageAsset>>;
      try {
        asset = await api.uploadImageAsset(prepared.dataUrl);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Sign in with GitHub or Google to upload images, references, or fonts.';
        showToast(message);
        return;
      }
      const displayW = Math.min(1280, Math.max(320, Math.round(prepared.width)));
      const displayH = Math.min(
        1600,
        Math.max(200, Math.round((prepared.height / Math.max(1, prepared.width)) * displayW)),
      );
      const preset: ViewportPreset =
        displayW <= 460 ? 'mobile' : displayW <= 900 ? 'tablet' : 'desktop';
      const num = artboardsRef.current.length + 1;
      const title = `Screenshot ${num}`;
      const assetSrc = `/oc-assets/${asset.filename}`;
      const isLocalFilePath =
        typeof asset.filePath === 'string' &&
        asset.filePath.trim().length > 0 &&
        asset.filePath !== asset.url &&
        !/^https?:\/\//i.test(asset.filePath) &&
        !asset.filePath.startsWith('/oc-assets/');
      const dataAssetAttr = isLocalFilePath ? ` data-asset-path="${asset.filePath}"` : '';
      const html = `<div class="w-full h-full bg-[#100e0c] flex items-center justify-center"><img src="${assetSrc}" crossorigin="anonymous"${dataAssetAttr} alt="${title}" class="w-full h-full object-contain block" /></div>`;

      pendingLocalCreateCountRef.current += 1;
      let created: Artboard;
      try {
        const pageId = activePageIdRef?.current ?? undefined;
        created = await api.createArtboard(boardId, {
          ...(pageId ? { pageId } : {}),
          title,
          html,
          viewportPreset: preset,
          width: displayW,
          height: displayH,
          x: worldPos?.x,
          y: worldPos?.y,
          source: { agent: 'screenshot' },
        });
      } catch (err) {
        pendingLocalCreateCountRef.current = Math.max(0, pendingLocalCreateCountRef.current - 1);
        throw err;
      }
      markLocalMutation(created.id);
      recordHistory({
        type: 'create',
        label: `Paste ${title}`,
        artboardId: created.id,
        snapshot: snapshotArtboard(created),
      });
      await loadArtboards(boardId);
      setSelectedArtboardIds([created.id]);
      if (!worldPos) {
        fitArtboards([created], true);
      }
      showToast(`Added "${title}"`);
    },
    [fitArtboards, loadArtboards, markLocalMutation, recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const addTextNoteAt = useCallback(
    (x: number, y: number) => {
      const prevNotes = boardMetaRef.current.textNotes;
      const note: CanvasTextNote = {
        id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        x: Math.round(x),
        y: Math.round(y),
        text: 'Note',
        fontSize: 24,
        color: TEXT_NOTE_COLORS[0],
      };
      const nextNotes = [...prevNotes, note];
      recordHistory({
        type: 'text-notes',
        label: 'Add text note',
        before: prevNotes,
        after: nextNotes,
      });
      updateBoardMeta((prev) => ({ ...prev, textNotes: nextNotes }));
      setSelectedArtboardIds([]);
      setSelectedTextNoteId(note.id);
      window.setTimeout(() => setEditingTextNoteId(note.id), 0);
    },
    [recordHistory, updateBoardMeta],
  );

  const { performUndo, performUndoIfTop, performRedo } = useArtboardHistory({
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
    setSections,
    setNotes,
    setSelectedArtboardIds,
    setHistoryStack,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: activeBoardIdRef is a stable React RefObject
  const handleCopyBoardLink = useCallback(async () => {
    if (!activeBoardIdRef.current) {
      return;
    }
    const url = `${window.location.origin}/boards/${encodeURIComponent(activeBoardIdRef.current)}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Copied link to board');
    } catch {
      showToast(url);
    }
  }, [showToast]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleCopyImplementPrompt = useCallback(
    async (scope?: { artboardIds?: string[]; sectionId?: string | null }) => {
      const board = boards.find((b) => b.id === activeBoardIdRef.current);
      if (!board) {
        return;
      }
      const result = buildImplementPrompt({
        board,
        artboards: artboardsRef.current,
        sections: sectionsRef.current,
        notesCount: notesRef?.current.length ?? 0,
        selectedArtboardIds: scope?.artboardIds,
        selectedSectionId: scope?.sectionId ?? null,
      });
      if (result.isEmpty || !result.prompt) {
        showToast(result.toastText);
        return;
      }
      try {
        await navigator.clipboard.writeText(result.prompt);
        setCopiedPrompt(true);
        window.setTimeout(() => setCopiedPrompt(false), 2000);
        showToast(result.toastText);
      } catch {
        showToast('Failed to copy handoff prompt to clipboard', { variant: 'error' });
      }
    },
    [boards, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleCopyFeedbackPrompt = useCallback(
    async (scopedArtboardIds?: string[]) => {
      const board = boards.find((b) => b.id === activeBoardIdRef.current);
      if (!board) {
        return;
      }
      const openComments = commentsRef.current.filter((c) => c.status === 'open');
      const auditMap: Record<string, ArtboardAuditReport> = {};
      for (const art of artboardsRef.current) {
        auditMap[art.id] = auditArtboardStatic(art, board.tokensCss, {
          neutralSkill: board.designSkillId === 'neutral',
        });
      }
      const prompt = buildFeedbackPrompt({
        board,
        openComments,
        artboards: artboardsRef.current,
        flows: flowsRef.current,
        scopedArtboardIds,
        auditByArtboardId: auditMap,
      });
      await navigator.clipboard.writeText(prompt);
      if (!scopedArtboardIds || scopedArtboardIds.length === 0) {
        setCopiedPrompt(true);
        window.setTimeout(() => setCopiedPrompt(false), 2000);
      } else {
        showToast(
          `Copied prompt for ${scopedArtboardIds.length} ${
            scopedArtboardIds.length === 1 ? 'screen' : 'screens'
          }`,
        );
      }
    },
    [boards, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable React RefObjects
  const handleCopySingleCommentPrompt = useCallback(
    async (comment: Comment) => {
      const board = boards.find((b) => b.id === activeBoardIdRef.current);
      if (!board) {
        return;
      }
      const art = artboardsRef.current.find((a) => a.id === comment.artboardId);
      const prompt = buildSingleCommentPrompt(board, art, comment);
      await navigator.clipboard.writeText(prompt);
      showToast('Copied feedback prompt for comment');
    },
    [boards, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleTidyRow = useCallback(
    async (targets: Artboard[]) => {
      if (targets.length < 2) {
        return;
      }
      const locked = new Set(boardMetaRef.current.lockedIds);
      const movable = [...targets]
        .filter((a) => !locked.has(a.id))
        .sort((a, b) => a.x - b.x || a.y - b.y);
      if (movable.length < 2) {
        showToast('Select at least 2 unlocked artboards to tidy.');
        return;
      }
      const baseX = Math.min(...movable.map((a) => a.x));
      const baseY = Math.min(...movable.map((a) => a.y));
      const before: Record<string, { x: number; y: number }> = {};
      const after: Record<string, { x: number; y: number }> = {};
      let cursorX = baseX;
      for (const art of movable) {
        before[art.id] = { x: art.x, y: art.y };
        after[art.id] = { x: cursorX, y: baseY };
        cursorX += art.width + AUTO_STAGGER_GAP_PX;
      }
      recordHistory({ type: 'move', label: 'Tidy Row', before, after });
      setArtboards((prev) => prev.map((a) => (after[a.id] ? { ...a, ...after[a.id]! } : a)));
      await Promise.all(
        Object.entries(after).map(([id, pos]) => {
          markLocalMutation(id);
          return api.updateArtboardLayout(id, pos);
        }),
      );
      showToast(`Tidied ${movable.length} screens in a row`);
    },
    [markLocalMutation, recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: boardMetaRef is a stable React RefObject
  const handleGroupIntoSection = useCallback(
    (targets: Artboard[]) => {
      if (targets.length === 0) {
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const a of targets) {
        minX = Math.min(minX, a.x);
        minY = Math.min(minY, a.y);
        maxX = Math.max(maxX, a.x + a.width);
        maxY = Math.max(maxY, a.y + a.height);
      }
      const prevSections = sectionsRef.current;
      const title = `Section ${prevSections.length + 1}`;
      const color = SECTION_COLORS[prevSections.length % SECTION_COLORS.length]!;
      void createSection(
        {
          title,
          x: Math.round(minX - 40),
          y: Math.round(minY - 64),
          width: Math.round(maxX - minX + 80),
          height: Math.round(maxY - minY + 104),
          color,
        },
        `Group "${title}"`,
        `Created section "${title}"`,
      );
    },
    [createSection],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: artboardsRef and setArtboards are stable
  const handleRenameArtboardTitle = useCallback(
    async (artboardId: string, newTitle: string) => {
      const existing = artboardsRef.current.find((a) => a.id === artboardId);
      const trimmed = newTitle.trim();
      if (!existing || !trimmed || existing.title === trimmed) {
        return;
      }
      try {
        markLocalMutation(artboardId);
        const updated = await api.updateArtboard(artboardId, { title: trimmed });
        setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        recordHistory({
          type: 'rename',
          label: `Rename "${existing.title}"`,
          artboardId,
          beforeTitle: existing.title,
          afterTitle: trimmed,
        });
      } catch (err) {
        setArtboards((prev) =>
          prev.map((a) => (a.id === artboardId ? { ...a, title: existing.title } : a)),
        );
        showToast(err instanceof Error ? err.message : 'Failed to rename screen', {
          variant: 'error',
        });
      }
    },
    [markLocalMutation, recordHistory, showToast],
  );

  const handleCreateBoard = useCallback(
    async (name: string) => {
      const created = await api.createBoard({ name });
      await loadBoards(created.id);
      onBoardCreated?.(created.id);
    },
    [loadBoards, onBoardCreated],
  );

  const handleRenameBoard = useCallback(
    async (boardId: string, name: string) => {
      await api.updateBoard(boardId, { name });
      await loadBoards();
    },
    [loadBoards],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: setConfirmDelete is a stable state setter
  const handleRequestDeleteBoard = useCallback(
    async (boardId: string) => {
      const board = boards.find((b) => b.id === boardId);
      if (!board) {
        return;
      }
      setConfirmDelete({ type: 'board', board });
    },
    [boards],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: setCompareIds is a stable state setter
  const handleToggleCompare = useCallback((artboardId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(artboardId)) {
        return prev.filter((id) => id !== artboardId);
      }
      if (prev.length >= 2) {
        return [prev[1]!, artboardId];
      }
      return [...prev, artboardId];
    });
  }, []);

  const handleOpenHistory = useCallback(
    (artboard: Artboard) => {
      onOpenHistoryDrawer(artboard.id);
    },
    [onOpenHistoryDrawer],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: iframeRefs is a stable React RefObject
  const handlePreviewTweaks = useCallback(
    (
      artboardId: string,
      payload: {
        layer?: 'artboard' | 'board';
        css?: string;
        dataAttrs?: Record<string, string | null>;
      },
    ) => {
      const iframeEl = iframeRefs.current.get(artboardId);
      postToIframe(iframeEl?.contentWindow, { type: 'oc:preview-tweaks', ...payload });
    },
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleRevertVersion = useCallback(
    async (artboardId: string, versionId: string) => {
      const existing = artboardsRef.current.find((a) => a.id === artboardId);
      markLocalMutation(artboardId);
      const reverted = await api.revertArtboardVersion(artboardId, versionId);
      setArtboards((prev) => prev.map((a) => (a.id === artboardId ? reverted : a)));
      if (existing && existing.currentVersionId !== reverted.currentVersionId) {
        recordHistory({
          type: 'version',
          label: `Revert ${reverted.title}`,
          artboardId,
          beforeVersionId: existing.currentVersionId,
          afterVersionId: reverted.currentVersionId,
        });
      }
      setRuntimeErrors((prev) => {
        const next = { ...prev };
        delete next[artboardId];
        return next;
      });
      if (historyArtboardId === artboardId) {
        await loadVersions(artboardId);
      }
    },
    [historyArtboardId, loadVersions, markLocalMutation, recordHistory],
  );

  const handleRevertPrevious = useCallback(
    async (artboard: Artboard) => {
      const versions = await api.listArtboardVersions(artboard.id);
      const previous = [...versions].reverse().find((v) => v.id !== artboard.currentVersionId);
      if (!previous) {
        return;
      }
      await handleRevertVersion(artboard.id, previous.id);
    },
    [handleRevertVersion],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleToggleArtboardHeight = useCallback(
    async (artboard: Artboard, targetHeight: number, action: 'expand' | 'clip') => {
      const clampedHeight = clampArtboardHeight(targetHeight);
      if (clampedHeight === artboard.height) {
        return;
      }
      const prevHeight = artboard.height;
      setArtboards((prev) =>
        prev.map((a) => (a.id === artboard.id ? { ...a, height: clampedHeight } : a)),
      );
      try {
        markLocalMutation(artboard.id);
        await api.updateArtboardLayout(artboard.id, { height: clampedHeight });
        recordHistory({
          type: 'resize',
          label: action === 'expand' ? `Expand ${artboard.title}` : `Clip ${artboard.title}`,
          artboardId: artboard.id,
          before: {
            width: artboard.width,
            height: prevHeight,
            viewportPreset: artboard.viewportPreset,
          },
          after: {
            width: artboard.width,
            height: clampedHeight,
            viewportPreset: artboard.viewportPreset,
          },
        });
      } catch (err) {
        setArtboards((prev) =>
          prev.map((a) => (a.id === artboard.id ? { ...a, height: prevHeight } : a)),
        );
        showToast(err instanceof Error ? err.message : 'Failed to update artboard height', {
          variant: 'error',
        });
      }
    },
    [markLocalMutation, recordHistory, showToast],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: artboardsRef is a stable React RefObject
  const handleDeleteArtboardSingle = useCallback(
    (artboardId: string) => {
      const target = artboardsRef.current.find((a) => a.id === artboardId);
      if (target) {
        requestDeleteArtboards([target]);
      }
    },
    [requestDeleteArtboards],
  );

  return {
    exportArtboardPng,
    toggleLockArtboards,
    duplicateSnapshots,
    executeDeleteArtboards,
    requestDeleteArtboards,
    createPresetArtboard,
    createScreenshotArtboard,
    addTextNoteAt,
    performUndo,
    performUndoIfTop,
    performRedo,
    handleCopyBoardLink,
    handleCopyImplementPrompt,
    handleCopyFeedbackPrompt,
    handleCopySingleCommentPrompt,
    handleTidyRow,
    handleGroupIntoSection,
    handleRenameArtboardTitle,
    handleToggleArtboardHeight,
    handleCreateBoard,
    handleRenameBoard,
    handleRequestDeleteBoard,
    handleToggleCompare,
    handleOpenHistory,
    handlePreviewTweaks,
    handleRevertVersion,
    handleRevertPrevious,
    handleDeleteArtboardSingle,
  };
}
