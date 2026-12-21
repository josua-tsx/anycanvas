import {
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  type Artboard,
  AUTO_STAGGER_GAP_PX,
  type BoardSection,
  MIN_SECTION_HEIGHT,
  MIN_SECTION_WIDTH,
  type UpdateBoardSectionInput,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import * as api from '../lib/api.js';
import { type BoardMeta, type CanvasSection, SECTION_COLORS } from '../lib/board-meta.js';
import { type HistoryCommand, type SectionSnapshot, snapshotBoardSection } from '../lib/history.js';
import type { ToolMode } from '../lib/iframe-bridge.js';
import {
  computeResizedSectionRect,
  isArtboardInSection,
  type SectionResizeHandle,
} from '../lib/section-geometry.js';
import { computeSnapPosition, type SnapGuide } from '../lib/snap-guides.js';
import type { CameraState } from './useCamera.js';

export type DragState =
  | {
      type: 'pan';
      startClientX: number;
      startClientY: number;
      originX: number;
      originY: number;
      currentX: number;
      currentY: number;
    }
  | {
      type: 'artboard';
      startClientX: number;
      startClientY: number;
      initialPositions: Record<string, { x: number; y: number }>;
      groupOriginBox: { x: number; y: number; width: number; height: number };
      dx: number;
      dy: number;
    }
  | {
      type: 'resize';
      artboardId: string;
      edge: 'e' | 's' | 'se';
      startClientX: number;
      startClientY: number;
      origWidth: number;
      origHeight: number;
      origPreset: ViewportPreset;
      width: number;
      height: number;
    }
  | {
      type: 'marquee';
      additive: boolean;
      initialSelected: string[];
      startClientX: number;
      startClientY: number;
      startWorldX: number;
      startWorldY: number;
      currentWorldX: number;
      currentWorldY: number;
      moved: boolean;
    }
  | {
      type: 'draw-artboard';
      startClientX: number;
      startClientY: number;
      startWorldX: number;
      startWorldY: number;
      currentWorldX: number;
      currentWorldY: number;
    }
  | {
      type: 'draw-section';
      startClientX: number;
      startClientY: number;
      startWorldX: number;
      startWorldY: number;
      currentWorldX: number;
      currentWorldY: number;
    }
  | {
      type: 'drag-section';
      sectionId: string;
      startClientX: number;
      startClientY: number;
      origSectionX: number;
      origSectionY: number;
      childOrigPositions: Record<string, { x: number; y: number }>;
      dx: number;
      dy: number;
    }
  | {
      type: 'resize-section';
      sectionId: string;
      handle: SectionResizeHandle;
      startClientX: number;
      startClientY: number;
      origRect: { x: number; y: number; width: number; height: number };
      rect: { x: number; y: number; width: number; height: number };
    }
  | {
      type: 'drag-text-note';
      noteId: string;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      dx: number;
      dy: number;
    };

export interface UseCanvasDragOptions {
  cameraRef: MutableRefObject<CameraState>;
  zoomRef: MutableRefObject<number>;
  canvasViewportRef: MutableRefObject<HTMLElement | null>;
  cancelCameraAnimationRef: MutableRefObject<(() => void) | null>;
  artboardsRef: MutableRefObject<Artboard[]>;
  selectedArtboardIdsRef: MutableRefObject<string[]>;
  boardMetaRef: MutableRefObject<BoardMeta>;
  sectionsRef: MutableRefObject<BoardSection[]>;
  activeBoardIdRef: MutableRefObject<string | null>;
  isSpacePressedRef: MutableRefObject<boolean>;
  toolModeRef: MutableRefObject<ToolMode>;
  applyCameraToDom: (next: CameraState) => void;
  setCamera: Dispatch<SetStateAction<CameraState>>;
  markLocalMutation: (artboardId: string) => void;
  recordHistory: (cmd: HistoryCommand) => void;
  updateBoardMeta: (updater: (prev: BoardMeta) => BoardMeta) => void;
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
  updateSection: (
    sectionId: string,
    patch: UpdateBoardSectionInput,
    historyLabel?: string,
    beforeSnapshot?: SectionSnapshot,
  ) => Promise<void>;
  moveSectionWithChildren: (
    sectionId: string,
    beforePos: { x: number; y: number },
    afterPos: { x: number; y: number },
    childBefore: Record<string, { x: number; y: number }>,
    childAfter: Record<string, { x: number; y: number }>,
  ) => Promise<void>;
  createPresetArtboard: (
    preset: ViewportPreset,
    position?: { x: number; y: number; width?: number; height?: number },
  ) => Promise<void>;
  addTextNoteAt: (x: number, y: number) => void;
  setArtboards: Dispatch<SetStateAction<Artboard[]>>;
  setSelectedArtboardIds: Dispatch<SetStateAction<string[]>>;
  setSelectedTextNoteId: Dispatch<SetStateAction<string | null>>;
  setEditingTextNoteId: Dispatch<SetStateAction<string | null>>;
  setToolMode: Dispatch<SetStateAction<ToolMode>>;
  onClearOverlays: () => void;
}

export function useCanvasDrag(options: UseCanvasDragOptions) {
  const {
    cameraRef,
    zoomRef,
    canvasViewportRef,
    cancelCameraAnimationRef,
    artboardsRef,
    selectedArtboardIdsRef,
    boardMetaRef,
    sectionsRef,
    activeBoardIdRef,
    isSpacePressedRef,
    toolModeRef,
    applyCameraToDom,
    setCamera,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    createSection,
    updateSection,
    moveSectionWithChildren,
    createPresetArtboard,
    addTextNoteAt,
    setArtboards,
    setSelectedArtboardIds,
    setSelectedTextNoteId,
    setEditingTextNoteId,
    setToolMode,
    onClearOverlays,
  } = options;

  const [dragState, setDragState] = useState<DragState | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const callbacksRef = useRef({
    applyCameraToDom,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    createSection,
    updateSection,
    moveSectionWithChildren,
    createPresetArtboard,
    onClearOverlays,
  });
  callbacksRef.current = {
    applyCameraToDom,
    markLocalMutation,
    recordHistory,
    updateBoardMeta,
    createSection,
    updateSection,
    moveSectionWithChildren,
    createPresetArtboard,
    onClearOverlays,
  };

  const cancelDrag = useCallback(() => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
    setDragState(null);
    setSnapGuides([]);
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React setters are stable across renders
  const beginDrag = useCallback(
    (initial: DragState, captureEl?: HTMLElement | null, pointerId?: number) => {
      dragCleanupRef.current?.();
      cancelCameraAnimationRef.current?.();
      let latest = initial;
      let currentGuides: SnapGuide[] = [];
      document.body.classList.add('oc-dragging');
      if (captureEl && pointerId !== undefined) {
        try {
          captureEl.setPointerCapture(pointerId);
        } catch {
          // Ignore if pointer capture is unavailable for synthetic events.
        }
      }
      setDragState(latest);

      const onPointerMove = (e: PointerEvent) => {
        const dx = e.clientX - latest.startClientX;
        const dy = e.clientY - latest.startClientY;

        if (latest.type === 'pan') {
          const nextPanX = latest.originX + dx;
          const nextPanY = latest.originY + dy;
          callbacksRef.current.applyCameraToDom({
            ...cameraRef.current,
            panX: nextPanX,
            panY: nextPanY,
          });
        } else if (latest.type === 'artboard') {
          let worldDx = Math.round(dx / zoomRef.current);
          let worldDy = Math.round(dy / zoomRef.current);

          if (!e.metaKey && !e.ctrlKey) {
            const movingIds = new Set(Object.keys(latest.initialPositions));
            const others = artboardsRef.current
              .filter((a) => !movingIds.has(a.id))
              .map((a) => ({ id: a.id, x: a.x, y: a.y, width: a.width, height: a.height }));
            const candidateBox = {
              x: latest.groupOriginBox.x + worldDx,
              y: latest.groupOriginBox.y + worldDy,
              width: latest.groupOriginBox.width,
              height: latest.groupOriginBox.height,
            };
            const snapped = computeSnapPosition(
              candidateBox,
              others,
              8 / Math.max(zoomRef.current, 0.1),
              AUTO_STAGGER_GAP_PX,
            );
            worldDx = Math.round(snapped.x - latest.groupOriginBox.x);
            worldDy = Math.round(snapped.y - latest.groupOriginBox.y);
            currentGuides = snapped.guides;
            setSnapGuides(snapped.guides);
          } else if (currentGuides.length > 0) {
            currentGuides = [];
            setSnapGuides([]);
          }

          latest = { ...latest, dx: worldDx, dy: worldDy };
          setDragState(latest);
        } else if (latest.type === 'resize') {
          const worldDx = Math.round(dx / zoomRef.current);
          const worldDy = Math.round(dy / zoomRef.current);
          const width =
            latest.edge === 'e' || latest.edge === 'se'
              ? Math.max(240, Math.round(latest.origWidth + worldDx))
              : latest.origWidth;
          const height =
            latest.edge === 's' || latest.edge === 'se'
              ? Math.max(200, Math.round(latest.origHeight + worldDy))
              : latest.origHeight;
          latest = { ...latest, width, height };
          setDragState(latest);
        } else if (
          latest.type === 'marquee' ||
          latest.type === 'draw-artboard' ||
          latest.type === 'draw-section'
        ) {
          const viewportRect = canvasViewportRef.current?.getBoundingClientRect();
          if (!viewportRect) {
            return;
          }
          const cam = cameraRef.current;
          const currentWorldX = (e.clientX - viewportRect.left - cam.panX) / cam.zoom;
          const currentWorldY = (e.clientY - viewportRect.top - cam.panY) / cam.zoom;

          if (latest.type === 'marquee') {
            const moved = latest.moved || Math.hypot(dx, dy) >= 4;
            latest = { ...latest, currentWorldX, currentWorldY, moved };
            setDragState(latest);
            if (moved) {
              const minX = Math.min(latest.startWorldX, currentWorldX);
              const minY = Math.min(latest.startWorldY, currentWorldY);
              const maxX = Math.max(latest.startWorldX, currentWorldX);
              const maxY = Math.max(latest.startWorldY, currentWorldY);
              const hitIds = artboardsRef.current
                .filter(
                  (a) =>
                    a.x <= maxX && a.x + a.width >= minX && a.y <= maxY && a.y + a.height >= minY,
                )
                .map((a) => a.id);
              if (latest.additive) {
                const merged = Array.from(new Set([...latest.initialSelected, ...hitIds]));
                setSelectedArtboardIds(merged);
              } else {
                setSelectedArtboardIds(hitIds);
              }
            }
          } else {
            latest = { ...latest, currentWorldX, currentWorldY };
            setDragState(latest);
          }
        } else if (latest.type === 'drag-section') {
          const worldDx = Math.round(dx / zoomRef.current);
          const worldDy = Math.round(dy / zoomRef.current);
          latest = { ...latest, dx: worldDx, dy: worldDy };
          setDragState(latest);
        } else if (latest.type === 'resize-section') {
          const worldDx = dx / zoomRef.current;
          const worldDy = dy / zoomRef.current;
          const rect = computeResizedSectionRect(latest.origRect, latest.handle, worldDx, worldDy);
          latest = { ...latest, rect };
          setDragState(latest);
        } else if (latest.type === 'drag-text-note') {
          const worldDx = Math.round(dx / zoomRef.current);
          const worldDy = Math.round(dy / zoomRef.current);
          latest = { ...latest, dx: worldDx, dy: worldDy };
          setDragState(latest);
        }
      };

      const onPointerUp = () => {
        cleanup();
        setDragState(null);
        setSnapGuides([]);

        if (latest.type === 'pan') {
          setCamera({ ...cameraRef.current });
        } else if (latest.type === 'artboard' && (latest.dx !== 0 || latest.dy !== 0)) {
          const { initialPositions, dx: worldDx, dy: worldDy } = latest;
          const after: Record<string, { x: number; y: number }> = {};
          for (const [id, init] of Object.entries(initialPositions)) {
            after[id] = { x: init.x + worldDx, y: init.y + worldDy };
          }
          callbacksRef.current.recordHistory({
            type: 'move',
            label: Object.keys(initialPositions).length === 1 ? 'Move screen' : 'Move screens',
            before: initialPositions,
            after,
          });
          setArtboards((prev) => prev.map((a) => (after[a.id] ? { ...a, ...after[a.id]! } : a)));
          void Promise.all(
            Object.entries(after).map(([id, pos]) => {
              callbacksRef.current.markLocalMutation(id);
              return api.updateArtboardLayout(id, { x: pos.x, y: pos.y });
            }),
          );
        } else if (
          latest.type === 'resize' &&
          (latest.width !== latest.origWidth || latest.height !== latest.origHeight)
        ) {
          const { artboardId, width, height, origWidth, origHeight, origPreset } = latest;
          callbacksRef.current.recordHistory({
            type: 'resize',
            label: 'Resize screen',
            artboardId,
            before: { width: origWidth, height: origHeight, viewportPreset: origPreset },
            after: { width, height, viewportPreset: origPreset },
          });
          callbacksRef.current.markLocalMutation(artboardId);
          setArtboards((prev) =>
            prev.map((a) => (a.id === artboardId ? { ...a, width, height } : a)),
          );
          void api.updateArtboardLayout(artboardId, { width, height });
        } else if (latest.type === 'marquee' && !latest.moved && !latest.additive) {
          setSelectedArtboardIds([]);
        } else if (latest.type === 'draw-artboard') {
          const x = Math.round(Math.min(latest.startWorldX, latest.currentWorldX));
          const y = Math.round(Math.min(latest.startWorldY, latest.currentWorldY));
          const rawW = Math.round(Math.abs(latest.currentWorldX - latest.startWorldX));
          const rawH = Math.round(Math.abs(latest.currentWorldY - latest.startWorldY));
          const isClick = rawW < 24 && rawH < 24;
          const width = isClick ? VIEWPORT_WIDTHS.desktop : Math.max(240, rawW);
          const height = isClick ? 800 : Math.max(200, rawH);
          const preset: ViewportPreset =
            width <= 460 ? 'mobile' : width <= 900 ? 'tablet' : 'desktop';
          setToolMode('select');
          void callbacksRef.current.createPresetArtboard(preset, { x, y, width, height });
        } else if (latest.type === 'draw-section') {
          const x = Math.round(Math.min(latest.startWorldX, latest.currentWorldX));
          const y = Math.round(Math.min(latest.startWorldY, latest.currentWorldY));
          const rawW = Math.round(Math.abs(latest.currentWorldX - latest.startWorldX));
          const rawH = Math.round(Math.abs(latest.currentWorldY - latest.startWorldY));
          setToolMode('select');
          if (rawW < 40 || rawH < 40) {
            return;
          }
          const width = Math.max(MIN_SECTION_WIDTH, rawW);
          const height = Math.max(MIN_SECTION_HEIGHT, rawH);
          const prevSections = sectionsRef.current;
          const title = `Section ${prevSections.length + 1}`;
          const color = SECTION_COLORS[prevSections.length % SECTION_COLORS.length]!;
          void callbacksRef.current.createSection(
            { title, x, y, width, height, color },
            `Create section "${title}"`,
          );
        } else if (latest.type === 'drag-section' && (latest.dx !== 0 || latest.dy !== 0)) {
          const {
            sectionId,
            origSectionX,
            origSectionY,
            childOrigPositions,
            dx: worldDx,
            dy: worldDy,
          } = latest;
          const afterChildren: Record<string, { x: number; y: number }> = {};
          for (const [id, init] of Object.entries(childOrigPositions)) {
            afterChildren[id] = { x: init.x + worldDx, y: init.y + worldDy };
          }
          void callbacksRef.current.moveSectionWithChildren(
            sectionId,
            { x: origSectionX, y: origSectionY },
            { x: origSectionX + worldDx, y: origSectionY + worldDy },
            childOrigPositions,
            afterChildren,
          );
        } else if (
          latest.type === 'resize-section' &&
          (latest.rect.x !== latest.origRect.x ||
            latest.rect.y !== latest.origRect.y ||
            latest.rect.width !== latest.origRect.width ||
            latest.rect.height !== latest.origRect.height)
        ) {
          const { sectionId, rect } = latest;
          const existing = sectionsRef.current.find((s) => s.id === sectionId);
          const beforeSnap: SectionSnapshot | undefined = existing
            ? snapshotBoardSection(existing)
            : undefined;
          void callbacksRef.current.updateSection(sectionId, rect, 'Resize section', beforeSnap);
        } else if (latest.type === 'drag-text-note' && (latest.dx !== 0 || latest.dy !== 0)) {
          const prevNotes = boardMetaRef.current.textNotes;
          const noteId = latest.noteId;
          const nextX = latest.origX + latest.dx;
          const nextY = latest.origY + latest.dy;
          const nextNotes = prevNotes.map((n) =>
            n.id === noteId ? { ...n, x: nextX, y: nextY } : n,
          );
          callbacksRef.current.recordHistory({
            type: 'text-notes',
            label: 'Move text note',
            before: prevNotes,
            after: nextNotes,
          });
          callbacksRef.current.updateBoardMeta((prev) => ({ ...prev, textNotes: nextNotes }));
        }
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && latest.type === 'draw-section') {
          e.preventDefault();
          e.stopPropagation();
          cleanup();
          setDragState(null);
          setSnapGuides([]);
          setToolMode('select');
        }
      };

      const cleanup = () => {
        document.body.classList.remove('oc-dragging');
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        window.removeEventListener('keydown', onKeyDown, true);
        if (dragCleanupRef.current === cleanup) {
          dragCleanupRef.current = null;
        }
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [],
  );

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    callbacksRef.current.onClearOverlays();

    if (
      e.button === 1 ||
      (e.button === 0 && (isSpacePressedRef.current || toolModeRef.current === 'hand'))
    ) {
      e.preventDefault();
      beginDrag(
        {
          type: 'pan',
          startClientX: e.clientX,
          startClientY: e.clientY,
          originX: cameraRef.current.panX,
          originY: cameraRef.current.panY,
          currentX: cameraRef.current.panX,
          currentY: cameraRef.current.panY,
        },
        e.currentTarget,
        e.pointerId,
      );
      return;
    }

    const target = e.target as HTMLElement;
    if (
      target.closest('[data-artboard-id]') ||
      target.closest('[data-section-id]') ||
      target.closest('[data-text-note-id]')
    ) {
      return;
    }

    setSelectedTextNoteId(null);
    setEditingTextNoteId(null);

    if (e.button !== 0 || !activeBoardIdRef.current) {
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const startWorldX = (e.clientX - rect.left - cameraRef.current.panX) / cameraRef.current.zoom;
    const startWorldY = (e.clientY - rect.top - cameraRef.current.panY) / cameraRef.current.zoom;

    if (toolModeRef.current === 'edit') {
      e.preventDefault();
      addTextNoteAt(startWorldX, startWorldY);
      setToolMode('select');
      return;
    }

    if (toolModeRef.current === 'artboard' || toolModeRef.current === 'section') {
      beginDrag(
        {
          type: toolModeRef.current === 'section' ? 'draw-section' : 'draw-artboard',
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWorldX,
          startWorldY,
          currentWorldX: startWorldX,
          currentWorldY: startWorldY,
        },
        e.currentTarget,
        e.pointerId,
      );
      return;
    }

    if (toolModeRef.current === 'flow') {
      return;
    }

    beginDrag(
      {
        type: 'marquee',
        additive: e.shiftKey,
        initialSelected: selectedArtboardIdsRef.current,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWorldX,
        startWorldY,
        currentWorldX: startWorldX,
        currentWorldY: startWorldY,
        moved: false,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs and React setters are stable across renders
  const handleStartArtboardDrag = useCallback(
    (artboard: Artboard, e: ReactPointerEvent<HTMLDivElement>) => {
      callbacksRef.current.onClearOverlays();

      if (
        e.button === 1 ||
        (e.button === 0 && (isSpacePressedRef.current || toolModeRef.current === 'hand'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        beginDrag(
          {
            type: 'pan',
            startClientX: e.clientX,
            startClientY: e.clientY,
            originX: cameraRef.current.panX,
            originY: cameraRef.current.panY,
            currentX: cameraRef.current.panX,
            currentY: cameraRef.current.panY,
          },
          e.currentTarget,
          e.pointerId,
        );
        return;
      }

      if (e.button !== 0 || toolModeRef.current === 'flow') {
        return;
      }

      if (toolModeRef.current === 'artboard' || toolModeRef.current === 'section') {
        const viewportRect = canvasViewportRef.current?.getBoundingClientRect();
        if (!viewportRect) {
          return;
        }
        e.stopPropagation();
        const startWorldX =
          (e.clientX - viewportRect.left - cameraRef.current.panX) / cameraRef.current.zoom;
        const startWorldY =
          (e.clientY - viewportRect.top - cameraRef.current.panY) / cameraRef.current.zoom;
        beginDrag(
          {
            type: toolModeRef.current === 'section' ? 'draw-section' : 'draw-artboard',
            startClientX: e.clientX,
            startClientY: e.clientY,
            startWorldX,
            startWorldY,
            currentWorldX: startWorldX,
            currentWorldY: startWorldY,
          },
          e.currentTarget,
          e.pointerId,
        );
        return;
      }

      e.stopPropagation();

      const currentSelected = selectedArtboardIdsRef.current;
      let nextSelected: string[];
      if (e.shiftKey) {
        nextSelected = currentSelected.includes(artboard.id)
          ? currentSelected.filter((id) => id !== artboard.id)
          : [...currentSelected, artboard.id];
      } else if (currentSelected.includes(artboard.id)) {
        nextSelected = currentSelected;
      } else {
        nextSelected = [artboard.id];
      }
      setSelectedArtboardIds(nextSelected);

      if (!nextSelected.includes(artboard.id)) {
        return;
      }

      const locked = new Set(boardMetaRef.current.lockedIds);
      if (locked.has(artboard.id)) {
        return;
      }

      const initialPositions: Record<string, { x: number; y: number }> = {};
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const a of artboardsRef.current) {
        if (nextSelected.includes(a.id) && !locked.has(a.id)) {
          initialPositions[a.id] = { x: a.x, y: a.y };
          minX = Math.min(minX, a.x);
          minY = Math.min(minY, a.y);
          maxX = Math.max(maxX, a.x + a.width);
          maxY = Math.max(maxY, a.y + a.height);
        }
      }
      if (Object.keys(initialPositions).length === 0) {
        return;
      }

      beginDrag(
        {
          type: 'artboard',
          startClientX: e.clientX,
          startClientY: e.clientY,
          initialPositions,
          groupOriginBox: {
            x: minX,
            y: minY,
            width: Math.max(1, maxX - minX),
            height: Math.max(1, maxY - minY),
          },
          dx: 0,
          dy: 0,
        },
        e.currentTarget,
        e.pointerId,
      );
    },
    [beginDrag],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable across renders
  const handleStartResize = useCallback(
    (artboard: Artboard, edge: 'e' | 's' | 'se', e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || boardMetaRef.current.lockedIds.includes(artboard.id)) {
        return;
      }
      e.stopPropagation();
      beginDrag(
        {
          type: 'resize',
          artboardId: artboard.id,
          edge,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origWidth: artboard.width,
          origHeight: artboard.height,
          origPreset: artboard.viewportPreset,
          width: artboard.width,
          height: artboard.height,
        },
        e.currentTarget,
        e.pointerId,
      );
    },
    [beginDrag],
  );

  const handleStartSectionDrag = (section: CanvasSection, e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isSpacePressedRef.current || toolModeRef.current === 'hand') {
      return;
    }
    e.stopPropagation();
    const locked = new Set(boardMetaRef.current.lockedIds);
    const childOrigPositions: Record<string, { x: number; y: number }> = {};
    for (const a of artboardsRef.current) {
      if (locked.has(a.id)) {
        continue;
      }
      if (isArtboardInSection(a, section)) {
        childOrigPositions[a.id] = { x: a.x, y: a.y };
      }
    }
    beginDrag(
      {
        type: 'drag-section',
        sectionId: section.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origSectionX: section.x,
        origSectionY: section.y,
        childOrigPositions,
        dx: 0,
        dy: 0,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  const handleStartSectionResize = (
    section: CanvasSection,
    handle: SectionResizeHandle,
    e: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (e.button !== 0 || isSpacePressedRef.current || toolModeRef.current === 'hand') {
      return;
    }
    e.stopPropagation();
    const origRect = { x: section.x, y: section.y, width: section.width, height: section.height };
    beginDrag(
      {
        type: 'resize-section',
        sectionId: section.id,
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origRect,
        rect: origRect,
      },
      e.currentTarget,
      e.pointerId,
    );
  };

  return {
    dragState,
    snapGuides,
    setSnapGuides,
    cancelDrag,
    beginDrag,
    handleCanvasPointerDown,
    handleStartArtboardDrag,
    handleStartResize,
    handleStartSectionDrag,
    handleStartSectionResize,
  };
}

export function projectDisplayedArtboards(
  artboards: Artboard[],
  dragState: DragState | null,
): Artboard[] {
  if (dragState?.type === 'artboard') {
    return artboards.map((a) => {
      const init = dragState.initialPositions[a.id];
      return init ? { ...a, x: init.x + dragState.dx, y: init.y + dragState.dy } : a;
    });
  }
  if (dragState?.type === 'resize') {
    return artboards.map((a) =>
      a.id === dragState.artboardId
        ? { ...a, width: dragState.width, height: dragState.height }
        : a,
    );
  }
  if (dragState?.type === 'drag-section') {
    return artboards.map((a) => {
      const init = dragState.childOrigPositions[a.id];
      return init ? { ...a, x: init.x + dragState.dx, y: init.y + dragState.dy } : a;
    });
  }
  return artboards;
}

export function projectDisplayedSections<T extends CanvasSection>(
  sections: T[],
  dragState: DragState | null,
): T[] {
  if (dragState?.type === 'drag-section') {
    return sections.map((s) =>
      s.id === dragState.sectionId
        ? {
            ...s,
            x: dragState.origSectionX + dragState.dx,
            y: dragState.origSectionY + dragState.dy,
          }
        : s,
    );
  }
  if (dragState?.type === 'resize-section') {
    return sections.map((s) => (s.id === dragState.sectionId ? { ...s, ...dragState.rect } : s));
  }
  return sections;
}

export function computeSelectionGroupBox(
  selectedArtboards: Artboard[],
): { x: number; y: number; width: number; height: number } | null {
  if (selectedArtboards.length === 0) {
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const a of selectedArtboards) {
    minX = Math.min(minX, a.x);
    minY = Math.min(minY, a.y);
    maxX = Math.max(maxX, a.x + a.width);
    maxY = Math.max(maxY, a.y + a.height);
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}
