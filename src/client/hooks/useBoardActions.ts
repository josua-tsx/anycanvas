import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import {
  type Artboard,
  type ArtboardAuditReport,
  AUTO_STAGGER_GAP_PX,
  type Board,
  type Comment,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import {
  type BoardMeta,
  type CanvasSection,
  type CanvasTextNote,
  SECTION_COLORS,
  TEXT_NOTE_COLORS,
} from '../lib/board-meta.js';
import { slugFileBase } from '../lib/canvas-menus.js';
import { buildFeedbackPrompt, buildSingleCommentPrompt } from '../lib/feedback-prompt.js';
import {
  type ArtboardSnapshot,
  type HistoryCommand,
  type HistoryStack,
  remapHistoryArtboardId,
  snapshotArtboard,
} from '../lib/history.js';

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
  artboardsRef: MutableRefObject<Artboard[]>;
  commentsRef: MutableRefObject<Comment[]>;
  boardMetaRef: MutableRefObject<BoardMeta>;
  historyRef: MutableRefObject<HistoryStack>;
  pendingLocalCreateCountRef: MutableRefObject<number>;
  markLocalMutation: (artboardId: string) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
  loadBoards: (selectBoardId?: string | null) => Promise<void>;
  loadArtboards: (boardId: string | null) => Promise<void>;
  loadVersions: (artboardId: string) => Promise<void>;
  historyArtboardId: string | null;
  fitArtboards: (list: Artboard[], animate?: boolean) => void;
  showToast: (text: string) => void;
  setBoards: Dispatch<SetStateAction<Board[]>>;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setSelectedTextNoteId: Dispatch<SetStateAction<string | null>>;
  setEditingTextNoteId: Dispatch<SetStateAction<string | null>>;
  setHistoryStack: Dispatch<SetStateAction<HistoryStack>>;
  setCopiedPrompt: Dispatch<SetStateAction<boolean>>;
  setCompareIds: Dispatch<SetStateAction<string[]>>;
  setHistoryArtboardId: Dispatch<SetStateAction<string | null>>;
  onOpenHistoryDrawer: () => void;
  setRuntimeErrors: Dispatch<SetStateAction<Record<string, string>>>;
  setConfirmDelete: Dispatch<
    SetStateAction<
      { type: 'board'; board: Board } | { type: 'artboards'; artboards: Artboard[] } | null
    >
  >;
}

