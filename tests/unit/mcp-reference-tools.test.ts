import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import {
  colorDistance,
  encodeJpeg,
  encodePng,
  type RgbaImage,
} from '../../src/server/image-pixels.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';

function twoBands(width: number, height: number, top: [number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const [r, g, b] = y < height / 2 ? top : [255, 255, 255];
    for (let x = 0; x < width; x += 1) {
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  return JSON.parse(first!) as T;
}

function images(result: Awaited<ReturnType<Client['callTool']>>) {
  return (result.content as Array<{ type: string; mimeType?: string }>).filter(
    (b) => b.type === 'image',
  );
}

describe('MCP reference tools: palette, grid tiles, side-by-side compare', () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  async function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'oc-mcp-ref-'));
    tempDirs.push(dir);
    const store = new SqliteCanvasStore(':memory:');
    const assetStore = new LocalDiskAssetStore(join(dir, 'assets'));
    const tooSaturated = encodeJpeg(twoBands(39, 84, [90, 163, 242]));
    const renderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async () => ({
        mode: 'chromium',
        imageBytes: tooSaturated,
        mimeType: 'image/jpeg',
        domMetrics: {
          horizontalOverflowPx: 0,
          clippedSelectors: [],
          lowContrastSelectors: [],
          brokenImages: [],
          runtimeErrors: [],
        },
      }),
      renderPdfPages: async () => [],
      close: async () => {},
    };
    const server = createCanvasMcpServer({ store, assetStore, screenshotRenderer: renderer });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'ref-tools', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);
    return {
      client,
      store,
      assetStore,
      dir,
      async cleanup() {
        await client.close();
        await server.close();
        store.close();
      },
    };
  }

  it('returns a sampled palette, splits grids into tiles, and compares an artboard beside its reference', async () => {
    const { client, assetStore, cleanup } = await setup();
    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({ name: 'boards', arguments: { action: 'create', name: 'Ref' } }),
      );
      const refPng = Buffer.from(encodePng(twoBands(60, 60, [188, 220, 255]))).toString('base64');
      const { reference } = parseJson<{ reference: { id: string } }>(
        await client.callTool({
          name: 'board_references',
          arguments: {
            action: 'add',
            boardId: board.id,
            dataUrl: `data:image/png;base64,${refPng}`,
            filename: 'sky.png',
          },
        }),
      );

      const got = parseJson<{
        palette: { colors: Array<{ hex: string }>; bands: { top: string } };
      }>(
        await client.callTool({
          name: 'board_references',
          arguments: { action: 'get', referenceId: reference.id, includeImages: false },
        }),
      );
      expect(colorDistance(got.palette.bands.top, '#bcdcff')).toBeLessThan(4);
      expect(got.palette.colors.length).toBeGreaterThanOrEqual(2);

      const gridRes = await client.callTool({
        name: 'board_references',
        arguments: { action: 'upload_asset', dataUrl: `data:image/png;base64,${refPng}`, grid: 2 },
      });
      const grid = parseJson<{ url: string; tiles: string[] }>(gridRes);
      expect(grid.tiles).toHaveLength(4);
      const firstTile = await assetStore.get(grid.tiles[0]!.replace('/oc-assets/', ''));
      expect(firstTile?.mimeType).toBe('image/png');

      const badGrid = await client.callTool({
        name: 'board_references',
        arguments: { action: 'upload_asset', dataUrl: `data:image/png;base64,${refPng}`, grid: 7 },
      });
      expect(badGrid.isError).toBe(true);
      expect(parseJson<{ code: string }>(badGrid).code).toBe('VALIDATION_ERROR');

      const { artboardSummary } = parseJson<{ artboardSummary: { id: string } }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [{ title: 'Home', html: '<main><h1>Home</h1></main>' }],
          },
        }),
      );
      const compareRes = await client.callTool({
        name: 'inspect_artboard',
        arguments: {
          artboardId: artboardSummary.id,
          referenceId: reference.id,
          includeScreenshot: false,
        },
      });
      expect(compareRes.isError).toBeUndefined();
      expect(images(compareRes)).toHaveLength(1);
      const { compare } = parseJson<{
        compare: { layout: string; missingReferenceColors: Array<{ reference: string }> };
      }>(compareRes);
      expect(compare.layout).toBe('reference left, artboard right');
      expect(
        compare.missingReferenceColors.some((c) => colorDistance(c.reference, '#bcdcff') < 6),
      ).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('rejects corrupt images on board_references(add) and supports localPath in local mode (AC-6)', async () => {
    const { client, store, dir, cleanup } = await setup();
    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({ name: 'boards', arguments: { action: 'create', name: 'Ref S2' } }),
      );
      const validPng = encodePng(twoBands(24, 24, [188, 220, 255]));
      const truncatedPng = validPng.slice(0, validPng.length >> 1);

      const corruptDataUrlRes = await client.callTool({
        name: 'board_references',
        arguments: {
          action: 'add',
          boardId: board.id,
          filename: 'broken.png',
          dataUrl: `data:image/png;base64,${Buffer.from(truncatedPng).toString('base64')}`,
        },
      });
      expect(corruptDataUrlRes.isError).toBe(true);
      expect(parseJson<{ code: string }>(corruptDataUrlRes).code).toBe('CORRUPT_IMAGE');
      expect(await store.listBoardReferences(board.id)).toHaveLength(0);

      const localFile = join(dir, 'hero-ref.png');
      writeFileSync(localFile, validPng);
      const localRes = await client.callTool({
        name: 'board_references',
        arguments: {
          action: 'add',
          boardId: board.id,
          localPath: localFile,
          role: 'inspiration',
        },
      });
      expect(localRes.isError).not.toBe(true);
      const { reference } = parseJson<{ reference: { filename: string; role: string } }>(localRes);
      expect(reference.filename).toBe('hero-ref.png');
      expect(reference.role).toBe('inspiration');
      expect(await store.listBoardReferences(board.id)).toHaveLength(1);

      const corruptFile = join(dir, 'corrupt.png');
      writeFileSync(corruptFile, truncatedPng);
      const corruptLocalRes = await client.callTool({
        name: 'board_references',
        arguments: {
          action: 'add',
          boardId: board.id,
          localPath: corruptFile,
        },
      });
      expect(corruptLocalRes.isError).toBe(true);
      expect(parseJson<{ code: string }>(corruptLocalRes).code).toBe('CORRUPT_IMAGE');
      expect(await store.listBoardReferences(board.id)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
