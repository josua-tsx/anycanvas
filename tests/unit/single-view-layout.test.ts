import { describe, expect, it } from 'vitest';
import {
  computeThreeUpFitScale,
  computeThreeUpPaneWidth,
} from '../../src/client/lib/single-view-layout.js';

describe('computeThreeUpFitScale', () => {
  const PANE_WIDTHS = [1280, 768, 390] as const;

  it.each([1024, 1280, 1440])(
    'fits all three panes with padding and gaps inside %dpx stage width',
    (stageWidth) => {
      const scale = computeThreeUpFitScale({
        stageWidth,
        stageHeight: 720,
        artboardHeight: 800,
      });
      const padding = stageWidth >= 640 ? 48 : 32;
      const totalWidth =
        PANE_WIDTHS.reduce((sum, w) => sum + computeThreeUpPaneWidth(w, scale), 0) +
        padding +
        2 * 24;
      expect(totalWidth).toBeLessThanOrEqual(stageWidth);
    },
  );

  it('respects tall artboard vertical constraints and 0.1 minimum scale floor', () => {
    const tallScale = computeThreeUpFitScale({
      stageWidth: 1280,
      stageHeight: 720,
      artboardHeight: 2400,
    });
    expect(tallScale).toBeGreaterThanOrEqual(0.1);
    expect(tallScale).toBeLessThan(0.35);

    const tinyScale = computeThreeUpFitScale({
      stageWidth: 320,
      stageHeight: 240,
      artboardHeight: 12000,
    });
    expect(tinyScale).toBe(0.1);
  });
});