export function useBoardActions(options: UseBoardActionsOptions) {
  const {
    boards,
    iframeRefs,
    pendingPngRequestsRef,
    activeBoardIdRef,
    artboardsRef,
    commentsRef,
    boardMetaRef,
    historyRef,
    pendingLocalCreateCountRef,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    loadBoards,
    loadArtboards,
    loadVersions,
    historyArtboardId,
    fitArtboards,
    showToast,
    setBoards,
    setArtboards,
    setSelectedArtboardIds,
    setSelectedTextNoteId,
    setEditingTextNoteId,
    setHistoryStack,
    setCopiedPrompt,
    setCompareIds,
    setHistoryArtboardId,
    onOpenHistoryDrawer,
    setRuntimeErrors,
    setConfirmDelete,
  } = options;

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable React RefObjects passed from App
  const exportArtboardPng = useCallback(
    async (artboard: Artboard, copyToClipboard = false) => {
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
        iframe.contentWindow!.postMessage(
          {
            type: 'oc:export-png',
            requestId,
            width: artboard.width,
            height: artboard.height,
          },
          '*',
        );
      });

      if (!result.dataUrl) {
        showToast(result.error ?? 'Could not export PNG.');
        return;
      }

      if (copyToClipboard) {
        try {
          const blob = await (await fetch(result.dataUrl)).blob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          showToast(`Copied PNG for "${artboard.title}"`);
        } catch {
          showToast('Clipboard PNG copy not permitted; try Download PNG instead.');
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
    },
    [showToast],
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
          const created = await api.createArtboard(boardId, {
            title: `${snap.title} copy`,
            html: snap.html,
            tokensCss: snap.tokensCss,
            tweakControls: snap.tweakControls,
            x: Math.round(snap.x + offset),
            y: Math.round(snap.y + offset),
            width: snap.width,
            height: snap.height,
            viewportPreset: snap.viewportPreset,
            source: snap.source,
            note: 'Duplicated',
          });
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
      recordHistory({
        type: 'delete',
        label:
          deletable.length === 1
            ? `Delete ${deletable[0]!.title}`
            : `Delete ${deletable.length} artboards`,
        snapshots,
      });
      for (const a of deletable) {
        markLocalMutation(a.id);
        await api.deleteArtboard(a.id);
      }
      if (activeBoardIdRef.current) {
        await loadArtboards(activeBoardIdRef.current);
      }
    },
    [loadArtboards, markLocalMutation, recordHistory, showToast],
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
      const height = position?.height ?? 800;
      pendingLocalCreateCountRef.current += 1;
      let created: Artboard;
      try {
        created = await api.createArtboard(boardId, {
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

      const asset = await api.uploadImageAsset(prepared.dataUrl);
      const displayW = Math.min(1280, Math.max(320, Math.round(prepared.width)));
      const displayH = Math.min(
        1600,
        Math.max(200, Math.round((prepared.height / Math.max(1, prepared.width)) * displayW)),
      );
      const preset: ViewportPreset =
        displayW <= 460 ? 'mobile' : displayW <= 900 ? 'tablet' : 'desktop';
      const num = artboardsRef.current.length + 1;
      const title = `Screenshot ${num}`;
      const absUrl = `${window.location.origin}${asset.url}`;
      const html = `<div class="w-full h-full bg-[#100e0c] flex items-center justify-center"><img src="${absUrl}" crossorigin="anonymous" data-asset-path="${asset.filePath}" alt="${title}" class="w-full h-full object-contain block" /></div>`;

      pendingLocalCreateCountRef.current += 1;
      let created: Artboard;
      try {
        created = await api.createArtboard(boardId, {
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
            const recreated = await api.createArtboard(boardId, {
              ...entry.snapshot,
              note: 'Restored via Undo',
            });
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
          const recreated = await api.createArtboard(boardId, {
            ...cmd.snapshot,
            note: 'Redid create',
          });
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: activeBoardIdRef is a stable React RefObject
  const handleCopyBoardLink = useCallback(async () => {
    if (!activeBoardIdRef.current) {
      return;
    }
    const url = `${window.location.origin}/#board=${encodeURIComponent(activeBoardIdRef.current)}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Copied link to board');
    } catch {
      showToast(url);
    }
  }, [showToast]);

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
        auditMap[art.id] = auditArtboardStatic(art, board.tokensCss);
      }
      const prompt = buildFeedbackPrompt({
        board,
        openComments,
        artboards: artboardsRef.current,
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
      const prevSections = boardMetaRef.current.sections;
      const nextSection: CanvasSection = {
        id: `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Flow ${prevSections.length + 1}`,
        x: Math.round(minX - 40),
        y: Math.round(minY - 64),
        width: Math.round(maxX - minX + 80),
        height: Math.round(maxY - minY + 104),
        color: SECTION_COLORS[prevSections.length % SECTION_COLORS.length]!,
      };
      const nextSections = [...prevSections, nextSection];
      recordHistory({
        type: 'sections',
        label: `Group "${nextSection.title}"`,
        before: prevSections,
        after: nextSections,
      });
      updateBoardMeta((prev) => ({ ...prev, sections: nextSections }));
      showToast(`Created section "${nextSection.title}"`);
    },
    [recordHistory, showToast, updateBoardMeta],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: artboardsRef and setArtboards are stable
  const handleRenameArtboardTitle = useCallback(
    async (artboardId: string, newTitle: string) => {
      const existing = artboardsRef.current.find((a) => a.id === artboardId);
      if (!existing || existing.title === newTitle) {
        return;
      }
      markLocalMutation(artboardId);
      const updated = await api.updateArtboard(artboardId, { title: newTitle });
      setArtboards((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      recordHistory({
        type: 'rename',
        label: `Rename "${existing.title}"`,
        artboardId,
        beforeTitle: existing.title,
        afterTitle: newTitle,
      });
    },
    [markLocalMutation, recordHistory],
  );

  const handleCreateBoard = useCallback(
    async (name: string) => {
      const created = await api.createBoard({ name });
      await loadBoards(created.id);
    },
    [loadBoards],
  );

  const handleRenameBoard = useCallback(
    async (boardId: string, name: string) => {
      await api.updateBoard(boardId, { name });
      await loadBoards(boardId);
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: artboardsRef and setArtboards are stable
  const handleChangeViewport = useCallback(
    async (artboardId: string, preset: ViewportPreset) => {
      const existing = artboardsRef.current.find((a) => a.id === artboardId);
      markLocalMutation(artboardId);
      const updated = await api.updateArtboardLayout(artboardId, { viewportPreset: preset });
      setArtboards((prev) => prev.map((a) => (a.id === artboardId ? updated : a)));
      if (existing) {
        recordHistory({
          type: 'resize',
          label: `Viewport ${preset} on ${updated.title}`,
          artboardId,
          before: {
            width: existing.width,
            height: existing.height,
            viewportPreset: existing.viewportPreset,
          },
          after: {
            width: updated.width,
            height: updated.height,
            viewportPreset: updated.viewportPreset,
          },
        });
      }
    },
    [markLocalMutation, recordHistory],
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: setHistoryArtboardId is a stable state setter
  const handleOpenHistory = useCallback(
    (artboard: Artboard) => {
      setHistoryArtboardId(artboard.id);
      onOpenHistoryDrawer();
      void loadVersions(artboard.id);
    },
    [loadVersions, onOpenHistoryDrawer],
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
      iframeEl?.contentWindow?.postMessage({ type: 'oc:preview-tweaks', ...payload }, '*');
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
    performRedo,
    handleCopyBoardLink,
    handleCopyFeedbackPrompt,
    handleCopySingleCommentPrompt,
    handleTidyRow,
    handleGroupIntoSection,
    handleRenameArtboardTitle,
    handleCreateBoard,
    handleRenameBoard,
    handleRequestDeleteBoard,
    handleChangeViewport,
    handleToggleCompare,
    handleOpenHistory,
    handlePreviewTweaks,
    handleRevertVersion,
    handleRevertPrevious,
    handleDeleteArtboardSingle,
  };
}
