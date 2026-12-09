import type { Artboard, BoardSection } from './types.js';

export const SECTION_PADDING_X = 48;
export const SECTION_PADDING_TOP = 64;
export const SECTION_PADDING_BOTTOM = 48;

export function isArtboardInSection(
  artboard: Pick<Artboard, 'x' | 'y' | 'width' | 'height'>,
  section: Pick<BoardSection, 'x' | 'y' | 'width' | 'height'>,
): boolean {
  const cx = artboard.x + artboard.width / 2;
  const cy = artboard.y + artboard.height / 2;
  return (
    cx >= section.x &&
    cx <= section.x + section.width &&
    cy >= section.y &&
    cy <= section.y + section.height
  );
}
