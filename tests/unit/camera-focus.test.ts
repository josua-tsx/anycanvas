import { describe, expect, it } from 'vitest';
import { computeFocusCamera } from '../../src/client/hooks/useCamera.js';

describe('computeFocusCamera (Spec A: AC-8)', () => {
  it('centers the world point inside safe insets and boosts zoom to minZoom', () => {
    const target = computeFocusCamera(
      400,
      300,
      1.0,
      { panX: 0, panY: 0, zoom: 0.5 },
      { width: 1280, height: 720 },
      { left: 272, top: 68, right: 48, bottom: 92 },
    );
    expect(target.zoom).toBe(1.0);
    // Center of safe band: x = 272 + (1280 - 272 - 48)/2 = 272 + 480 = 752
    // y = 68 + (720 - 68 - 92)/2 = 68 + 280 = 348
    expect(target.panX).toBeCloseTo(752 - 400 * 1.0, 1);
    expect(target.panY).toBeCloseTo(348 - 300 * 1.0, 1);
  });

  it('clamps target zoom to MAX_ZOOM and preserves higher current zoom', () => {
    const kept = computeFocusCamera(
      100,
      200,
      1.0,
      { panX: 0, panY: 0, zoom: 1.5 },
      { width: 1280, height: 720 },
      { left: 0, top: 0, right: 0, bottom: 0 },
    );
    expect(kept.zoom).toBe(1.5);

    const clamped = computeFocusCamera(
      100,
      200,
      10.0,
      { panX: 0, panY: 0, zoom: 0.5 },
      { width: 1280, height: 720 },
      { left: 0, top: 0, right: 0, bottom: 0 },
    );
    expect(clamped.zoom).toBe(4.0);
  });
});
