import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodePng } from '../../src/server/image-pixels.js';
import { S3AssetStore } from '../../src/server/s3-asset-store.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';

const PNG_1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const PNG_2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8]);
const PNG_3 = Buffer.from(
  encodePng({ width: 1, height: 1, data: Uint8Array.from([0, 0, 0, 255]) }),
);
const WOFF2_1 = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x02, 0x03]);

function toDataUrl(buf: Buffer, mime: string): string {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function jsonReq(
  baseUrl: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const target = new URL(baseUrl);
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: target.hostname,
        port: Number(target.port),
        path,
        method,
        headers: {
          Host: HOST,
          Origin: ORIGIN,
          ...headers,
          ...(payload !== undefined
            ? { 'Content-Length': String(Buffer.byteLength(payload)) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode ?? 0,
            json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
          });
        });
      },
    );
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

describe('cloud plans, startup reconciliation & asset GC (AC-1, AC-4)', () => {
  let tempDir: string;
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-cloud-plans-gc-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('enforces Free vs Pro quotas, reconciles plans on restart for existing session & PAT, and keeps downgrade non-destructive (AC-1)', async () => {
    const dbPath = join(tempDir, 'plans.db');

    // Boot 1: alice@example.com is Pro
    const s1 = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        OPEN_CANVAS_PRO_UPGRADE_URL: 'https://billing.example.com/pro',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(s1);

    const alice = createCloudTestSession(s1.authStore, {
      providerUserId: 'gh-alice',
      email: 'alice@example.com',
      name: 'Alice',
    });
    s1.authStore.reconcileWorkspacePlan(alice.workspace.id, s1.runtimeConfig.plans.proEmails);

    const bob = createCloudTestSession(s1.authStore, {
      providerUserId: 'gh-bob',
      email: 'bob@example.com',
      name: 'Bob',
    });

    // Free user Bob is capped at 5 boards & 3 PATs
    const bobMe = await jsonReq(`http://127.0.0.1:${s1.port}`, 'GET', '/api/auth/me', bob.headers);
    expect(bobMe.status).toBe(200);
    expect((bobMe.json.workspace as { plan: string }).plan).toBe('free');
    expect((bobMe.json.usage as { maxBoards: number; maxTokens: number }).maxBoards).toBe(5);
    expect((bobMe.json.usage as { maxTokens: number }).maxTokens).toBe(3);

    for (let i = 1; i <= 5; i += 1) {
      const b = await jsonReq(`http://127.0.0.1:${s1.port}`, 'POST', '/api/boards', bob.headers, {
        name: `Bob ${i}`,
      });
      expect(b.status).toBe(201);
    }
    const bob6th = await jsonReq(
      `http://127.0.0.1:${s1.port}`,
      'POST',
      '/api/boards',
      bob.headers,
      {
        name: 'Bob 6',
      },
    );
    expect(bob6th.status).toBe(403);
    expect(bob6th.json.code).toBe('QUOTA_EXCEEDED');
    expect(String(bob6th.json.error)).toContain('Upgrade to Team');

    // Pro user Alice can create 6 boards and a PAT
    const aliceMe = await jsonReq(
      `http://127.0.0.1:${s1.port}`,
      'GET',
      '/api/auth/me',
      alice.headers,
    );
    expect((aliceMe.json.workspace as { plan: string }).plan).toBe('pro');
    expect((aliceMe.json.usage as { maxBoards: number; maxTokens: number }).maxBoards).toBe(100);

    const aliceBoards: string[] = [];
    for (let i = 1; i <= 6; i += 1) {
      const b = await jsonReq(`http://127.0.0.1:${s1.port}`, 'POST', '/api/boards', alice.headers, {
        name: `Alice ${i}`,
      });
      expect(b.status).toBe(201);
      aliceBoards.push((b.json.board as { id: string }).id);
    }
    const patRes = await jsonReq(
      `http://127.0.0.1:${s1.port}`,
      'POST',
      '/api/auth/tokens',
      alice.headers,
      { label: 'Agent' },
    );
    expect(patRes.status).toBe(201);
    const alicePat = patRes.json.token as string;

    await s1.close();
    handles.pop();

    // Boot 2: alice@example.com removed from OPEN_CANVAS_PRO_EMAILS -> startup reconciles to Free
    const s2 = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(s2);

    // Existing boards are preserved and editable after downgrade
    const listAfter = await jsonReq(
      `http://127.0.0.1:${s2.port}`,
      'GET',
      '/api/boards',
      alice.headers,
    );
    expect((listAfter.json.boards as unknown[]).length).toBe(6);
    const renameAfter = await jsonReq(
      `http://127.0.0.1:${s2.port}`,
      'PATCH',
      `/api/boards/${aliceBoards[0]}`,
      alice.headers,
      { name: 'Alice Renamed' },
    );
    expect(renameAfter.status).toBe(200);

    // New board creation via existing session OR existing MCP PAT is now blocked at Free cap (5)
    const session7th = await jsonReq(
      `http://127.0.0.1:${s2.port}`,
      'POST',
      '/api/boards',
      alice.headers,
      { name: 'Alice 7' },
    );
    expect(session7th.status).toBe(403);
    expect(session7th.json.code).toBe('QUOTA_EXCEEDED');

    const mcpRes = await jsonReq(
      `http://127.0.0.1:${s2.port}`,
      'POST',
      '/mcp',
      {
        Authorization: `Bearer ${alicePat}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'boards', arguments: { action: 'create', name: 'MCP 7th' } },
      },
    );
    const mcpJson = mcpRes.json as {
      result?: { isError?: boolean; content?: Array<{ text?: string }> };
    };
    expect(mcpJson.result?.isError).toBe(true);
    expect(mcpJson.result?.content?.[0]?.text).toContain('QUOTA_EXCEEDED');
  });

  it('refunds workspace assetBytes immediately and calls S3 DELETE only when globally unreferenced (AC-4)', async () => {
    const r2Objects = new Map<string, Uint8Array>();
    const deleteCalls: string[] = [];

    const mockS3 = new S3AssetStore(
      {
        endpoint: 'https://r2.example.com',
        bucket: 'oc-bucket',
        region: 'auto',
        accessKeyId: 'AKID_TEST',
        secretAccessKey: 'SECRET_TEST',
      },
      {
        retryDelayMs: 0,
        fetchImpl: async (input, init) => {
          const url = new URL(String(input));
          const key = url.pathname.split('/').pop() ?? '';
          const method = init?.method ?? 'GET';
          if (method === 'HEAD') {
            return new Response(null, { status: r2Objects.has(key) ? 200 : 404 });
          }
          if (method === 'PUT') {
            const buf = new Uint8Array(await new Response(init?.body).arrayBuffer());
            r2Objects.set(key, buf);
            return new Response(null, { status: 200 });
          }
          if (method === 'DELETE') {
            deleteCalls.push(key);
            const existed = r2Objects.delete(key);
            return new Response(null, { status: existed ? 204 : 404 });
          }
          return new Response(null, { status: 405 });
        },
      },
    );

    const s = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'gc.db'),
      assetStore: mockS3,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(s);

    const userA = createCloudTestSession(s.authStore, {
      providerUserId: 'gh-gc-a',
      email: 'gca@example.com',
      name: 'GC A',
    });
    const userB = createCloudTestSession(s.authStore, {
      providerUserId: 'gh-gc-b',
      email: 'gcb@example.com',
      name: 'GC B',
    });

    const bA = await jsonReq(`http://127.0.0.1:${s.port}`, 'POST', '/api/boards', userA.headers, {
      name: 'GC Board A',
    });
    const boardAId = (bA.json.board as { id: string }).id;
    const bB = await jsonReq(`http://127.0.0.1:${s.port}`, 'POST', '/api/boards', userB.headers, {
      name: 'GC Board B',
    });
    const boardBId = (bB.json.board as { id: string }).id;

    // Upload PNG_1 in both workspaces, PNG_2 for artboard, PNG_3 for ref, WOFF2_1 for font
    const up1A = await jsonReq(`http://127.0.0.1:${s.port}`, 'POST', '/api/assets', userA.headers, {
      dataUrl: toDataUrl(PNG_1, 'image/png'),
    });
    const key1 = (up1A.json.asset as { filename: string }).filename;
    await jsonReq(`http://127.0.0.1:${s.port}`, 'POST', '/api/assets', userB.headers, {
      dataUrl: toDataUrl(PNG_1, 'image/png'),
    });
    const up2A = await jsonReq(`http://127.0.0.1:${s.port}`, 'POST', '/api/assets', userA.headers, {
      dataUrl: toDataUrl(PNG_2, 'image/png'),
    });
    const key2 = (up2A.json.asset as { filename: string }).filename;

    const artA = await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'POST',
      `/api/boards/${boardAId}/artboards`,
      userA.headers,
      {
        title: 'Screen 1',
        html: `<img src="/oc-assets/${key1}" /><img src="/oc-assets/${key2}" />`,
      },
    );
    const artAId = (artA.json.artboard as { id: string }).id;

    const artB = await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'POST',
      `/api/boards/${boardBId}/artboards`,
      userB.headers,
      {
        title: 'Screen B',
        html: `<img src="/oc-assets/${key1}" />`,
      },
    );
    expect(artB.status).toBe(201);

    const refRes = await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'POST',
      `/api/boards/${boardAId}/references`,
      userA.headers,
      {
        filename: 'ref.png',
        dataUrl: toDataUrl(PNG_3, 'image/png'),
      },
    );
    const refId = (refRes.json.reference as { id: string }).id;
    const refKey = (refRes.json.reference as { assetKey: string }).assetKey;

    const fontRes = await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'POST',
      `/api/boards/${boardAId}/fonts`,
      userA.headers,
      {
        filename: 'brand.woff2',
        family: 'Brand',
        dataUrl: toDataUrl(WOFF2_1, 'font/woff2'),
      },
    );
    const fontId = (fontRes.json.font as { id: string }).id;
    const fontKey = (fontRes.json.font as { assetKey: string }).assetKey;

    const meBefore = await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'GET',
      '/api/auth/me',
      userA.headers,
    );
    const bytesBefore = (meBefore.json.usage as { assetBytes: number }).assetBytes;
    expect(bytesBefore).toBe(
      PNG_1.byteLength + PNG_2.byteLength + PNG_3.byteLength + WOFF2_1.byteLength,
    );

    // 1. Delete reference -> immediate refund + S3 DELETE
    await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'DELETE',
      `/api/references/${refId}`,
      userA.headers,
    );
    expect(deleteCalls).toContain(refKey);
    expect(r2Objects.has(refKey)).toBe(false);

    // 2. Delete font -> immediate refund + S3 DELETE
    await jsonReq(`http://127.0.0.1:${s.port}`, 'DELETE', `/api/fonts/${fontId}`, userA.headers);
    expect(deleteCalls).toContain(fontKey);
    expect(r2Objects.has(fontKey)).toBe(false);

    // 3. Delete artboard -> key2 deleted from S3, key1 refunded in A but kept in S3 for B
    await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'DELETE',
      `/api/artboards/${artAId}`,
      userA.headers,
    );
    expect(deleteCalls).toContain(key2);
    expect(r2Objects.has(key2)).toBe(false);
    expect(deleteCalls).not.toContain(key1);
    expect(r2Objects.has(key1)).toBe(true);

    const meAfter = await jsonReq(
      `http://127.0.0.1:${s.port}`,
      'GET',
      '/api/auth/me',
      userA.headers,
    );
    expect((meAfter.json.usage as { assetBytes: number }).assetBytes).toBe(0);

    // 4. Delete boardB -> key1 now globally unreferenced -> S3 DELETE
    await jsonReq(`http://127.0.0.1:${s.port}`, 'DELETE', `/api/boards/${boardBId}`, userB.headers);
    expect(deleteCalls).toContain(key1);
    expect(r2Objects.has(key1)).toBe(false);
  });
});
