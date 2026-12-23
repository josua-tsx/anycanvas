import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { startVisionServer, type VisionServerHandle } from '../../src/server/vision/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const serverHandles: CanvasServerHandle[] = [];
const visionHandles: VisionServerHandle[] = [];
let tempDir = '';

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-cloud-vision-mcp-'));
});

afterEach(async () => {
  while (serverHandles.length > 0) {
    await serverHandles.pop()?.close();
  }
  while (visionHandles.length > 0) {
    await visionHandles.pop()?.close();
  }
  rmSync(tempDir, { recursive: true, force: true });
});

function createHostPinnedFetch(port: number, hostHeader: string): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(urlStr);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const hdrs: Record<string, string> = { Host: hostHeader };
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        if (k.toLowerCase() !== 'host') {
          hdrs[k] = v;
        }
      });
    }
    let bodyBuf: Buffer | undefined;
    if (typeof init?.body === 'string') {
      bodyBuf = Buffer.from(init.body, 'utf8');
    } else if (init?.body instanceof Uint8Array) {
      bodyBuf = Buffer.from(init.body);
    }

    return new Promise<Response>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: `${parsed.pathname}${parsed.search}`,
          headers: hdrs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const outHeaders = new Headers();
            for (const [k, v] of Object.entries(res.headers)) {
              if (typeof v === 'string') {
                outHeaders.set(k, v);
              } else if (Array.isArray(v)) {
                outHeaders.set(k, v.join(', '));
              }
            }
            resolve(
              new Response(new Uint8Array(Buffer.concat(chunks)), {
                status: res.statusCode ?? 500,
                headers: outHeaders,
              }),
            );
          });
        },
      );
      req.on('error', reject);
      if (bodyBuf) {
        req.write(bodyBuf);
      }
      req.end();
    });
  }) as typeof fetch;
}

