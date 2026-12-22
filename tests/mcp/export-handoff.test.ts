import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { HandoffPayload } from '../../src/shared/types.js';

const TINY_JPG_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  return JSON.parse(first!) as T;
}

describe('MCP export_handoff scoping, assets & opt-in previews (AC-4, AC-5, AC-6)', () => {
  let tempDir = '';
  let store: SqliteCanvasStore;
  let assetStore: LocalDiskAssetStore;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-mcp-handoff-'));
    store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
    assetStore = new LocalDiskAssetStore(join(tempDir, 'assets'));
  });

  afterEach(() => {
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('defaults includePreviews: false, emits JPEG image blocks when true, caps at 8 screens, and falls back when Chromium is unavailable', async () => {
    const board = await store.createBoard({ name: 'Preview Board', designMd: '# System' });
    const sec = await store.createBoardSection({
      boardId: board.id,
      title: 'Core',
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });

    // Create 9 decided screens + 1 draft screen
    for (let i = 1; i <= 9; i += 1) {
      await store.createArtboard({
        boardId: board.id,
        title: `Screen ${i}`,
        html: `<main>Screen ${i}</main>`,
        sectionId: sec.id,
        status: 'decided',
      });
    }
    await store.createArtboard({
      boardId: board.id,
      title: 'Draft Screen',
      html: '<main>Draft</main>',
      sectionId: sec.id,
      status: 'draft',
    });

    let captureCalls = 0;
    const availableRenderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async () => {
        captureCalls += 1;
        return {
          mode: 'chromium',
          imageBytes: TINY_JPG_BYTES,
          mimeType: 'image/jpeg',
          domMetrics: {
            horizontalOverflowPx: 0,
            clippedSelectors: [],
            lowContrastSelectors: [],
            brokenImages: [],
            runtimeErrors: [],
          },
        };
      },
      renderPdfPages: async () => [],
      close: async () => {},
    };

    const server1 = createCanvasMcpServer({
      store,
      assetStore,
      screenshotRenderer: availableRenderer,
    });
    const [c1, s1] = InMemoryTransport.createLinkedPair();
    const client1 = new Client({ name: 'handoff-mcp-1', version: '1.0.0' });
    await Promise.all([server1.connect(s1), client1.connect(c1)]);

    try {
      // 1. Default includePreviews: false -> 0 renderer calls, 0 image blocks, 9 decided screens
      const defaultRes = await client1.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id },
      });
      expect(captureCalls).toBe(0);
      expect(
        (defaultRes.content as Array<{ type: string }>).filter((b) => b.type === 'image'),
      ).toHaveLength(0);
      const defaultPayload = parseJson<HandoffPayload>(defaultRes);
      expect(defaultPayload.artboards).toHaveLength(9);
      expect(defaultPayload.previews).toBeUndefined();

      // 1b. includeHtml: false -> omits HTML and includes compact htmlFeatures counts
      const metaArtboard = await store.createArtboard({
        boardId: board.id,
        title: 'Motion Screen',
        html: '<style>@keyframes a{from{opacity:0}to{opacity:1}}</style><svg><rect/></svg><canvas></canvas><script>console.log(1)</script>',
        sectionId: sec.id,
        status: 'decided',
      });
      const compactRes = await client1.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id, artboardIds: [metaArtboard.id], includeHtml: false },
      });
      const compactPayload = parseJson<{
        artboards: Array<{
          id: string;
          html?: string;
          htmlBytes?: number;
          htmlFeatures?: {
            hasCanvas: boolean;
            hasScript: boolean;
            svgCount: number;
            keyframeCount: number;
          };
        }>;
      }>(compactRes);
      expect(compactPayload.artboards).toHaveLength(1);
      expect(compactPayload.artboards[0]?.html).toBeUndefined();
      expect(compactPayload.artboards[0]?.htmlBytes).toBeGreaterThan(0);
      expect(compactPayload.artboards[0]?.htmlFeatures).toEqual({
        hasCanvas: true,
        hasScript: true,
        svgCount: 1,
        keyframeCount: 1,
      });

      // 2. includePreviews: true -> capped at 8 screens + warning for 9th
      const previewRes = await client1.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id, includePreviews: true },
      });
      expect(captureCalls).toBe(8);
      const imgBlocks = (
        previewRes.content as Array<{ type: string; mimeType?: string; data?: string }>
      ).filter((b) => b.type === 'image');
      expect(imgBlocks).toHaveLength(8);
      expect(imgBlocks[0]?.mimeType).toBe('image/jpeg');
      const previewPayload = parseJson<HandoffPayload>(previewRes);
      expect(previewPayload.previews).toHaveLength(8);
      expect(previewPayload.warnings.some((w) => /cap|8|Screen 9/i.test(w))).toBe(true);

      // 3. Structured StoreError rejection on invalid status
      const badStatus = await client1.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id, status: 'bogus' },
      });
      expect(badStatus.isError).toBe(true);
      expect(parseJson<{ code: string }>(badStatus).code).toBe('VALIDATION_ERROR');
    } finally {
      await client1.close();
      await server1.close();
    }

    // 4. Unavailable Chromium renderer falls back cleanly with warning
    const unavailableRenderer: ScreenshotRenderer = {
      isAvailable: async () => false,
      captureHtml: async () => {
        throw new Error('should not be called');
      },
      renderPdfPages: async () => [],
      close: async () => {},
    };
    const server2 = createCanvasMcpServer({
      store,
      assetStore,
      screenshotRenderer: unavailableRenderer,
    });
    const [c2, s2] = InMemoryTransport.createLinkedPair();
    const client2 = new Client({ name: 'handoff-mcp-2', version: '1.0.0' });
    await Promise.all([server2.connect(s2), client2.connect(c2)]);

    try {
      const res2 = await client2.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id, includePreviews: true },
      });
      expect(res2.isError).not.toBe(true);
      const payload2 = parseJson<HandoffPayload>(res2);
      expect(payload2.previews).toEqual([]);
      expect(payload2.warnings.some((w) => /chromium|unavailable|preview/i.test(w))).toBe(true);
    } finally {
      await client2.close();
      await server2.close();
    }
  });

  it('scopes export_handoff by pageId and rejects combined pageId + artboardIds', async () => {
    const board = await store.createBoard({ name: 'Multi-Page Export' });
    const page1 = (await store.listBoardPages(board.id))[0]!;
    const page2 = await store.createBoardPage({ boardId: board.id, name: 'Settings' });

    const a1 = await store.createArtboard({
      boardId: board.id,
      pageId: page1.id,
      title: 'P1 Home',
      html: '<main>P1</main>',
      status: 'decided',
    });
    const a2 = await store.createArtboard({
      boardId: board.id,
      pageId: page2.id,
      title: 'P2 Settings',
      html: '<main>P2</main>',
      status: 'decided',
    });

    const server = createCanvasMcpServer({ store, assetStore });
    const [c, s] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'handoff-page-scope', version: '1.0.0' });
    await Promise.all([server.connect(s), client.connect(c)]);

    try {
      const p1Res = await client.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id, pageId: page1.id },
      });
      expect(p1Res.isError).not.toBe(true);
      const p1Payload = parseJson<HandoffPayload>(p1Res);
      expect(p1Payload.scope.mode).toBe('page');
      expect(p1Payload.scope.pageId).toBe(page1.id);
      expect(p1Payload.artboards.map((a) => a.id)).toEqual([a1.id]);

      const conflictRes = await client.callTool({
        name: 'export_handoff',
        arguments: { boardId: board.id, pageId: page2.id, artboardIds: [a2.id] },
      });
      expect(conflictRes.isError).toBe(true);
      const err = parseJson<{ code: string }>(conflictRes);
      expect(err.code).toBe('VALIDATION_ERROR');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
