import {
  type Artboard,
  MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX,
  VIEWPORT_HEIGHTS,
} from '../../shared/types.js';

export const ARTBOARD_OVERFLOW_TOLERANCE_PX = 4;

export type ArtboardHeightToggle =
  | { action: 'expand'; targetHeight: number }
  | { action: 'clip'; targetHeight: number };

/**
 * Computes whether a single unlocked writable artboard should show the
 * "Expand height" or "Clip to viewport" toggle in SelectionActionBar.
 */
export function getArtboardHeightToggle(
  artboard: Pick<Artboard, 'height' | 'viewportPreset'>,
  measuredScrollHeight?: number,
): ArtboardHeightToggle | null {
  const presetHeight = VIEWPORT_HEIGHTS[artboard.viewportPreset];
  if (artboard.height > presetHeight) {
    return { action: 'clip', targetHeight: presetHeight };
  }
  if (
    typeof measuredScrollHeight === 'number' &&
    Number.isFinite(measuredScrollHeight) &&
    measuredScrollHeight > presetHeight + ARTBOARD_OVERFLOW_TOLERANCE_PX
  ) {
    return {
      action: 'expand',
      targetHeight: clampArtboardHeight(measuredScrollHeight),
    };
  }
  return null;
}

/**
 * Clamps a persisted artboard height to the allowed [1, 8000] range.
 */
export function clampArtboardHeight(height: number): number {
  return Math.min(MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX, Math.max(1, Math.ceil(height)));
}
