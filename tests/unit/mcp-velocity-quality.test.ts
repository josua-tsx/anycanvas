import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { Artboard } from '../../src/shared/types.js';

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BYTES.toString('base64')}`;

function parseJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const first = (result.content as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text',
  )?.text;
  return JSON.parse(first!) as T;
}

describe('MCP design velocity & quality upgrades', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  async function setupHarness() {
    const dir = mkdtempSync(join(tmpdir(), 'oc-mcp-vel-'));
    tempDirs.push(dir);
    const store = new SqliteCanvasStore(':memory:');
    const assetStore = new LocalDiskAssetStore(join(dir, 'assets'));
    const server = createCanvasMcpServer({ store, assetStore });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'velocity-test', version: '1.0.0' });
    await Promise.all([server.connect(sTrans), client.connect(cTrans)]);
    return {
      dir,
      store,
      assetStore,
      client,
      async cleanup() {
        await client.close();
        await server.close();
        store.close();
      },
    };
  }

  it('clones an existing artboard via create_artboard(cloneFromArtboardId, edits) inheriting layout, tokens, and tweaks', async () => {
    const { client, cleanup } = await setupHarness();
    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({
          name: 'boards',
          arguments: {
            action: 'create',
            name: 'Clone Board',
            tokensCss: ':root { --bg: #fff; --ink: #111; }',
          },
        }),
      );

      const { artboardSummary: source } = parseJson<{ artboardSummary: { id: string } }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [
              {
                title: 'Light Base',
                html: '<main data-theme="light"><h1>Studio Light</h1><p>Base shell</p></main>',
                tokensCss: ':root { --accent: #0369a1; }',
                viewportPreset: 'mobile',
                width: 390,
                height: 844,
              },
            ],
          },
        }),
      );

      const tweakPatch = await client.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: source.id,
          tweakControls: [
            {
              label: 'Theme',
              kind: 'toggle',
              target: 'data-theme',
              onValue: 'dark',
              offValue: 'light',
              value: 'light',
            },
          ],
        },
      });
      expect(tweakPatch.isError).not.toBe(true);

      const cloneRes = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            {
              title: 'Dark Variant',
              cloneFromArtboardId: source.id,
              edits: [
                { oldText: 'data-theme="light"', newText: 'data-theme="dark"' },
                { oldText: 'Studio Light', newText: 'Studio Dark' },
              ],
            },
          ],
        },
      });
      expect(cloneRes.isError).toBeUndefined();
      const { artboardSummary: clonedSummary } = parseJson<{ artboardSummary: { id: string } }>(
        cloneRes,
      );

      const { artboard: cloned } = parseJson<{ artboard: Artboard }>(
        await client.callTool({
          name: 'get_artboard',
          arguments: { artboardId: clonedSummary.id },
        }),
      );
      expect(cloned.title).toBe('Dark Variant');
      expect(cloned.html).toContain('data-theme="dark"');
      expect(cloned.html).toContain('Studio Dark');
      expect(cloned.width).toBe(390);
      expect(cloned.height).toBe(844);
      expect(cloned.viewportPreset).toBe('mobile');
      expect(cloned.tokensCss).toBe(':root { --accent: #0369a1; }');
      expect(cloned.tweakControls).toHaveLength(1);

      // Validation edge cases
      const bothRes = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'Invalid Both', html: '<p>hi</p>', cloneFromArtboardId: source.id }],
        },
      });
      expect(bothRes.isError).toBe(true);
      expect(parseJson<{ code: string }>(bothRes).code).toBe('VALIDATION_ERROR');

      const neitherRes = await client.callTool({
        name: 'create_artboards',
        arguments: { boardId: board.id, screens: [{ title: 'Invalid Neither' }] },
      });
      expect(neitherRes.isError).toBe(true);
      expect(parseJson<{ code: string }>(neitherRes).code).toBe('VALIDATION_ERROR');

      const editsWithoutClone = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [
            {
              title: 'Invalid Edits',
              html: '<p>hi</p>',
              edits: [{ oldText: 'hi', newText: 'bye' }],
            },
          ],
        },
      });
      expect(editsWithoutClone.isError).toBe(true);
      expect(parseJson<{ code: string }>(editsWithoutClone).code).toBe('VALIDATION_ERROR');

      const missingSource = await client.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: board.id,
          screens: [{ title: 'Missing Source', cloneFromArtboardId: 'does-not-exist' }],
        },
      });
      expect(missingSource.isError).toBe(true);
      expect(parseJson<{ code: string }>(missingSource).code).toBe('NOT_FOUND');
    } finally {
      await cleanup();
    }
  });

  it('uploads local image files and data URLs into /oc-assets/* via board_references(upload_asset)', async () => {
    const { dir, client, assetStore, cleanup } = await setupHarness();
    try {
      const localImg = join(dir, 'sky.png');
      writeFileSync(localImg, TINY_PNG_BYTES);

      const fromPathRes = await client.callTool({
        name: 'board_references',
        arguments: { action: 'upload_asset', localPath: localImg },
      });
      expect(fromPathRes.isError).toBeUndefined();
      const uploadedFromPath = parseJson<{
        assetKey: string;
        url: string;
        mimeType: string;
        bytes: number;
      }>(fromPathRes);
      expect(uploadedFromPath.url).toBe(`/oc-assets/${uploadedFromPath.assetKey}`);
      expect(uploadedFromPath.mimeType).toBe('image/png');
      expect(uploadedFromPath.bytes).toBe(TINY_PNG_BYTES.byteLength);

      const stored = await assetStore.get(uploadedFromPath.assetKey);
      expect(stored?.bytes.byteLength).toBe(TINY_PNG_BYTES.byteLength);

      const fromDataUrlRes = await client.callTool({
        name: 'board_references',
        arguments: { action: 'upload_asset', dataUrl: TINY_PNG_DATA_URL },
      });
      expect(fromDataUrlRes.isError).toBeUndefined();
      const uploadedFromDataUrl = parseJson<{ assetKey: string; url: string }>(fromDataUrlRes);
      expect(uploadedFromDataUrl.assetKey).toBe(uploadedFromPath.assetKey);

      // Rejects spoofed magic bytes and missing files
      const badPng = join(dir, 'fake.png');
      writeFileSync(badPng, Buffer.from('not-a-png'));
      const badMagicRes = await client.callTool({
        name: 'board_references',
        arguments: { action: 'upload_asset', localPath: badPng },
      });
      expect(badMagicRes.isError).toBe(true);
      expect(parseJson<{ code: string }>(badMagicRes).code).toBe('INVALID_ASSET');

      const missingFileRes = await client.callTool({
        name: 'board_references',
        arguments: { action: 'upload_asset', localPath: join(dir, 'missing.png') },
      });
      expect(missingFileRes.isError).toBe(true);
      expect(parseJson<{ code: string }>(missingFileRes).code).toBe('INVALID_ASSET');
    } finally {
      await cleanup();
    }
  });

  it('saves a chat-shared image as a board reference via board_references(add)', async () => {
    const { client, cleanup } = await setupHarness();
    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'create', name: 'Reference Board' },
        }),
      );

      const addRes = await client.callTool({
        name: 'board_references',
        arguments: {
          action: 'add',
          boardId: board.id,
          dataUrl: TINY_PNG_DATA_URL,
          filename: 'kabi-home.png',
          role: 'inspiration',
        },
      });
      expect(addRes.isError).toBeUndefined();
      const { reference } = parseJson<{
        reference: { id: string; filename: string; role: string; kind: string };
      }>(addRes);
      expect(reference).toMatchObject({
        filename: 'kabi-home.png',
        role: 'inspiration',
        kind: 'image',
      });

      const listRes = await client.callTool({
        name: 'board_references',
        arguments: { action: 'list', boardId: board.id },
      });
      const { references } = parseJson<{ references: Array<{ id: string }> }>(listRes);
      expect(references.map((r) => r.id)).toEqual([reference.id]);

      const missingName = await client.callTool({
        name: 'board_references',
        arguments: { action: 'add', boardId: board.id, dataUrl: TINY_PNG_DATA_URL },
      });
      expect(missingName.isError).toBe(true);
      expect(parseJson<{ code: string }>(missingName).code).toBe('VALIDATION_ERROR');
    } finally {
      await cleanup();
    }
  });

  it('includes canonical tweakControls shape hints in VALIDATION_ERROR messages', async () => {
    const { client, cleanup } = await setupHarness();
    try {
      const { board } = parseJson<{ board: { id: string } }>(
        await client.callTool({
          name: 'boards',
          arguments: { action: 'create', name: 'Hint Board' },
        }),
      );

      const { artboardSummary: targetArtboard } = parseJson<{
        artboardSummary: { id: string };
      }>(
        await client.callTool({
          name: 'create_artboards',
          arguments: {
            boardId: board.id,
            screens: [{ title: 'Bad Tweaks', html: '<main><h1>Hi</h1></main>' }],
          },
        }),
      );

      const badIdRes = await client.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: targetArtboard.id,
          tweakControls: [{ label: 'Accent', target: '--accent' }],
        },
      });
      expect(badIdRes.isError).toBe(true);
      const err1 = parseJson<{ error: string; code: string }>(badIdRes);
      expect(err1.code).toBe('VALIDATION_ERROR');
      expect(err1.error).toContain(
        'tweakControls[0].kind must be slider, color, select, or toggle',
      );
      expect(err1.error).toContain('target: "--var"|"data-*"');

      const badTargetRes = await client.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: targetArtboard.id,
          tweakControls: [{ label: 'Accent', kind: 'color', target: '', value: '#111' }],
        },
      });
      expect(badTargetRes.isError).toBe(true);
      const err2 = parseJson<{ error: string; code: string }>(badTargetRes);
      expect(err2.code).toBe('VALIDATION_ERROR');
      expect(err2.error).toContain('target: "--var"|"data-*"');
    } finally {
      await cleanup();
    }
  });
});
