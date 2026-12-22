import {
  type Dispatch,
  type MutableRefObject,
  type MouseEvent as ReactMouseEvent,
  type SetStateAction,
  useCallback,
  useRef,
} from 'react';
import type { Artboard, BoardSection, ViewportPreset } from '../../shared/types.js';
import type { ContextMenuEntry } from '../components/ContextMenu.js';
import type { BoardMeta, CanvasSection } from '../lib/board-meta.js';
import {
  buildArtboardContextMenuEntries,
  buildCanvasContextMenuEntries,
} from '../lib/canvas-menus.js';
import { type ArtboardSnapshot, snapshotArtboard } from '../lib/history.js';
import { findSharedSectionForSelection } from '../lib/section-geometry.js';
import type { SidebarPagesControl } from './useBoardPages.js';
import type { CameraState } from './useCamera.js';

export interface UseContextMenusOptions {
  activeBoardIdRef: MutableRefObject<string | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  selectedArtboardIdsRef: MutableRefObject<string[]>;
  boardMetaRef: MutableRefObject<BoardMeta>;
  clipboardRef: MutableRefObject<ArtboardSnapshot[]>;
  globalPlayAnimationsRef: MutableRefObject<boolean>;
  playingAnimationIdsRef: MutableRefObject<string[]>;
  cameraRef: MutableRefObject<CameraState>;
  isArtboardAnimating: (artboardId: string) => boolean;
  prototypeStartArtboardId?: string | null;
  onTogglePrototypeStart?: (artboardId: string, nextStart: boolean) => void;
  duplicateSnapshots: (snapshots: ArtboardSnapshot[]) => Promise<void>;
  executeDeleteArtboards: (targets: Artboard[]) => Promise<void>;
  exportArtboardPng: (artboard: Artboard, copyToClipboard?: boolean) => Promise<void>;
  handleCopyFeedbackPrompt: (scopedArtboardIds?: string[]) => Promise<void>;
  handleCopyBoardLink: () => Promise<void>;
  loadVersions: (artboardId: string) => Promise<void>;
  requestDeleteArtboards: (targets: Artboard[]) => void;
  showToast: (text: string) => void;
  toggleLockArtboards: (ids: string[]) => void;
  createPresetArtboard: (
    preset: ViewportPreset,
    position?: { x: number; y: number },
  ) => Promise<void>;
  addTextNoteAt: (x: number, y: number) => void;
  fitArtboards: (list: Artboard[], animate?: boolean) => void;
  animateCameraTo: (target: CameraState, durationMs?: number) => void;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setContextMenu: Dispatch<
    SetStateAction<{ x: number; y: number; entries: ContextMenuEntry[] } | null>
  >;
  setSingleViewArtboardId: Dispatch<SetStateAction<string | null>>;
  setGlobalPlayAnimations: Dispatch<SetStateAction<boolean>>;
  setPlayingAnimationIds: Dispatch<SetStateAction<string[]>>;
  setClipboardSnapshots: Dispatch<SetStateAction<ArtboardSnapshot[]>>;
  setHistoryArtboardId: Dispatch<SetStateAction<string | null>>;
  onOpenHistoryDrawer: (artboardId?: string) => void;
  setShowShortcutsModal: Dispatch<SetStateAction<boolean>>;
  pagesControl?: Pick<SidebarPagesControl, 'pages' | 'activePageId' | 'onMoveArtboardsToPage'>;
  sectionsRef?: MutableRefObject<BoardSection[]>;
  onGroupSection?: (targets: Artboard[]) => void;
  onUngroupSection?: (section: CanvasSection) => void;
}

