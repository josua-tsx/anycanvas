import type { ViewportPreset } from '../../shared/types.js';

export type SingleViewMode = 'fit' | '100' | 'fullscreen';
export type LiveWidthMode = 'responsive' | 'fixed';

export interface SingleViewStageMetricsInput {
  artboardWidth: number;
  artboardHeight: number;
  stageWidth: number;
  stageHeight: number;
  zoomMode: 'fit' | '100';
  paddingX: number;
  paddingY: number;
}

export interface SingleViewStageMetrics {
  scale: number;
  wrapperWidth: number;
  wrapperHeight: number;
  iframeWidth: number;
  iframeHeight: number;
}

/**
 * Resolves the default Full Screen width mode for an artboard viewport preset.
 */
export function resolveDefaultLiveWidthMode(preset: ViewportPreset): LiveWidthMode {
  return preset === 'desktop' ? 'responsive' : 'fixed';
}

/**
 * Computes scale and wrapper/iframe dimensions for framed Single View and Prototype modes,
 * clamping 100% height to the available stage height so only the inner page scrolls.
 */
export function computeSingleViewStageMetrics(
  input: SingleViewStageMetricsInput,
): SingleViewStageMetrics {
  const { artboardWidth, artboardHeight, stageWidth, stageHeight, zoomMode, paddingX, paddingY } =
    input;
  const availableWidth = Math.max(120, stageWidth - paddingX);
  const availableHeight = Math.max(120, stageHeight - paddingY);

  if (zoomMode === 'fit') {
    const scale = Math.min(
      1,
      Math.max(0.05, availableWidth / Math.max(1, artboardWidth)),
      Math.max(0.05, availableHeight / Math.max(1, artboardHeight)),
    );
    return {
      scale,
      wrapperWidth: Math.round(artboardWidth * scale),
      wrapperHeight: Math.round(artboardHeight * scale),
      iframeWidth: artboardWidth,
      iframeHeight: artboardHeight,
    };
  }

  const clampedHeight = Math.max(120, Math.min(artboardHeight, availableHeight));
  return {
    scale: 1,
    wrapperWidth: artboardWidth,
    wrapperHeight: clampedHeight,
    iframeWidth: artboardWidth,
    iframeHeight: clampedHeight,
  };
}
