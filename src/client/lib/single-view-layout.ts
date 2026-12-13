export interface ThreeUpFitScaleInput {
  stageWidth: number;
  stageHeight: number;
  artboardHeight: number;
  paneWidths?: readonly number[];
  gapPx?: number;
  verticalReservePx?: number;
}

const DEFAULT_PANE_WIDTHS = [1280, 768, 390] as const;

/**
 * Computes a Fit scale for Single View 3-Up mode so all three panes plus stage
 * padding and inter-pane gaps fit horizontally without triggering overflow.
 */
export function computeThreeUpFitScale({
  stageWidth,
  stageHeight,
  artboardHeight,
  paneWidths = DEFAULT_PANE_WIDTHS,
  gapPx = 24,
  verticalReservePx = 96,
}: ThreeUpFitScaleInput): number {
  const paddingX = stageWidth >= 640 ? 48 : 32;
  const totalGaps = Math.max(0, paneWidths.length - 1) * gapPx;
  const roundingMargin = 4;
  const availableWidth = Math.max(120, stageWidth - paddingX - totalGaps - roundingMargin);
  const totalPaneWidth = paneWidths.reduce((sum, w) => sum + w, 0);
  const widthScale = totalPaneWidth > 0 ? availableWidth / totalPaneWidth : 1;

  const availableHeight = Math.max(120, stageHeight - verticalReservePx);
  const heightScale = artboardHeight > 0 ? availableHeight / artboardHeight : 1;

  return Math.min(1, Math.max(0.1, Math.min(widthScale, heightScale)));
}

/**
 * Returns the floored pixel width for a pane in 3-Up mode so pane sums never exceed available stage width.
 */
export function computeThreeUpPaneWidth(presetWidth: number, scale: number): number {
  return Math.floor(presetWidth * scale);
}
