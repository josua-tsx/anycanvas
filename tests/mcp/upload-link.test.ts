import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentActivityTracker } from '../../src/server/agent-activity.js';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { encodeJpeg } from '../../src/server/image-pixels.js';
import { resolveMcpDeps } from '../../src/server/mcp/helpers.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { SlidingWindowRateLimiter } from '../../src/server/rate-limit.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { createUploadLink, mountUploadLinkRoute } from '../../src/server/upload-link.js';
import { MAX_BINARY_ASSET_BYTES } from '../../src/shared/types.js';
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

const MINIMAL_PDF_BYTES = new TextEncoder().encode(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>\nendobj\n5 0 obj\n<< /Length 44 >>\nstream\nBT /F1 18 Tf 72 700 Td (Ref PDF) Tj ET\nendstream\nendobj\ntrailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF',
);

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
  it('mints non-error short-lived asset links, adds --noproxy for loopback, and reuses active tokens (AC-4, AC-5, AC-7)', async () => {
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

    const localRes = await client.callTool({
      name: 'board_references',
      arguments: { action: 'upload_asset', localPath: '/tmp/sheet.jpg' },
    });
    expect(localRes.isError).not.toBe(true);
    const local = parseToolJson<{
      uploadUrl: string;
      uploadCommand: string;
      expiresInSec: number;
      uploadHint: string;
    }>(localRes);
    expect(local.uploadUrl).toMatch(/^https:\/\/app\.example\.com\/mcp\/upload\/[\w-]{32}$/);
    expect(local.uploadCommand).toBe(`curl -sS --data-binary @FILE '${local.uploadUrl}'`);
    expect(local.expiresInSec).toBe(600);

    const noBytesRes = await client.callTool({
      name: 'board_references',
      arguments: { action: 'upload_asset', grid: 2 },
    });
    expect(noBytesRes.isError).not.toBe(true);
    const boundGridLink = parseToolJson<{ uploadUrl: string }>(noBytesRes);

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

    // Token works across multiple POSTs and bound grid
    const boundPath = new URL(boundGridLink.uploadUrl).pathname;
    const boundSplit = await app.request(boundPath, { method: 'POST', body: jpeg });
    expect(boundSplit.status).toBe(201);
    const boundBody = (await boundSplit.json()) as {
      assetKey: string;
      url: string;
      mimeType: string;
      bytes: number;
      tiles: string[];
    };
    expect(boundBody.assetKey).toBeTruthy();
    expect(boundBody.tiles).toHaveLength(4);

    // Invalid grid rejected with 400
    const path = new URL(local.uploadUrl).pathname;
    const badGrid = await app.request(`${path}?grid=9`, { method: 'POST', body: jpeg });
    expect(badGrid.status).toBe(400);
    expect(((await badGrid.json()) as { code: string }).code).toBe('VALIDATION_ERROR');

    // Corrupt image rejected with 400 and leaves token reusable
    const broken = await app.request(path, { method: 'POST', body: jpeg.slice(0, 200) });
    expect(broken.status).toBe(400);
    expect(((await broken.json()) as { code: string }).code).toBe('CORRUPT_IMAGE');

    const retry = await app.request(`${path}?grid=2`, { method: 'POST', body: jpeg });
    expect(retry.status).toBe(201);

    const text = await app.request(path, { method: 'POST', body: 'not an image' });
    expect(((await text.json()) as { code: string }).code).toBe('INVALID_ASSET');

    const tooLarge = await app.request(path, {
      method: 'POST',
      body: new Uint8Array(MAX_BINARY_ASSET_BYTES + 1),
    });
    expect(tooLarge.status).toBe(413);

    const unknown = await app.request('/mcp/upload/nope', { method: 'POST', body: jpeg });
    expect(unknown.status).toBe(401);

    const expiredToken = createUploadLink(
      {
        workspaceId: 'local',
        workspaceKind: 'local',
        workspacePlan: 'free',
        workspaceRole: 'owner',
        sessionId: null,
        agentName: null,
        mode: 'asset',
      },
      Date.now() - 11 * 60_000,
    );
    const expired = await app.request(`/mcp/upload/${expiredToken}`, {
      method: 'POST',
      body: jpeg,
    });
    expect(expired.status).toBe(401);
    expect(((await expired.json()) as { code: string }).code).toBe('UNAUTHORIZED');

    // Loopback origins emit --noproxy '*'
    for (const base of ['http://127.0.0.1:4321', 'http://localhost:4321', 'http://[::1]:4321']) {
      const loopServer = createCanvasMcpServer({ ...deps, getBaseUrl: () => base });
      const [lt1, lt2] = InMemoryTransport.createLinkedPair();
      const lc = new Client({ name: 'loop-test', version: '1.0.0' });
      await Promise.all([loopServer.connect(lt2), lc.connect(lt1)]);
      const res = parseToolJson<{ uploadCommand: string }>(
        await lc.callTool({ name: 'board_references', arguments: { action: 'upload_asset' } }),
      );
      expect(res.uploadCommand).toContain("curl --noproxy '*' -sS --data-binary @FILE");
      await lc.close();
      await loopServer.close();
    }
  });

  it('mints reference-mode links for board_references(add), renders Cloud Pro PDF previews, and enforces workspace isolation (AC-4..AC-7)', async () => {
    const assetStore = new LocalDiskAssetStore(join(tempDir, 'assets'));
    const jpeg = sampleJpeg();
    const renderer: ScreenshotRenderer = {
      isAvailable: async () => true,
      captureHtml: async () => ({ mode: 'static_fallback' as const }),
      renderPdfPages: vi.fn(async () => [jpeg]),
      close: async () => {},
    };
    const runtimeConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      OPEN_CANVAS_VISION_ENABLED: 'true',
      OPEN_CANVAS_VISION_URL: 'https://vision.example.com',
      OPEN_CANVAS_VISION_TOKEN: 'secret-token',
      ...CLOUD_TEST_OAUTH_ENV,
    });
    const deps = {
      store,
      assetStore,
      screenshotRenderer: renderer,
      runtimeConfig,
      rateLimiter: new SlidingWindowRateLimiter(),
      workspaceId: 'ws-a',
      workspaceKind: 'personal' as const,
      workspacePlan: 'pro' as const,
      workspaceRole: 'owner' as const,
      getBaseUrl: () => 'https://app.example.com',
    };

    const boardA = await store.createBoard({ name: 'Board A', workspaceId: 'ws-a' });
    const boardB = await store.createBoard({ name: 'Board B', workspaceId: 'ws-b' });

    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'ref-link-test', version: '1.0.0' });
    await Promise.all([createCanvasMcpServer(deps).connect(sTrans), client.connect(cTrans)]);
    const app = new Hono();
    mountUploadLinkRoute(app, resolveMcpDeps(deps));

    // Missing filename when neither localPath nor dataUrl is given
    const missingName = await client.callTool({
      name: 'board_references',
      arguments: { action: 'add', boardId: boardA.id },
    });
    expect(missingName.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(missingName).code).toBe('VALIDATION_ERROR');

    // Cross-workspace board rejected at mint time
    const wrongWs = await client.callTool({
      name: 'board_references',
      arguments: { action: 'add', boardId: boardB.id, filename: 'spec.png' },
    });
    expect(wrongWs.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(wrongWs).code).toBe('NOT_FOUND');

    // Cloud localPath defaults filename to basename(localPath) and returns okResult link
    const imgLinkRes = await client.callTool({
      name: 'board_references',
      arguments: {
        action: 'add',
        boardId: boardA.id,
        localPath: '/tmp/brand-hero.jpg',
        role: 'brand',
      },
    });
    expect(imgLinkRes.isError).not.toBe(true);
    const imgLink = parseToolJson<{ uploadUrl: string }>(imgLinkRes);
    const imgPath = new URL(imgLink.uploadUrl).pathname;

    // Reject ?grid= on reference-mode token
    const gridOnRef = await app.request(`${imgPath}?grid=2`, { method: 'POST', body: jpeg });
    expect(gridOnRef.status).toBe(400);
    expect(((await gridOnRef.json()) as { code: string }).code).toBe('VALIDATION_ERROR');

    // Corrupt image rejected with 400 and stores 0 references
    const badImg = await app.request(imgPath, { method: 'POST', body: jpeg.slice(0, 120) });
    expect(badImg.status).toBe(400);
    expect(((await badImg.json()) as { code: string }).code).toBe('CORRUPT_IMAGE');
    expect(await store.listBoardReferences(boardA.id)).toHaveLength(0);

    // Corrupt dataUrl on board_references(add) returns CORRUPT_IMAGE + uploadUrl hint
    const corruptAddRes = await client.callTool({
      name: 'board_references',
      arguments: {
        action: 'add',
        boardId: boardA.id,
        filename: 'corrupt-add.jpg',
        dataUrl: `data:image/jpeg;base64,${Buffer.from(jpeg.slice(0, jpeg.length >> 1)).toString('base64')}`,
      },
    });
    expect(corruptAddRes.isError).toBe(true);
    const corruptAdd = parseToolJson<{ code: string; uploadUrl?: string }>(corruptAddRes);
    expect(corruptAdd.code).toBe('CORRUPT_IMAGE');
    expect(corruptAdd.uploadUrl).toContain('/mcp/upload/');

    // Valid image upload returns 201 { reference }
    const okImg = await app.request(imgPath, { method: 'POST', body: jpeg });
    expect(okImg.status).toBe(201);
    const okImgBody = (await okImg.json()) as {
      reference: { filename: string; role: string; kind: string };
    };
    expect(okImgBody.reference.filename).toBe('brand-hero.jpg');
    expect(okImgBody.reference.role).toBe('brand');
    expect(okImgBody.reference.kind).toBe('image');

    // PDF reference via upload link renders Cloud Pro preview pages
    const pdfLink = parseToolJson<{ uploadUrl: string }>(
      await client.callTool({
        name: 'board_references',
        arguments: { action: 'add', boardId: boardA.id, filename: 'deck.pdf', role: 'spec' },
      }),
    );
    const pdfRes = await app.request(new URL(pdfLink.uploadUrl).pathname, {
      method: 'POST',
      body: MINIMAL_PDF_BYTES,
    });
    expect(pdfRes.status).toBe(201);
    const pdfBody = (await pdfRes.json()) as {
      reference: { kind: string; status: string; previewPageCount: number };
    };
    expect(pdfBody.reference.kind).toBe('pdf');
    expect(pdfBody.reference.status).toBe('ready');
    expect(pdfBody.reference.previewPageCount).toBe(1);

    // UTF-8 doc reference via upload link
    const docLink = parseToolJson<{ uploadUrl: string }>(
      await client.callTool({
        name: 'board_references',
        arguments: { action: 'add', boardId: boardA.id, filename: 'copy.md' },
      }),
    );
    const docRes = await app.request(new URL(docLink.uploadUrl).pathname, {
      method: 'POST',
      body: '# Heading\nReal copy',
    });
    expect(docRes.status).toBe(201);
    expect(((await docRes.json()) as { reference: { kind: string } }).reference.kind).toBe('doc');

    // Deleting board invalidates reference upload token with 404
    await store.deleteBoard(boardA.id);
    const deletedBoardPost = await app.request(imgPath, { method: 'POST', body: jpeg });
    expect(deletedBoardPost.status).toBe(404);
  });

  it('tracks ok Agent Hub activity with sessionId, agentName, and boardId on link mint and upload (AC-8)', async () => {
    const agentActivity = new AgentActivityTracker();
    try {
      const board = await store.createBoard({ name: 'Hub Board', workspaceId: 'ws-hub' });
      const deps = {
        store,
        assetStore: new LocalDiskAssetStore(join(tempDir, 'assets')),
        runtimeConfig: parseRuntimeConfig({
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
          ...CLOUD_TEST_OAUTH_ENV,
        }),
        workspaceId: 'ws-hub',
        agentActivity,
        requestSessionId: 'sess-hub-1',
        requestClientName: 'Antigravity',
        getBaseUrl: () => 'https://app.example.com',
      };
      const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
      client = new Client({ name: 'Antigravity', version: '1.0.0' });
      await Promise.all([createCanvasMcpServer(deps).connect(sTrans), client.connect(cTrans)]);
      const app = new Hono();
      mountUploadLinkRoute(app, resolveMcpDeps(deps));

      const jpeg = sampleJpeg();
      const assetLink = parseToolJson<{ uploadUrl: string }>(
        await client.callTool({ name: 'board_references', arguments: { action: 'upload_asset' } }),
      );
      await app.request(new URL(assetLink.uploadUrl).pathname, { method: 'POST', body: jpeg });

      const refLink = parseToolJson<{ uploadUrl: string }>(
        await client.callTool({
          name: 'board_references',
          arguments: { action: 'add', boardId: board.id, filename: 'hub.jpg' },
        }),
      );
      await app.request(new URL(refLink.uploadUrl).pathname, { method: 'POST', body: jpeg });

      const snap = agentActivity.getSnapshot('ws-hub');
      expect(snap.lastError).toBeNull();
      expect(snap.recentEvents[0]).toMatchObject({
        status: 'ok',
        toolName: 'board_references',
        sessionId: 'sess-hub-1',
        agentName: 'Antigravity',
        boardId: board.id,
      });
      expect(snap.recentEvents[2]).toMatchObject({
        status: 'ok',
        toolName: 'board_references',
        sessionId: 'sess-hub-1',
        agentName: 'Antigravity',
        boardId: null,
      });
    } finally {
      agentActivity.dispose();
    }
  });
});
