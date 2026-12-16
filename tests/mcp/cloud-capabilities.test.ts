import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalDiskAssetStore } from '../../src/server/asset-store.js';
import { createCanvasMcpServer } from '../../src/server/mcp.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import type { ScreenshotRenderer } from '../../src/server/screenshot-renderer.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { CLOUD_TEST_OAUTH_ENV } from '../helpers/cloud-auth.js';

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const firstText = content.find((c) => c.type === 'text')?.text;
  if (!firstText) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(firstText) as T;
}

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

let tempDir = '';
let store: SqliteCanvasStore;
let client: Client;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-mcp-cloud-'));
  store = new SqliteCanvasStore(join(tempDir, 'canvas.db'));
});

afterEach(async () => {
  await client?.close().catch(() => {});
  store.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('MCP cloud capability gates and static fallback (AC-2)', () => {
  it('blocks local-fs tools/prompts and uses static_fallback for inspect_artboard without invoking Chromium', async () => {
    const spyRenderer: ScreenshotRenderer = {
      isAvailable: vi.fn(async () => true),
      captureHtml: vi.fn(async () => ({ mode: 'static_fallback' as const })),
      renderPdfPages: vi.fn(async () => []),
      close: vi.fn(async () => {}),
    };

    const cloudConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      ...CLOUD_TEST_OAUTH_ENV,
    });

    const mcpServer = createCanvasMcpServer({
      store,
      assetStore: new LocalDiskAssetStore(join(tempDir, 'assets')),
      screenshotRenderer: spyRenderer,
      runtimeConfig: cloudConfig,
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'cloud-mcp-test', version: '1.0.0' });
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    const board = await store.createBoard({ name: 'Cloud MCP Board' });
    const artboard = await store.createArtboard({
      boardId: board.id,
      title: 'Dashboard',
      html: '<main><h1>Cloud</h1></main>',
    });

    // 1. create_board with linkedDesignMdPath -> CLOUD_CAPABILITY_DISABLED
    const createLinked = await client.callTool({
      name: 'boards',
      arguments: { action: 'create', name: 'Bad', linkedDesignMdPath: '/tmp/DESIGN.md' },
    });
    expect(createLinked.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(createLinked).code).toBe('CLOUD_CAPABILITY_DISABLED');

    // 2. design_system scan_codebase -> CLOUD_CAPABILITY_DISABLED
    const scanCodebase = await client.callTool({
      name: 'design_system',
      arguments: { action: 'scan_codebase', boardId: board.id, rootPath: '/tmp' },
    });
    expect(scanCodebase.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(scanCodebase).code).toBe('CLOUD_CAPABILITY_DISABLED');

    // 3. design_system import_tokens with localPath -> CLOUD_CAPABILITY_DISABLED, inline content succeeds
    const importLocal = await client.callTool({
      name: 'design_system',
      arguments: { action: 'import_tokens', boardId: board.id, localPath: '/tmp/tokens.css' },
    });
    expect(importLocal.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(importLocal).code).toBe('CLOUD_CAPABILITY_DISABLED');
    expect(parseToolJson<{ error: string }>(importLocal).error).toContain('`content` instead');

    const importInline = await client.callTool({
      name: 'design_system',
      arguments: {
        action: 'import_tokens',
        boardId: board.id,
        content: ':root { --accent: #ff0000; }',
      },
    });
    expect(importInline.isError).not.toBe(true);

    // 4. board_references upload_asset with localPath in cloud mode -> non-error upload link; dataUrl succeeds
    const uploadLocal = await client.callTool({
      name: 'board_references',
      arguments: { action: 'upload_asset', localPath: '/tmp/img.png' },
    });
    expect(uploadLocal.isError).not.toBe(true);
    const localLink = parseToolJson<{ uploadUrl: string; uploadCommand: string }>(uploadLocal);
    expect(localLink.uploadUrl).toContain('/mcp/upload/');
    expect(localLink.uploadCommand).toContain('--data-binary @FILE');

    const uploadDataUrl = await client.callTool({
      name: 'board_references',
      arguments: { action: 'upload_asset', dataUrl: TINY_PNG_DATA_URL },
    });
    expect(uploadDataUrl.isError).not.toBe(true);

    // 5. extract_design_system prompt with codebasePath -> rejected
    await expect(
      client.getPrompt({
        name: 'extract_design_system',
        arguments: { boardId: board.id, codebasePath: '/tmp' },
      }),
    ).rejects.toThrow(/CLOUD_CAPABILITY_DISABLED/);

    // 6. inspect_artboard -> static_fallback with zero Chromium calls
    const inspectRes = await client.callTool({
      name: 'inspect_artboard',
      arguments: { artboardId: artboard.id, includeScreenshot: true, domAudit: true },
    });
    expect(inspectRes.isError).not.toBe(true);
    const inspected = parseToolJson<{ audit: { mode: string } }>(inspectRes);
    expect(inspected.audit.mode).toBe('static_fallback');
    expect(spyRenderer.captureHtml).not.toHaveBeenCalled();
    expect(spyRenderer.isAvailable).not.toHaveBeenCalled();
  });
});
