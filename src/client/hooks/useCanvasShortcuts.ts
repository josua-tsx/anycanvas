import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useRef,
} from 'react';
import type { Artboard } from '../../shared/types.js';
import type { BoardMeta } from '../lib/board-meta.js';
import { type ArtboardSnapshot, snapshotArtboard } from '../lib/history.js';
import { syncCommentToolCursor, type ToolMode } from '../lib/iframe-bridge.js';
import type { CameraState } from './useCamera.js';

const TOOL_BY_KEY: Record<string, ToolMode> = {
  v: 'select',
  h: 'hand',
  a: 'artboard',
  s: 'section',
  c: 'comment',
  n: 'edit',
  t: 'edit',
  i: 'interact',
  f: 'flow',
};

export const DOCK_TOOL_BY_DIGIT: Record<string, ToolMode> = {
  '1': 'select',
  '2': 'hand',
  '3': 'comment',
  '4': 'edit',
  '5': 'interact',
  '6': 'flow',
};

export const ADD_SCREEN_DIGIT = '7';

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.closest('.cm-editor') !== null) {
    return true;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export interface UseCanvasShortcutsOptions {
  canvasViewportRef: MutableRefObject<HTMLElement | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  selectedArtboardIdsRef: MutableRefObject<string[]>;
  boardMetaRef: MutableRefObject<BoardMeta>;
  clipboardRef: MutableRefObject<ArtboardSnapshot[]>;
  toolModeRef: MutableRefObject<ToolMode>;
  isModalOpen: boolean;
  workspaceMode?: 'design' | 'prototype';
  readOnly?: boolean;
  hasActiveBoard?: boolean;
  onToggleRadialAdd?: () => void;
  hasActiveFloatingMenu?: () => boolean;
  onCloseActiveFloatingMenu?: () => void;
  onOpenCodeTab?: (artboardId: string) => void;
  hasActiveFlowDraft?: () => boolean;
  cancelFlowDraft?: () => void;
  animateCameraTo: (target: CameraState, durationMs?: number) => void;
  applyZoomAtClientPoint: (clientX: number, clientY: number, factor: number) => void;
  fitArtboards: (list: Artboard[], animate?: boolean) => void;
  performUndo: () => Promise<void>;
  performRedo: () => Promise<void>;
  handleCopyBoardLink: () => Promise<void>;
  toggleLockArtboards: (ids: string[]) => void;
  duplicateSnapshots: (snapshots: ArtboardSnapshot[], offset?: number) => Promise<void>;
  executeDeleteArtboards: (targets: Artboard[]) => Promise<void>;
  requestDeleteArtboards: (targets: Artboard[]) => void;
  createScreenshotArtboard: (file: File, worldPos?: { x: number; y: number }) => Promise<void>;
  showToast: (text: string) => void;
  setShowCommandPalette: Dispatch<SetStateAction<boolean>>;
  setShowShortcutsModal: Dispatch<SetStateAction<boolean>>;
  setIsSpacePressed: Dispatch<SetStateAction<boolean>>;
  setClipboardSnapshots: Dispatch<SetStateAction<ArtboardSnapshot[]>>;
  setToolMode: Dispatch<SetStateAction<ToolMode>>;
  setInlineEditWarning: Dispatch<SetStateAction<string | null>>;
  onClearContextMenu: () => void;
  setActivePinCommentId: Dispatch<SetStateAction<string | null>>;
  setHighlightedCommentId: Dispatch<SetStateAction<string | null>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  onDeleteSelectedNote?: () => boolean;
  onClearNoteSelection?: () => void;
}

export function useCanvasShortcuts(options: UseCanvasShortcutsOptions): void {
  const {
    canvasViewportRef,
    artboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    clipboardRef,
    toolModeRef,
    isModalOpen,
    workspaceMode = 'design',
    readOnly = false,
    hasActiveBoard = true,
    onToggleRadialAdd,
    hasActiveFloatingMenu,
    onCloseActiveFloatingMenu,
    onOpenCodeTab,
    hasActiveFlowDraft,
    cancelFlowDraft,
    animateCameraTo,
    applyZoomAtClientPoint,
    fitArtboards,
    performUndo,
    performRedo,
    handleCopyBoardLink,
    toggleLockArtboards,
    duplicateSnapshots,
    executeDeleteArtboards,
    requestDeleteArtboards,
    createScreenshotArtboard,
    showToast,
    setShowCommandPalette,
    setShowShortcutsModal,
    setIsSpacePressed,
    setClipboardSnapshots,
    setToolMode,
    setInlineEditWarning,
    onClearContextMenu,
    setActivePinCommentId,
    setHighlightedCommentId,
    setSelectedArtboardIds,
    onDeleteSelectedNote,
    onClearNoteSelection,
  } = options;

  const onClearContextMenuRef = useRef(onClearContextMenu);
  onClearContextMenuRef.current = onClearContextMenu;
  const onDeleteSelectedNoteRef = useRef(onDeleteSelectedNote);
  onDeleteSelectedNoteRef.current = onDeleteSelectedNote;
  const onClearNoteSelectionRef = useRef(onClearNoteSelection);
  onClearNoteSelectionRef.current = onClearNoteSelection;

  // Global keyboard shortcuts (tools, zoom, undo/redo, clipboard, command palette, help).
  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable across renders
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        return;
      }

      if (e.code === 'Space' && !isEditableKeyboardTarget(e.target)) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'BUTTON' && activeTag !== 'A') {
          e.preventDefault();
          setIsSpacePressed(true);
          document.body.classList.add('oc-space-pan');
        }
        return;
      }

      if (isEditableKeyboardTarget(e.target)) {
        return;
      }

      // Skip canvas shortcuts if a modal is open or Prototype Mode is active
      if (isModalOpen || workspaceMode === 'prototype') {
        return;
      }

      if (e.metaKey || e.ctrlKey) {
        const key = e.key.toLowerCase();
        if (key === '=' || key === '+') {
          e.preventDefault();
          const rect = canvasViewportRef.current?.getBoundingClientRect();
          if (rect) {
            applyZoomAtClientPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, 1.15);
          }
          return;
        }
        if (key === '-') {
          e.preventDefault();
          const rect = canvasViewportRef.current?.getBoundingClientRect();
          if (rect) {
            applyZoomAtClientPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
              1 / 1.15,
            );
          }
          return;
        }
        if (key === '0') {
          e.preventDefault();
          animateCameraTo({ panX: 32, panY: 32, zoom: 1 }, 200);
          return;
        }
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          void performUndo();
          return;
        }
        if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          void performRedo();
          return;
        }
        if (key === 'l' && e.altKey) {
          e.preventDefault();
          void handleCopyBoardLink();
          return;
        }
        if (key === 'l' && !e.altKey) {
          e.preventDefault();
          toggleLockArtboards(selectedArtboardIdsRef.current);
          return;
        }
        if (key === 'd') {
          e.preventDefault();
          const selected = artboardsRef.current.filter((a) =>
            selectedArtboardIdsRef.current.includes(a.id),
          );
          if (selected.length > 0) {
            void duplicateSnapshots(selected.map(snapshotArtboard));
          }
          return;
        }
        if (key === 'c') {
          const selected = artboardsRef.current.filter((a) =>
            selectedArtboardIdsRef.current.includes(a.id),
          );
          if (selected.length > 0) {
            e.preventDefault();
            setClipboardSnapshots(selected.map(snapshotArtboard));
            showToast(`Copied ${selected.length} ${selected.length === 1 ? 'screen' : 'screens'}`);
          }
          return;
        }
        if (key === 'x') {
          const locked = new Set(boardMetaRef.current.lockedIds);
          const selected = artboardsRef.current.filter(
            (a) => selectedArtboardIdsRef.current.includes(a.id) && !locked.has(a.id),
          );
          if (selected.length > 0) {
            e.preventDefault();
            setClipboardSnapshots(selected.map(snapshotArtboard));
            void executeDeleteArtboards(selected);
          }
          return;
        }
        return;
      }

      if (e.shiftKey && e.code === 'Digit1') {
        e.preventDefault();
        fitArtboards(artboardsRef.current, true);
        return;
      }
      if (e.shiftKey && e.code === 'Digit2') {
        e.preventDefault();
        const selected = artboardsRef.current.filter((a) =>
          selectedArtboardIdsRef.current.includes(a.id),
        );
        fitArtboards(selected.length > 0 ? selected : artboardsRef.current, true);
        return;
      }

      if (!e.altKey) {
        if (e.shiftKey && e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey) {
          if (selectedArtboardIdsRef.current.length === 1) {
            e.preventDefault();
            onOpenCodeTab?.(selectedArtboardIdsRef.current[0]!);
          }
          return;
        }
        if (e.key === '?' || (e.shiftKey && e.key === '/')) {
          e.preventDefault();
          setShowShortcutsModal((v) => !v);
          return;
        }
        if (!e.shiftKey) {
          const digitMode = DOCK_TOOL_BY_DIGIT[e.key];
          if (digitMode) {
            if (readOnly && (digitMode === 'edit' || digitMode === 'flow')) {
              return;
            }
            onCloseActiveFloatingMenu?.();
            syncCommentToolCursor(digitMode === 'comment');
            setToolMode(digitMode);
            setInlineEditWarning(null);
            return;
          }
          if (e.key === ADD_SCREEN_DIGIT) {
            if (hasActiveBoard && !readOnly) {
              e.preventDefault();
              onToggleRadialAdd?.();
            }
            return;
          }
          const nextMode = TOOL_BY_KEY[e.key.toLowerCase()];
          if (nextMode) {
            if (
              readOnly &&
              (nextMode === 'edit' ||
                nextMode === 'flow' ||
                nextMode === 'artboard' ||
                nextMode === 'section')
            ) {
              return;
            }
            onCloseActiveFloatingMenu?.();
            syncCommentToolCursor(nextMode === 'comment');
            setToolMode(nextMode);
            setInlineEditWarning(null);
            return;
          }
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          const selected = artboardsRef.current.filter((a) =>
            selectedArtboardIdsRef.current.includes(a.id),
          );
          if (selected.length > 0) {
            e.preventDefault();
            requestDeleteArtboards(selected);
            return;
          }
          if (onDeleteSelectedNoteRef.current?.()) {
            e.preventDefault();
          }
          return;
        }
        if (e.key === 'Escape') {
          if (hasActiveFloatingMenu?.()) {
            e.preventDefault();
            onCloseActiveFloatingMenu?.();
            return;
          }
          onClearContextMenuRef.current();
          setActivePinCommentId(null);
          setHighlightedCommentId(null);
          if (toolModeRef.current === 'flow' && hasActiveFlowDraft?.()) {
            cancelFlowDraft?.();
            return;
          }
          if (toolModeRef.current !== 'select') {
            syncCommentToolCursor(false);
            setToolMode('select');
          } else {
            setSelectedArtboardIds([]);
            onClearNoteSelectionRef.current?.();
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
        document.body.classList.remove('oc-space-pan');
      }
    };

    const onWindowBlur = () => {
      setIsSpacePressed(false);
      document.body.classList.remove('oc-space-pan');
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    animateCameraTo,
    applyZoomAtClientPoint,
    duplicateSnapshots,
    executeDeleteArtboards,
    fitArtboards,
    handleCopyBoardLink,
    isModalOpen,
    workspaceMode,
    readOnly,
    hasActiveBoard,
    performRedo,
    performUndo,
    requestDeleteArtboards,
    showToast,
    toggleLockArtboards,
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: clipboardRef is a stable React RefObject
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableKeyboardTarget(document.activeElement)) {
        return;
      }
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              void createScreenshotArtboard(file);
              return;
            }
          }
        }
      }
      if (clipboardRef.current.length > 0) {
        e.preventDefault();
        void duplicateSnapshots(clipboardRef.current);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [createScreenshotArtboard, duplicateSnapshots]);
}
