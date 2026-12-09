import type { Artboard } from '../../shared/types.js';
import type { CanvasSection } from './board-meta.js';

export type SectionResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

export function isArtboardInSection(artboard: Artboard, section: CanvasSection): boolean {
  const cx = artboard.x + artboard.width / 2;
  const cy = artboard.y + artboard.height / 2;
  return (
    cx >= section.x &&
    cx <= section.x + section.width &&
    cy >= section.y &&
    cy <= section.y + section.height
  );
}

export function findSharedSectionForSelection(
  selectedIds: string[],
  artboards: Artboard[],
  sections: CanvasSection[],
): CanvasSection | null {
  if (selectedIds.length === 0 || sections.length === 0) {
    return null;
  }
  const byId = new Map(artboards.map((a) => [a.id, a]));
  const selected = selectedIds
    .map((id) => byId.get(id))
    .filter((a): a is Artboard => a !== undefined);
  if (selected.length !== selectedIds.length) {
    return null;
  }

  for (const section of sections) {
    if (selected.every((art) => isArtboardInSection(art, section))) {
      return section;
    }
  }
  return null;
}

export function computeResizedSectionRect(
  section: Pick<CanvasSection, 'x' | 'y' | 'width' | 'height'>,
  handle: SectionResizeHandle,
  dxWorld: number,
  dyWorld: number,
  minWidth = 240,
  minHeight = 200,
): { x: number; y: number; width: number; height: number } {
  const right = section.x + section.width;
  const bottom = section.y + section.height;

  let x = section.x;
  let y = section.y;
  let width = section.width;
  let height = section.height;

  if (handle === 'nw' || handle === 'sw') {
    const nextWidth = Math.max(minWidth, section.width - dxWorld);
    x = Math.round(right - nextWidth);
    width = Math.round(nextWidth);
  } else {
    width = Math.round(Math.max(minWidth, section.width + dxWorld));
  }

  if (handle === 'nw' || handle === 'ne') {
    const nextHeight = Math.max(minHeight, section.height - dyWorld);
    y = Math.round(bottom - nextHeight);
    height = Math.round(nextHeight);
  } else {
    height = Math.round(Math.max(minHeight, section.height + dyWorld));
  }

  return { x, y, width, height };
}
