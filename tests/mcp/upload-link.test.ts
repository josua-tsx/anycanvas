import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { encodeJpeg } from '../../src/server/image-pixels.js';
import { resolveMcpDeps } from '../../src/server/mcp/helpers.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { mountUploadLinkRoute } from '../../src/server/upload-link.js';
import { CLOUD_TEST_OAUTH_ENV } from '../helpers/cloud-auth.js';

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content.find((c) => c.type === 'text')?.text ?? '') as T;
}

function sampleJpeg(): Uint8Array<ArrayBuffer> {
  const width = 64;
  const height = 64;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i * 4);
  }
  return new Uint8Array(encodeJpeg({ width, height, data }, 85));
}

let tempDir = '';
let store: SqliteCanvasStore;
let client: Client;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-upload-link-'));
  store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
});

afterEach(async () => {
  await client?.close().catch(() => {});
  store.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('upload links for agents without file access', () => {
  it('hands out a link on localPath and corrupt-image errors, and the link stores and splits raw bytes', async () => {
    const deps = {
      store,
      assetStore: new LocalDiskAssetStore(join(tempDir, 'assets')),
      runtimeConfig: parseRuntimeConfig({
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      }),
      getBaseUrl: () => 'https://app.example.com',
    };
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'upload-link-test', version: '1.0.0' });
    await Promise.all([
      createCanvasMcpServer(deps).connect(serverTransport),
      client.connect(clientTransport),
    ]);
    const app = new Hono();
    mountUploadLinkRoute(app, resolveMcpDeps(deps));

    const local = parseToolJson<{ code: string; uploadUrl: string; uploadCommand: string }>(
      await client.callTool({
        name: 'board_references',
        arguments: { action: 'upload_asset', localPath: '/tmp/sheet.jpg' },
      }),
    );
    expect(local.code).toBe('CLOUD_CAPABILITY_DISABLED');
    expect(local.uploadUrl).toMatch(/^https:\/\/app\.example\.com\/mcp\/upload\/[\w-]{32}$/);
    expect(local.uploadCommand).toContain(`--data-binary @FILE '${local.uploadUrl}'`);

    const jpeg = sampleJpeg();
    const truncated = Buffer.from(jpeg.slice(0, jpeg.length >> 1)).toString('base64');
    const corruptResult = await client.callTool({
      name: 'board_references',
      arguments: { action: 'upload_asset', dataUrl: `data:image/jpeg;base64,${truncated}` },
    });
    expect(corruptResult.isError).toBe(true);
    const corrupt = parseToolJson<{ code: string; uploadUrl?: string }>(corruptResult);
    expect(corrupt.code).toBe('CORRUPT_IMAGE');
    expect(corrupt.uploadUrl).toBeDefined();

    const path = new URL(local.uploadUrl).pathname;
    const split = await app.request(`${path}?grid=2`, { method: 'POST', body: jpeg });
    expect(split.status).toBe(201);
    const body = (await split.json()) as { url: string; mimeType: string; tiles: string[] };
    expect(body.mimeType).toBe('image/jpeg');
    expect(body.url).toMatch(/^\/oc-assets\//);
    expect(body.tiles).toHaveLength(4);

    const broken = await app.request(path, { method: 'POST', body: jpeg.slice(0, 200) });
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as { code: string }).code).toBe('CORRUPT_IMAGE');

    const text = await app.request(path, { method: 'POST', body: 'not an image' });
    expect(((await text.json()) as { code: string }).code).toBe('INVALID_ASSET');

    const unknown = await app.request('/mcp/upload/nope', { method: 'POST', body: jpeg });
    expect(unknown.status).toBe(401);
  });
});
