import { describe, expect, it } from 'vitest';
import { parseContentHeightMessage } from '../../src/client/hooks/useIframeBridge.js';
import { getArtboardHeightToggle } from '../../src/client/lib/artboard-height.js';
import { buildIframeBridgeScript } from '../../src/client/lib/iframe-bridge.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { OPEN_CANVAS_MCP_INSTRUCTIONS } from '../../src/shared/mcp-instructions.js';
import {
  MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX,
  MAX_SCREENSHOT_HEIGHT_PX,
  VIEWPORT_HEIGHTS,
} from '../../src/shared/types.js';

describe('Slice 1: Scrollable fixed-height viewport defaults & Expand/Clip (AC-1, AC-2)', () => {
  it('defines VIEWPORT_HEIGHTS and MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX', () => {
    expect(VIEWPORT_HEIGHTS).toEqual({
      desktop: 800,
      tablet: 1024,
      mobile: 844,
    });
    expect(MAX_SCREENSHOT_HEIGHT_PX).toBe(4096);
    expect(MAX_FULL_PAGE_SCREENSHOT_HEIGHT_PX).toBe(8000);
  });

  it('updates OPEN_CANVAS_MCP_INSTRUCTIONS to standard viewport heights with scrollable body guidance', () => {
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).not.toContain('1400-2800');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('1280×800');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('768×1024');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS).toContain('390×844');
    expect(OPEN_CANVAS_MCP_INSTRUCTIONS.toLowerCase()).toContain('scrollable');
  });

  it('defaults createArtboard and createArtboardsBatch heights to VIEWPORT_HEIGHTS[viewportPreset]', async () => {
    const store = new SqliteCanvasStore(':memory:');
    try {
      const board = await store.createBoard({ name: 'Viewport Defaults Board' });

      const desktop = await store.createArtboard({
        boardId: board.id,
        title: 'Desktop Default',
        html: '<div>Desktop</div>',
        viewportPreset: 'desktop',
      });
      const tablet = await store.createArtboard({
        boardId: board.id,
        title: 'Tablet Default',
        html: '<div>Tablet</div>',
        viewportPreset: 'tablet',
      });
      const mobile = await store.createArtboard({
        boardId: board.id,
        title: 'Mobile Default',
        html: '<div>Mobile</div>',
        viewportPreset: 'mobile',
      });
      const explicit = await store.createArtboard({
        boardId: board.id,
        title: 'Explicit Legacy Height',
        html: '<div>Explicit</div>',
        viewportPreset: 'mobile',
        height: 1600,
      });

      expect(desktop.height).toBe(800);
      expect(tablet.height).toBe(1024);
      expect(mobile.height).toBe(844);
      expect(explicit.height).toBe(1600);

      const batch = await store.createArtboardsBatch({
        boardId: board.id,
        screens: [
          { title: 'Batch Desktop', html: '<div>BD</div>', viewportPreset: 'desktop' },
          { title: 'Batch Tablet', html: '<div>BT</div>', viewportPreset: 'tablet' },
          { title: 'Batch Mobile', html: '<div>BM</div>', viewportPreset: 'mobile' },
          {
            title: 'Batch Explicit',
            html: '<div>BE</div>',
            viewportPreset: 'tablet',
            height: 2000,
          },
        ],
      });

      expect(batch.artboards.map((a) => a.height)).toEqual([800, 1024, 844, 2000]);
    } finally {
      store.close();
    }
  });

  it('applies +4px overflow tolerance, 8000px clamp, and virtualized clip visibility', () => {
    // Non-overflowing or within +4px tolerance -> hidden
    expect(getArtboardHeightToggle({ viewportPreset: 'desktop', height: 800 }, 800)).toBeNull();
    expect(getArtboardHeightToggle({ viewportPreset: 'desktop', height: 800 }, 804)).toBeNull();
    expect(getArtboardHeightToggle({ viewportPreset: 'mobile', height: 844 }, 848)).toBeNull();
    expect(
      getArtboardHeightToggle({ viewportPreset: 'tablet', height: 1024 }, undefined),
    ).toBeNull();

    // Overflowing beyond +4px -> Expand height
    expect(getArtboardHeightToggle({ viewportPreset: 'desktop', height: 800 }, 805)).toEqual({
      action: 'expand',
      targetHeight: 805,
    });
    expect(getArtboardHeightToggle({ viewportPreset: 'mobile', height: 844 }, 1420.4)).toEqual({
      action: 'expand',
      targetHeight: 1421,
    });

    // Overflowing beyond 8000px -> clamped to 8000px
    expect(getArtboardHeightToggle({ viewportPreset: 'desktop', height: 800 }, 12500)).toEqual({
      action: 'expand',
      targetHeight: 8000,
    });

    // Already expanded -> Clip to viewport even when virtualized (scrollHeight missing)
    expect(getArtboardHeightToggle({ viewportPreset: 'desktop', height: 1600 }, undefined)).toEqual(
      {
        action: 'clip',
        targetHeight: 800,
      },
    );
    expect(getArtboardHeightToggle({ viewportPreset: 'tablet', height: 1025 }, 900)).toEqual({
      action: 'clip',
      targetHeight: 1024,
    });
    expect(getArtboardHeightToggle({ viewportPreset: 'mobile', height: 2200 }, 2200)).toEqual({
      action: 'clip',
      targetHeight: 844,
    });
  });

  it('validates oc:content-height payloads and emits them from iframe bridge', () => {
    expect(
      parseContentHeightMessage({
        type: 'oc:content-height',
        artboardId: 'art-1',
        scrollHeight: 1234.2,
      }),
    ).toEqual({ artboardId: 'art-1', scrollHeight: 1235 });
    expect(
      parseContentHeightMessage({
        type: 'oc:content-height',
        artboardId: 'art-1',
        scrollHeight: 0,
      }),
    ).toBeNull();
    expect(
      parseContentHeightMessage({
        type: 'oc:content-height',
        artboardId: 'art-1',
        scrollHeight: Number.NaN,
      }),
    ).toBeNull();
    expect(parseContentHeightMessage({ type: 'oc:ready', artboardId: 'art-1' })).toBeNull();

    const script = buildIframeBridgeScript('art-1');
    expect(script).toContain('oc:content-height');
    expect(script).toContain('ResizeObserver');
    expect(script).toContain("addEventListener('load'");
  });
});
