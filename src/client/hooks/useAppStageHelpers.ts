import type { DragEvent, RefObject } from 'react';
import { useMemo } from 'react';
import type { Artboard, Board, Flow } from '../../shared/types.js';
import { DEFAULT_SECTION_HEIGHT, DEFAULT_SECTION_WIDTH } from '../../shared/types.js';
import type { CommandPaletteAction } from '../components/CommandPalette.js';
import { buildCommandPaletteActions, type RightDrawerKind } from '../lib/canvas-menus.js';
import { computeFlowArrowGeometry } from '../lib/flow-geometry.js';
import type { ToolMode } from '../lib/iframe-bridge.js';

export function resolveEffectiveShowFlowArrows(
  pinned: boolean,
  toolMode: ToolMode,
  rightDrawer: RightDrawerKind,
): boolean {
  return pinned || toolMode === 'flow' || rightDrawer === 'flows';
}

export interface UseCommandPaletteActionsOptions {
  artboards: Artboard[];
  boards: Board[];
  selectedArtboardIds: string[];
  sidebarCollapsed: boolean;
  setSelectedArtboardIds: (ids: string[]) => void;
  fitArtboards: (list: Artboard[], animate?: boolean) => void;
  guardedSelectBoard: (boardId: string) => void;
  animateCameraTo: (cam: { panX: number; panY: number; zoom: number }, duration?: number) => void;
  createPresetArtboard: (preset: 'desktop' | 'tablet' | 'mobile') => Promise<void>;
  handleInspectArtboard: (target: Artboard, tab?: 'tweaks' | 'code' | 'audit') => void;
  guardedSetRightDrawer: (kind: RightDrawerKind) => void;
  openDesignSystem: () => void;
  toggleFlowArrows: () => void;
  openShortcuts: () => void;
}

/**
 * Memoizes command palette actions for the studio shell so `App.tsx` stays concise.
 */
export function useAppCommandPaletteActions({
  artboards,
  boards,
  selectedArtboardIds,
  sidebarCollapsed,
  setSelectedArtboardIds,
  fitArtboards,
  guardedSelectBoard,
  animateCameraTo,
  createPresetArtboard,
  handleInspectArtboard,
  guardedSetRightDrawer,
  openDesignSystem,
  toggleFlowArrows,
  openShortcuts,
}: UseCommandPaletteActionsOptions): CommandPaletteAction[] {
  return useMemo(
    () =>
      buildCommandPaletteActions({
        artboards,
        boards,
        onSelectAndFitArtboard: (a) => {
          setSelectedArtboardIds([a.id]);
          fitArtboards([a], true);
        },
        onSelectBoard: guardedSelectBoard,
        onFitAll: () => fitArtboards(artboards, true),
        onResetZoom: () =>
          animateCameraTo({ panX: sidebarCollapsed ? 32 : 272, panY: 76, zoom: 1 }, 200),
        onCreatePreset: (preset) => void createPresetArtboard(preset),
        onOpenDrawer: (kind) => {
          if (kind === 'artboard-inspect') {
            const target =
              artboards.find((a) => selectedArtboardIds.includes(a.id)) ?? artboards[0];
            if (target) {
              handleInspectArtboard(target, 'tweaks');
            }
            return;
          }
          guardedSetRightDrawer(kind);
        },
        onOpenDesignSystem: openDesignSystem,
        onToggleFlowArrows: toggleFlowArrows,
        onOpenShortcuts: openShortcuts,
      }),
    [
      animateCameraTo,
      artboards,
      boards,
      createPresetArtboard,
      fitArtboards,
      guardedSelectBoard,
      guardedSetRightDrawer,
      handleInspectArtboard,
      openDesignSystem,
      openShortcuts,
      selectedArtboardIds,
      setSelectedArtboardIds,
      sidebarCollapsed,
      toggleFlowArrows,
    ],
  );
}

/**
 * Computes screen-space anchor coordinates for the currently selected flow popover.
 */
export function useSelectedFlowAnchor(
  flows: readonly Flow[],
  selectedFlowId: string | null,
  displayedArtboards: readonly Artboard[],
  camera: { panX: number; panY: number; zoom: number },
  canvasViewportRef: RefObject<HTMLElement | null>,
): { selectedFlow: Flow | null; selectedFlowAnchor: { x: number; y: number } | null } {
  const selectedFlow = useMemo(
    () => (selectedFlowId ? (flows.find((f) => f.id === selectedFlowId) ?? null) : null),
    [flows, selectedFlowId],
  );
  const selectedFlowAnchor = useMemo(
    () =>
      computeSelectedFlowAnchor(selectedFlow, displayedArtboards, camera, canvasViewportRef, flows),
    [selectedFlow, displayedArtboards, camera, canvasViewportRef, flows],
  );
  return { selectedFlow, selectedFlowAnchor };
}

