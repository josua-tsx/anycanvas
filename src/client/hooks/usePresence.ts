import { useEffect } from 'react';
import type { WorkspaceRole } from '../../shared/types.js';
import type { DragState } from './useCanvasDrag.js';

export function resolvePresenceEditingArtboardId(input: {
  role: WorkspaceRole | null | undefined;
  dragState: DragState | null;
  tweakArtboardId: string | null;
  inspectArtboardId: string | null;
}): string | null {
  if (input.role === 'viewer') {
    return null;
  }
  if (input.dragState?.type === 'resize') {
    return input.dragState.artboardId;
  }
  if (input.dragState?.type === 'artboard') {
    const ids = Object.keys(input.dragState.initialPositions);
    return ids.length === 1 ? (ids[0] ?? null) : null;
  }
  return input.tweakArtboardId ?? input.inspectArtboardId;
}

export function useReportPresenceEditing(
  report: (artboardId: string | null) => void,
  role: WorkspaceRole | null | undefined,
  dragState: DragState | null,
  tweakArtboardId: string | null,
  rightDrawer: string | null,
  selectedArtboardIds: string[],
): void {
  useEffect(() => {
    report(
      resolvePresenceEditingArtboardId({
        role,
        dragState,
        tweakArtboardId: rightDrawer === 'artboard-inspect' ? tweakArtboardId : null,
        inspectArtboardId:
          rightDrawer === 'artboard-inspect' && selectedArtboardIds.length === 1
            ? (selectedArtboardIds[0] ?? null)
            : null,
      }),
    );
  }, [report, role, dragState, tweakArtboardId, rightDrawer, selectedArtboardIds]);
}
