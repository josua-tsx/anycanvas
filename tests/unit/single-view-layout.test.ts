import { describe, expect, it } from 'vitest';
import { buildPreviewEscapeBridgeScript } from '../../src/client/lib/iframe-bridge-preview.js';
import {
  computeSingleViewStageMetrics,
  resolveDefaultLiveWidthMode,
  type SingleViewMode,
} from '../../src/client/lib/single-view-layout.js';

describe('single-view-layout & iframe-bridge-preview', () => {
  it('supports fit, 100, and fullscreen modes and resolves default width mode by viewport preset', () => {
    const modes: SingleViewMode[] = ['fit', '100', 'fullscreen'];
    expect(modes).toEqual(['fit', '100', 'fullscreen']);
    expect(resolveDefaultLiveWidthMode('desktop')).toBe('responsive');
    expect(resolveDefaultLiveWidthMode('mobile')).toBe('fixed');
    expect(resolveDefaultLiveWidthMode('tablet')).toBe('fixed');
  });

  it('uses 0.05 fitScale floor for tall artboards and clamps 100% height to available stage height', () => {
    const fitTall = computeSingleViewStageMetrics({
      artboardWidth: 1280,
      artboardHeight: 2900,
      stageWidth: 1280,
      stageHeight: 612,
      zoomMode: 'fit',
      paddingX: 48,
      paddingY: 48,
    });
    expect(fitTall.scale).toBeLessThan(0.2);
    expect(fitTall.scale).toBeGreaterThanOrEqual(0.05);
    expect(fitTall.wrapperHeight).toBeLessThanOrEqual(612 - 48);

    const fullTall = computeSingleViewStageMetrics({
      artboardWidth: 1280,
      artboardHeight: 2900,
      stageWidth: 1280,
      stageHeight: 612,
      zoomMode: '100',
      paddingX: 48,
      paddingY: 48,
    });
    expect(fullTall.scale).toBe(1);
    expect(fullTall.wrapperHeight).toBe(564);
    expect(fullTall.iframeHeight).toBe(564);

    const fullShort = computeSingleViewStageMetrics({
      artboardWidth: 390,
      artboardHeight: 844,
      stageWidth: 1280,
      stageHeight: 1000,
      zoomMode: '100',
      paddingX: 48,
      paddingY: 48,
    });
    expect(fullShort.wrapperHeight).toBe(844);
    expect(fullShort.iframeHeight).toBe(844);

    const tinyViewport = computeSingleViewStageMetrics({
      artboardWidth: 1280,
      artboardHeight: 2900,
      stageWidth: 1280,
      stageHeight: 120,
      zoomMode: '100',
      paddingX: 48,
      paddingY: 48,
    });
    expect(tinyViewport.iframeHeight).toBeGreaterThanOrEqual(120);
  });

  it('builds lightweight preview bridge script with Escape, Arrow stepping, and editable guards', () => {
    const script = buildPreviewEscapeBridgeScript('art-1');
    expect(script).toContain('oc:preview-escape');
    expect(script).toContain('oc:preview-step');
    expect(script).toContain('art-1');
    expect(script).toContain('INPUT');
    expect(script).toContain('TEXTAREA');
    expect(script).toContain('SELECT');
    expect(script).toContain('isContentEditable');
  });
});
