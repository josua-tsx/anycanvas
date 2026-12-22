import { MIN_SECTION_HEIGHT, MIN_SECTION_WIDTH } from '../shared/types.js';

export const ORGANIZE_ARTBOARD_GAP_PX = 64;
export const ORGANIZE_SECTION_PADDING_PX = 48;
export const ORGANIZE_SECTION_GAP_PX = 80;

export interface OrganizeLayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OrganizeLayoutArtboardSpec {
  id: string;
  width: number;
  height: number;
}

export interface OrganizeLayoutSectionSpec {
  title: string;
  color?: string;
  existingSectionId?: string;
  artboards: readonly OrganizeLayoutArtboardSpec[];
}

export interface ComputeOrganizeLayoutInput {
  sections: readonly OrganizeLayoutSectionSpec[];
  unlistedArtboards: readonly OrganizeLayoutBox[];
  unlistedSections: readonly OrganizeLayoutBox[];
}

export interface PlacedOrganizeArtboard {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedOrganizeSection {
  title: string;
  color?: string;
  existingSectionId?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  artboardIds: string[];
}

export interface ComputeOrganizeLayoutResult {
  sections: PlacedOrganizeSection[];
  artboards: PlacedOrganizeArtboard[];
}

/**
 * Normalizes a section title for case- and whitespace-insensitive matching / deduplication.
 */
export function normalizeSectionTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Deterministically packs section groups into non-overlapping horizontal rows
 * starting 80px below any unlisted artboards or sections already on the target page.
 */
export function computeOrganizeLayout(
  input: ComputeOrganizeLayoutInput,
): ComputeOrganizeLayoutResult {
  const unlisted = [...input.unlistedArtboards, ...input.unlistedSections];
  let cursorY =
    unlisted.length > 0
      ? Math.max(...unlisted.map((box) => box.y + box.height)) + ORGANIZE_SECTION_GAP_PX
      : 0;

  const placedSections: PlacedOrganizeSection[] = [];
  const placedArtboards: PlacedOrganizeArtboard[] = [];

  for (const group of input.sections) {
    const sectionX = 0;
    const sectionY = cursorY;
    let cursorX = sectionX + ORGANIZE_SECTION_PADDING_PX;
    const artboardY = sectionY + ORGANIZE_SECTION_PADDING_PX;
    let maxArtboardHeight = 0;

    for (let i = 0; i < group.artboards.length; i += 1) {
      const art = group.artboards[i]!;
      if (i > 0) {
        cursorX += ORGANIZE_ARTBOARD_GAP_PX;
      }
      placedArtboards.push({
        id: art.id,
        x: cursorX,
        y: artboardY,
        width: art.width,
        height: art.height,
      });
      cursorX += art.width;
      if (art.height > maxArtboardHeight) {
        maxArtboardHeight = art.height;
      }
    }

    const contentRight = cursorX + ORGANIZE_SECTION_PADDING_PX;
    const sectionWidth = Math.max(MIN_SECTION_WIDTH, contentRight - sectionX);
    const sectionHeight = Math.max(
      MIN_SECTION_HEIGHT,
      maxArtboardHeight + ORGANIZE_SECTION_PADDING_PX * 2,
    );

    placedSections.push({
      title: group.title,
      ...(group.color !== undefined ? { color: group.color } : {}),
      ...(group.existingSectionId !== undefined
        ? { existingSectionId: group.existingSectionId }
        : {}),
      x: sectionX,
      y: sectionY,
      width: sectionWidth,
      height: sectionHeight,
      artboardIds: group.artboards.map((a) => a.id),
    });

    cursorY = sectionY + sectionHeight + ORGANIZE_SECTION_GAP_PX;
  }

  return {
    sections: placedSections,
    artboards: placedArtboards,
  };
}