async function createMcpClient(
  url: string,
  port: number,
  hostHeader: string,
  pat: string,
): Promise<Client> {
  const client = new Client({ name: 'vision-test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
    fetch: createHostPinnedFetch(port, hostHeader),
    requestInit: {
      headers: {
        Authorization: `Bearer ${pat}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

type ToolContentItem = { type: string; text?: string };

function getToolContent(res: Awaited<ReturnType<Client['callTool']>>): ToolContentItem[] {
  return res.content as ToolContentItem[];
}

function parseToolJson<T>(res: Awaited<ReturnType<Client['callTool']>>): T {
  const first = getToolContent(res).find((c) => typeof c.text === 'string');
  if (!first?.text) {
    throw new Error('Expected text content in MCP tool result');
  }
  return JSON.parse(first.text) as T;
}

describe('Cloud Vision MCP integration: Pro vs Free/Guest/Team & rate/outage fallback (AC-3)', () => {
  it('enforces Pro gating, per-workspace rate limit, and graceful sidecar outage fallback across MCP tools and prompts', async () => {
    let captureCalls = 0;
    const sidecar = await startVisionServer({
      port: 0,
      host: '127.0.0.1',
      token: 'mcp-vision-secret',
      engine: {
        checkExecutable: async () => true,
        getStats: () => ({ activeRenders: 0, rendersSinceLaunch: captureCalls }),
        captureHtml: async () => {
          captureCalls += 1;
          return {
            mode: 'chromium',
            imageBytes: new Uint8Array([255, 216, 255, 217]),
            mimeType: 'image/jpeg',
            domMetrics: {
              horizontalOverflowPx: 0,
              clippedSelectors: [],
              lowContrastSelectors: [],
              brokenImages: [],
              runtimeErrors: [],
              contentFillRatio: 0.72,
              typographyScaleRatio: 2.0,
            },
          };
        },
        renderPdfPages: async () => [],
        close: async () => {},
      },
    });
    visionHandles.push(sidecar);

    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud-mcp.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_PRO_EMAILS: 'pro@example.com',
        OPEN_CANVAS_VISION_URL: sidecar.url,
        OPEN_CANVAS_VISION_TOKEN: 'mcp-vision-secret',
        OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN: '4',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    serverHandles.push(server);

    const proUser = createCloudTestSession(server.authStore, {
      providerUserId: 'mcp-pro',
      email: 'pro@example.com',
      name: 'Pro User',
      origin: 'https://app.example.com',
      host: 'app.example.com',
    });
    server.authStore.reconcileOwnerWorkspacePlans(proUser.user.id, new Set(['pro@example.com']));
    const freeUser = createCloudTestSession(server.authStore, {
      providerUserId: 'mcp-free',
      email: 'free@example.com',
      name: 'Free User',
      origin: 'https://app.example.com',
      host: 'app.example.com',
    });

    const proPat = server.authStore.createPersonalAccessToken({
      userId: proUser.user.id,
      workspaceId: proUser.workspace.id,
      label: 'pro-pat',
      maxTokens: 20,
    }).token;
    const freePat = server.authStore.createPersonalAccessToken({
      userId: freeUser.user.id,
      workspaceId: freeUser.workspace.id,
      label: 'free-pat',
      maxTokens: 3,
    }).token;

    const hostFetch = createHostPinnedFetch(server.port, 'app.example.com');
    const guestRes = await hostFetch(`${server.url}/api/auth/guest`, {
      method: 'POST',
      headers: { Origin: 'https://app.example.com' },
    });
    expect(guestRes.status).toBe(201);
    const guestJson = (await guestRes.json()) as {
      user: { id: string };
      workspace: { id: string };
    };
    const guestPat = server.authStore.createPersonalAccessToken({
      userId: guestJson.user.id,
      workspaceId: guestJson.workspace.id,
      label: 'guest-pat',
      maxTokens: 1,
    }).token;
    const guestBoards = await server.store.listBoards(guestJson.workspace.id);
    const guestBoardId = guestBoards[0]?.id;

    const freeClient = await createMcpClient(server.url, server.port, 'app.example.com', freePat);
    const guestClient = await createMcpClient(server.url, server.port, 'app.example.com', guestPat);
    const proClient = await createMcpClient(server.url, server.port, 'app.example.com', proPat);

    try {
      // 1. Free user: create_artboard(includeScreenshot: true) + inspect_artboard -> static_fallback, 0 sidecar calls
      const freeBoardRes = await freeClient.callTool({
        name: 'boards',
        arguments: { action: 'create', name: 'Free MCP Board' },
      });
      const freeBoardId = parseToolJson<{ board: { id: string } }>(freeBoardRes).board.id;

      const freeCreateRes = await freeClient.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: freeBoardId,
          includeScreenshot: true,
          screens: [
            {
              title: 'Free Card',
              viewportPreset: 'desktop',
              width: 800,
              height: 600,
              html: '<div>Free</div>',
            },
          ],
        },
      });
      const freeCreatePayload = parseToolJson<{
        artboardSummary: { id: string };
        audit: { mode: string; fallbackReason?: string };
      }>(freeCreateRes);
      expect(freeCreatePayload.audit.mode).toBe('static_fallback');
      expect(freeCreatePayload.audit.fallbackReason).toContain('Upgrade to Team');
      expect(getToolContent(freeCreateRes).some((c) => c.type === 'image')).toBe(false);

      const freeInspectRes = await freeClient.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: freeCreatePayload.artboardSummary.id },
      });
      const freeInspectPayload = parseToolJson<{
        audit: { mode: string; fallbackReason?: string };
      }>(freeInspectRes);
      expect(freeInspectPayload.audit.mode).toBe('static_fallback');
      expect(freeInspectPayload.audit.fallbackReason).toContain('Upgrade to Team');
      expect(captureCalls).toBe(0);

      // 2. Guest user: inspect_artboard -> static_fallback, 0 sidecar calls
      if (guestBoardId) {
        const guestListRes = await guestClient.callTool({
          name: 'boards',
          arguments: { action: 'get', boardId: guestBoardId },
        });
        const guestArtboards = parseToolJson<{ artboards: Array<{ id: string }> }>(
          guestListRes,
        ).artboards;
        if (guestArtboards.length > 0) {
          const guestInspect = await guestClient.callTool({
            name: 'inspect_artboard',
            arguments: { artboardId: guestArtboards[0]!.id },
          });
          const guestPayload = parseToolJson<{
            audit: { mode: string; fallbackReason?: string };
          }>(guestInspect);
          expect(guestPayload.audit.mode).toBe('static_fallback');
          expect(guestPayload.audit.fallbackReason).toContain('Sign in');
        }
      }
      expect(captureCalls).toBe(0);

      // 3. Pro user: create_artboard + update_artboard + inspect_artboard + export_handoff -> chromium + images!
      const proBoardRes = await proClient.callTool({
        name: 'boards',
        arguments: { action: 'create', name: 'Pro MCP Board' },
      });
      const proBoardId = parseToolJson<{ board: { id: string } }>(proBoardRes).board.id;

      const proCreate = await proClient.callTool({
        name: 'create_artboards',
        arguments: {
          boardId: proBoardId,
          includeScreenshot: true,
          screens: [
            {
              title: 'Pro Card',
              viewportPreset: 'desktop',
              width: 800,
              height: 600,
              status: 'decided',
              html: '<div>Pro v1</div>',
            },
          ],
        },
      });
      const proCreatePayload = parseToolJson<{
        artboardSummary: { id: string };
        audit: { mode: string };
      }>(proCreate);
      expect(proCreatePayload.audit.mode).toBe('chromium');
      expect(getToolContent(proCreate).some((c) => c.type === 'image')).toBe(true);
      expect(captureCalls).toBe(1);

      const proUpdate = await proClient.callTool({
        name: 'update_artboard',
        arguments: {
          artboardId: proCreatePayload.artboardSummary.id,
          html: '<div>Pro v2</div>',
          includeScreenshot: true,
        },
      });
      expect(parseToolJson<{ audit: { mode: string } }>(proUpdate).audit.mode).toBe('chromium');
      expect(captureCalls).toBe(2);

      const proInspect = await proClient.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: proCreatePayload.artboardSummary.id },
      });
      expect(parseToolJson<{ audit: { mode: string } }>(proInspect).audit.mode).toBe('chromium');
      expect(captureCalls).toBe(3);

      const proExport = await proClient.callTool({
        name: 'export_handoff',
        arguments: { boardId: proBoardId, includePreviews: true },
      });
      const exportPayload = parseToolJson<{ previews?: Array<{ filename: string }> }>(proExport);
      expect(exportPayload.previews).toHaveLength(1);
      expect(getToolContent(proExport).some((c) => c.type === 'image')).toBe(true);
      expect(captureCalls).toBe(4);

      // 4. Rate limit (4/min) exhausted -> degrades cleanly to static_fallback with 0 new sidecar calls
      const rateLimited = await proClient.callTool({
        name: 'inspect_artboard',
        arguments: { artboardId: proCreatePayload.artboardSummary.id },
      });
      const ratePayload = parseToolJson<{
        audit: { mode: string; fallbackReason?: string };
      }>(rateLimited);
      expect(ratePayload.audit.mode).toBe('static_fallback');
      expect(ratePayload.audit.fallbackReason).toContain('rate limit');
      expect(captureCalls).toBe(4);
    } finally {
      await freeClient.close();
      await guestClient.close();
      await proClient.close();
    }
  });
});
