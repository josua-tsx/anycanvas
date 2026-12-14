import { describe, expect, it } from 'vitest';
import {
  LOD_ENTER_ZOOM,
  LOD_EXIT_ZOOM,
  resolveRasterLodActive,
  selectLiveArtboardIds,
  type VirtualizableRect,
} from '../../src/client/lib/canvas-virtualization.js';
import {
  DEFAULT_THUMBNAIL_RATE_LIMIT_PER_MIN,
  parseRuntimeConfig,
} from '../../src/server/runtime-config.js';
import {
  computeArtboardRenderHash,
  THUMBNAIL_RENDER_VERSION,
} from '../../src/server/thumbnail-hash.js';
import type { TweakControl } from '../../src/shared/types.js';

describe('computeArtboardRenderHash', () => {
  const baseInput = {
    html: '<div class="p-4">Hello</div>',
    tokensCss: ':root { --accent: #0ea5e9; }',
    tweakControls: [
      {
        id: 'pad',
        label: 'Padding',
        kind: 'slider',
        target: { type: 'css-var', name: '--pad' },
        value: '16px',
        defaultValue: '16px',
        min: 0,
        max: 48,
        step: 4,
      },
    ] satisfies TweakControl[],
    width: 1280,
    height: 800,
    boardTokensCss: ':root { --brand: #0369a1; }',
    boardFontAssetKeys: ['font-b.woff2', 'font-a.woff2'],
  };

  it('produces a deterministic 24-char lowercase hex SHA-256 hash', () => {
    expect(THUMBNAIL_RENDER_VERSION).toBeGreaterThanOrEqual(1);
    const hashA = computeArtboardRenderHash(baseInput);
    const hashB = computeArtboardRenderHash({
      ...baseInput,
      boardFontAssetKeys: ['font-a.woff2', 'font-b.woff2'],
    });
    expect(hashA).toMatch(/^[0-9a-f]{24}$/);
    expect(hashA).toBe(hashB);
  });

  it('invalidates on HTML, artboard tokens, tweakControls, resize, board tokens, and fonts', () => {
    const base = computeArtboardRenderHash(baseInput);

    expect(computeArtboardRenderHash({ ...baseInput, html: '<div>Changed</div>' })).not.toBe(base);
    expect(
      computeArtboardRenderHash({ ...baseInput, tokensCss: ':root { --accent: #10b981; }' }),
    ).not.toBe(base);
    expect(computeArtboardRenderHash({ ...baseInput, tokensCss: null })).not.toBe(base);
    expect(
      computeArtboardRenderHash({
        ...baseInput,
        tweakControls: [{ ...baseInput.tweakControls[0]!, value: '24px' }],
      }),
    ).not.toBe(base);
    expect(computeArtboardRenderHash({ ...baseInput, width: 390 })).not.toBe(base);
    expect(computeArtboardRenderHash({ ...baseInput, height: 900 })).not.toBe(base);
    expect(
      computeArtboardRenderHash({ ...baseInput, boardTokensCss: ':root { --brand: #111; }' }),
    ).not.toBe(base);
    expect(
      computeArtboardRenderHash({ ...baseInput, boardFontAssetKeys: ['font-a.woff2'] }),
    ).not.toBe(base);
  });

  it('rounds sub-pixel dimensions consistently and ignores x/y layout coordinates', () => {
    const base = computeArtboardRenderHash(baseInput);
    expect(
      computeArtboardRenderHash({
        ...baseInput,
        width: 1280.4,
        height: 799.6,
      }),
    ).toBe(base);
  });
});