export function computeSelectedFlowAnchor(
  selectedFlow: Flow | null,
  displayedArtboards: readonly Artboard[],
  camera: { panX: number; panY: number; zoom: number },
  canvasViewportRef: RefObject<HTMLElement | null>,
  flows: readonly Flow[] = [],
): { x: number; y: number } | null {
  if (!selectedFlow) {
    return null;
  }
  const fromArt = displayedArtboards.find((a) => a.id === selectedFlow.fromArtboardId);
  const toArt = displayedArtboards.find((a) => a.id === selectedFlow.toArtboardId);
  if (!fromArt || !toArt) {
    return null;
  }
  const pairKey =
    selectedFlow.fromArtboardId < selectedFlow.toArtboardId
      ? `${selectedFlow.fromArtboardId}::${selectedFlow.toArtboardId}`
      : `${selectedFlow.toArtboardId}::${selectedFlow.fromArtboardId}`;
  const group = flows.filter((f) => {
    const k =
      f.fromArtboardId < f.toArtboardId
        ? `${f.fromArtboardId}::${f.toArtboardId}`
        : `${f.toArtboardId}::${f.fromArtboardId}`;
    return k === pairKey;
  });
  const parallelIndex = Math.max(
    0,
    group.findIndex((f) => f.id === selectedFlow.id),
  );
  const parallelCount = Math.max(1, group.length);
  const obstacleRects = displayedArtboards.filter(
    (a) => a.id !== selectedFlow.fromArtboardId && a.id !== selectedFlow.toArtboardId,
  );
  const geom = computeFlowArrowGeometry(
    fromArt,
    toArt,
    parallelIndex,
    parallelCount,
    obstacleRects,
  );
  const rect = canvasViewportRef.current?.getBoundingClientRect();
  return {
    x: (rect?.left ?? 0) + geom.midX * camera.zoom + camera.panX,
    y: (rect?.top ?? 0) + geom.midY * camera.zoom + camera.panY,
  };
}

/**
 * Computes world coordinates for the center of the current canvas viewport.
 */
export function getViewportCenterWorld(
  viewportEl: HTMLElement | null,
  viewportSize: { width: number; height: number },
  camera: { panX: number; panY: number; zoom: number },
): { x: number; y: number } {
  const vw = viewportEl?.clientWidth || viewportSize.width || 1280;
  const vh = viewportEl?.clientHeight || viewportSize.height || 800;
  return {
    x: (vw / 2 - camera.panX) / camera.zoom,
    y: (vh / 2 - camera.panY) / camera.zoom,
  };
}

export function buildCenterSectionRect(
  viewportEl: HTMLElement | null,
  viewportSize: { width: number; height: number },
  camera: { panX: number; panY: number; zoom: number },
) {
  const { x, y } = getViewportCenterWorld(viewportEl, viewportSize, camera);
  return {
    title: 'Section',
    x: Math.round(x - DEFAULT_SECTION_WIDTH / 2),
    y: Math.round(y - DEFAULT_SECTION_HEIGHT / 2),
    width: DEFAULT_SECTION_WIDTH,
    height: DEFAULT_SECTION_HEIGHT,
  };
}

/**
 * Handles dropping image files onto the canvas viewport at world coordinates.
 */
export function handleCanvasImageDrop(
  e: DragEvent<HTMLElement>,
  camera: { panX: number; panY: number; zoom: number },
  createScreenshotArtboard: (
    file: File,
    coords: { x: number; y: number },
  ) => Promise<unknown> | undefined,
): void {
  const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
  if (files.length === 0) {
    return;
  }
  e.preventDefault();
  const rect = e.currentTarget.getBoundingClientRect();
  const baseX = Math.round((e.clientX - rect.left - camera.panX) / camera.zoom);
  const baseY = Math.round((e.clientY - rect.top - camera.panY) / camera.zoom);
  files.forEach((file, idx) => {
    void createScreenshotArtboard(file, { x: baseX + idx * 40, y: baseY + idx * 40 });
  });
}

/**
 * Computes overscan-padded world-space bounds for artboard virtualization.
 */
export function computeVisibleBounds(
  camera: { panX: number; panY: number; zoom: number },
  viewportSize: { width: number; height: number },
  overscanPx: number,
) {
  const overscan = overscanPx / camera.zoom;
  return {
    minX: -camera.panX / camera.zoom - overscan,
    minY: -camera.panY / camera.zoom - overscan,
    maxX: (viewportSize.width - camera.panX) / camera.zoom + overscan,
    maxY: (viewportSize.height - camera.panY) / camera.zoom + overscan,
  };
}