export function useContextMenus(options: UseContextMenusOptions) {
  const {
    activeBoardIdRef,
    artboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    clipboardRef,
    globalPlayAnimationsRef,
    playingAnimationIdsRef,
    cameraRef,
    isArtboardAnimating,
    prototypeStartArtboardId,
    onTogglePrototypeStart,
    duplicateSnapshots,
    executeDeleteArtboards,
    exportArtboardPng,
    handleCopyFeedbackPrompt,
    handleCopyBoardLink,
    loadVersions,
    requestDeleteArtboards,
    showToast,
    toggleLockArtboards,
    createPresetArtboard,
    addTextNoteAt,
    fitArtboards,
    animateCameraTo,
    setSelectedArtboardIds,
    setContextMenu,
    setSingleViewArtboardId,
    setGlobalPlayAnimations,
    setPlayingAnimationIds,
    setClipboardSnapshots,
    onOpenHistoryDrawer,
    setShowShortcutsModal,
    pagesControl,
    sectionsRef,
    onGroupSection,
    onUngroupSection,
  } = options;

  const onGroupSectionRef = useRef(onGroupSection);
  onGroupSectionRef.current = onGroupSection;
  const onUngroupSectionRef = useRef(onUngroupSection);
  onUngroupSectionRef.current = onUngroupSection;

  const prototypeStartIdRef = useRef(prototypeStartArtboardId);
  prototypeStartIdRef.current = prototypeStartArtboardId;
  const onOpenHistoryDrawerRef = useRef(onOpenHistoryDrawer);
  onOpenHistoryDrawerRef.current = onOpenHistoryDrawer;
  const pagesControlRef = useRef(pagesControl);
  pagesControlRef.current = pagesControl;

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const openArtboardContextMenu = useCallback(
    (artboard: Artboard, e: ReactMouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const targetIds = selectedArtboardIdsRef.current.includes(artboard.id)
        ? selectedArtboardIdsRef.current
        : [artboard.id];
      if (!selectedArtboardIdsRef.current.includes(artboard.id)) {
        setSelectedArtboardIds([artboard.id]);
      }
      const targets = artboardsRef.current.filter((a) => targetIds.includes(a.id));
      const allLocked = targets.every((a) => boardMetaRef.current.lockedIds.includes(a.id));

      const sharedSection = sectionsRef
        ? findSharedSectionForSelection(targetIds, artboardsRef.current, sectionsRef.current)
        : null;

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        entries: buildArtboardContextMenuEntries({
          artboard,
          targets,
          targetIds,
          allLocked,
          isAnimating: isArtboardAnimating(artboard.id),
          isPrototypeStart: prototypeStartIdRef.current === artboard.id,
          canPaste: clipboardRef.current.length > 0,
          onOpenSingleView: setSingleViewArtboardId,
          onTogglePrototypeStart,
          onToggleAnimations: (ids) => {
            if (globalPlayAnimationsRef.current) {
              setGlobalPlayAnimations(false);
              setPlayingAnimationIds((prev) => prev.filter((id) => !ids.includes(id)));
              return;
            }
            const allPlaying = ids.every((id) => playingAnimationIdsRef.current.includes(id));
            setPlayingAnimationIds((prev) =>
              allPlaying
                ? prev.filter((id) => !ids.includes(id))
                : Array.from(new Set([...prev, ...ids])),
            );
          },
          onCut: (cutTargets) => {
            const locked = new Set(boardMetaRef.current.lockedIds);
            const unlocked = cutTargets.filter((a) => !locked.has(a.id));
            if (unlocked.length > 0) {
              setClipboardSnapshots(unlocked.map(snapshotArtboard));
              void executeDeleteArtboards(unlocked);
            }
          },
          onCopy: (copyTargets) => {
            setClipboardSnapshots(copyTargets.map(snapshotArtboard));
            showToast(
              `Copied ${copyTargets.length} ${copyTargets.length === 1 ? 'screen' : 'screens'}`,
            );
          },
          onPaste: () => void duplicateSnapshots(clipboardRef.current),
          onDuplicate: (dupTargets) => void duplicateSnapshots(dupTargets.map(snapshotArtboard)),
          onToggleLock: toggleLockArtboards,
          onDownloadPng: (targetArtboard) => void exportArtboardPng(targetArtboard, false),
          onCopyPng: (targetArtboard) => void exportArtboardPng(targetArtboard, true),
          onCopyAgentPrompt: (ids) => void handleCopyFeedbackPrompt(ids),
          onOpenHistory: (id) => {
            onOpenHistoryDrawerRef.current(id);
          },
          onDelete: requestDeleteArtboards,
          otherPages: (pagesControlRef.current?.pages ?? []).filter(
            (p) => p.id !== pagesControlRef.current?.activePageId,
          ),
          onMoveToPage: pagesControlRef.current
            ? (ids, pageId) => void pagesControlRef.current?.onMoveArtboardsToPage(ids, pageId)
            : undefined,
          sharedSection,
          onGroupSection: onGroupSectionRef.current,
          onUngroupSection: onUngroupSectionRef.current,
        }),
      });
    },
    [
      duplicateSnapshots,
      executeDeleteArtboards,
      exportArtboardPng,
      handleCopyFeedbackPrompt,
      isArtboardAnimating,
      loadVersions,
      requestDeleteArtboards,
      showToast,
      toggleLockArtboards,
    ],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React state setters are stable
  const handleCanvasContextMenu = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!activeBoardIdRef.current) {
        return;
      }
      const target = e.target as HTMLElement;
      if (target.closest('[data-artboard-id]') || target.closest('[data-text-note-id]')) {
        return;
      }
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const worldX = Math.round(
        (e.clientX - rect.left - cameraRef.current.panX) / cameraRef.current.zoom,
      );
      const worldY = Math.round(
        (e.clientY - rect.top - cameraRef.current.panY) / cameraRef.current.zoom,
      );

      const selectedIds = selectedArtboardIdsRef.current;
      const sharedSection = sectionsRef
        ? findSharedSectionForSelection(selectedIds, artboardsRef.current, sectionsRef.current)
        : null;

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        entries: buildCanvasContextMenuEntries({
          worldX,
          worldY,
          canPaste: clipboardRef.current.length > 0,
          hasArtboards: artboardsRef.current.length > 0,
          onCreateBlankArtboardAt: (x, y) => void createPresetArtboard('desktop', { x, y }),
          onAddTextNoteAt: addTextNoteAt,
          onPaste: () => void duplicateSnapshots(clipboardRef.current),
          onCopyBoardLink: () => void handleCopyBoardLink(),
          onFitArtboards: () => fitArtboards(artboardsRef.current, true),
          onResetZoom: () => animateCameraTo({ panX: 32, panY: 32, zoom: 1 }, 200),
          onOpenShortcuts: () => setShowShortcutsModal(true),
          selectedCount: selectedIds.length,
          sharedSection,
          onGroupSelectedInSection: onGroupSectionRef.current
            ? () => {
                const selected = artboardsRef.current.filter((a) => selectedIds.includes(a.id));
                onGroupSectionRef.current?.(selected);
              }
            : undefined,
          onUngroupSection: onUngroupSectionRef.current,
        }),
      });
    },
    [
      addTextNoteAt,
      animateCameraTo,
      createPresetArtboard,
      duplicateSnapshots,
      fitArtboards,
      handleCopyBoardLink,
    ],
  );

  return {
    openArtboardContextMenu,
    handleCanvasContextMenu,
  };
}