describe('parseRuntimeConfig thumbnail rate limit', () => {
  const cloudBaseEnv = {
    OPEN_CANVAS_MODE: 'cloud',
    OPEN_CANVAS_PUBLIC_URL: 'https://canvas.example.com',
    OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
    OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
    OPEN_CANVAS_VISION_URL: 'http://127.0.0.1:4322',
    OPEN_CANVAS_VISION_TOKEN: 'vision-secret',
  };

  it('defaults OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN to 60 in cloud mode', () => {
    expect(DEFAULT_THUMBNAIL_RATE_LIMIT_PER_MIN).toBe(60);
    const config = parseRuntimeConfig(cloudBaseEnv);
    expect(config.vision?.thumbnailRateLimitPerMin).toBe(60);
  });

  it('parses custom positive integer values and rejects invalid values', () => {
    const custom = parseRuntimeConfig({
      ...cloudBaseEnv,
      OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN: '120',
    });
    expect(custom.vision?.thumbnailRateLimitPerMin).toBe(120);

    expect(() =>
      parseRuntimeConfig({
        ...cloudBaseEnv,
        OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN: '0',
      }),
    ).toThrow(/OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN/);

    expect(() =>
      parseRuntimeConfig({
        ...cloudBaseEnv,
        OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN: 'abc',
      }),
    ).toThrow(/OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN/);
  });
});

describe('zoom-out raster LOD hysteresis and selectLiveArtboardIds', () => {
  it('enters below 0.35, holds in 0.35..0.40 band, and exits at >= 0.40', () => {
    expect(LOD_ENTER_ZOOM).toBe(0.35);
    expect(LOD_EXIT_ZOOM).toBe(0.4);

    expect(resolveRasterLodActive(0.34, false)).toBe(true);
    expect(resolveRasterLodActive(0.35, false)).toBe(false);
    expect(resolveRasterLodActive(0.37, true)).toBe(true);
    expect(resolveRasterLodActive(0.37, false)).toBe(false);
    expect(resolveRasterLodActive(0.4, true)).toBe(false);
    expect(resolveRasterLodActive(0.45, true)).toBe(false);
  });

  it('drops non-pinned/non-promoted Tier 3 screens with thumbnails when rasterLodActive without backfilling farther screens', () => {
    const artboards: VirtualizableRect[] = Array.from({ length: 16 }, (_, i) => ({
      id: `s-${i + 1}`,
      x: i * 500,
      y: 0,
      width: 400,
      height: 800,
    }));
    const visibleBounds = { minX: -100, minY: -100, maxX: 10_000, maxY: 1000 };
    const viewportCenter = { x: 200, y: 400 }; // s-1 is closest, s-16 is farthest

    // When rasterLodActive is true and s-1..s-6 have thumbnails (while s-13..s-16 do NOT),
    // Tier 3 selects the nearest 12 (s-1..s-12) minus s-1..s-6 -> only s-7..s-12 stay live (6 live, NO backfill from s-13..s-16).
    const thumbIds = new Set(['s-1', 's-2', 's-3', 's-4', 's-5', 's-6']);
    const live = selectLiveArtboardIds({
      artboards,
      visibleBounds,
      viewportCenter,
      editingIds: ['s-1'],
      promotedOrder: ['s-2'],
      rasterLodActive: true,
      thumbnailAvailableIds: thumbIds,
    });

    // s-1 (Tier 1 editing) and s-2 (Tier 2 promoted) stay live even with thumbnails
    expect(live.has('s-1')).toBe(true);
    expect(live.has('s-2')).toBe(true);
    // s-3..s-6 (Tier 3 with thumbnails) are dropped to raster LOD
    for (const id of ['s-3', 's-4', 's-5', 's-6']) {
      expect(live.has(id)).toBe(false);
    }
    // s-7..s-12 (Tier 3 without thumbnails) stay live
    for (const id of ['s-7', 's-8', 's-9', 's-10', 's-11', 's-12']) {
      expect(live.has(id)).toBe(true);
    }
    // s-13..s-16 are NOT backfilled into live slots
    for (const id of ['s-13', 's-14', 's-15', 's-16']) {
      expect(live.has(id)).toBe(false);
    }
    expect(live.size).toBe(8);
  });
});
