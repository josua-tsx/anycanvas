import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { AuthMeResponse, Board } from '../../src/shared/types.js';
import { CLOUD_TEST_OAUTH_ENV } from '../helpers/cloud-auth.js';

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function rawRequest(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<RawResponse> {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: options.path,
        method: options.method,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolvePromise({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

function extractCookieValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | null {
  const raw = headers['set-cookie'];
  if (!raw) return null;
  const arr = Array.isArray(raw) ? raw : [raw];
  for (const cookie of arr) {
    const first = cookie.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq > 0 && first.slice(0, eq).trim() === name) {
      return first.slice(eq + 1).trim();
    }
  }
  return null;
}

async function callMcpTool(
  port: number,
  pat: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: unknown;
}> {
  const res = await rawRequest(port, {
    method: 'POST',
    path: '/mcp',
    headers: {
      Host: 'app.example.com',
      Authorization: `Bearer ${pat}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  let json: unknown = null;
  try {
    json = JSON.parse(res.body);
  } catch {
    json = res.body;
  }
  return { status: res.status, headers: res.headers, json };
}

// 1x1 valid PNG
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

// Minimal valid WOFF2 header (magic 'wOF2')
const TINY_WOFF2_DATA_URL = `data:font/woff2;base64,${Buffer.from('wOF2\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00').toString('base64')}`;

let tempDir = '';
let handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-guest-mcp-'));
  handles = [];
});

afterEach(async () => {
  await Promise.all(handles.map((h) => h.close()));
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Guest MCP & Quotas (AC-2, AC-3, AC-5)', () => {
  it('enforces guest board/artboard quotas, 5-path 0B binary upload block, clean handoff/doc-ref/static_fallback, and 1-lifetime PAT (AC-2, AC-3, AC-5)', async () => {
    let nowMs = Date.parse('2026-12-11T00:00:00.000Z');
    const dbPath = join(tempDir, 'guest-mcp.db');
    const authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      authStore,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    // 1. Create guest session
    const guestRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    expect(guestRes.status).toBe(201);
    const guestCookie = extractCookieValue(guestRes.headers, 'oc_session')!;
    const guestMe = JSON.parse(guestRes.body) as AuthMeResponse;

    const restHeaders = {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: `oc_session=${guestCookie}`,
      'Content-Type': 'application/json',
    };

    const boardsRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: restHeaders,
    });
    const { boards } = JSON.parse(boardsRes.body) as { boards: Board[] };
    expect(boards).toHaveLength(1);
    const starterBoard = boards[0]!;

    // 2. Mint 1st lifetime Guest PAT -> 201 with matching expiresAt
    const pat1Res = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: restHeaders,
      body: JSON.stringify({ label: 'Guest Agent' }),
    });
    expect(pat1Res.status).toBe(201);
    const pat1 = JSON.parse(pat1Res.body) as {
      token: string;
      summary: { id: string; expiresAt: string | null };
    };
    expect(pat1.summary.expiresAt).toBe(guestMe.workspace.expiresAt);

    // 2nd PAT mint while active -> 403 QUOTA_EXCEEDED
    const pat2Res = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: restHeaders,
      body: JSON.stringify({ label: 'Second Agent' }),
    });
    expect(pat2Res.status).toBe(403);
    expect(JSON.parse(pat2Res.body).code).toBe('QUOTA_EXCEEDED');

    // 3. MCP list_boards scoped to guest workspace
    const listBoardsMcp = await callMcpTool(handle.port, pat1.token, 'boards', { action: 'list' });
    expect(listBoardsMcp.status).toBe(200);
    const listText = (listBoardsMcp.json as { result: { content: Array<{ text: string }> } }).result
      .content[0]!.text;
    expect(listText).toContain(starterBoard.id);

    // 4. Board quota (maxBoards=1): REST & MCP reject 2nd board
    const secondBoardRest = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: restHeaders,
      body: JSON.stringify({ name: 'Second Board' }),
    });
    expect(secondBoardRest.status).toBe(403);
    expect(JSON.parse(secondBoardRest.body).code).toBe('QUOTA_EXCEEDED');

    const secondBoardMcp = await callMcpTool(handle.port, pat1.token, 'boards', {
      action: 'create',
      name: 'Second Board MCP',
    });
    expect(
      (secondBoardMcp.json as { result: { isError?: boolean; content: Array<{ text: string }> } })
        .result.isError,
    ).toBe(true);
    expect(
      (secondBoardMcp.json as { result: { content: Array<{ text: string }> } }).result.content[0]!
        .text,
    ).toContain('QUOTA_EXCEEDED');

    // 5. Artboard quota (maxArtboards=8; 0 seeded + 8 created = 8, 9th fails)
    for (let i = 1; i <= 8; i++) {
      const abRes = await rawRequest(handle.port, {
        method: 'POST',
        path: `/api/boards/${starterBoard.id}/artboards`,
        headers: restHeaders,
        body: JSON.stringify({ title: `Screen ${i}`, html: `<div>Screen ${i}</div>` }),
      });
      expect(abRes.status).toBe(201);
    }

    const ninthRest = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/artboards`,
      headers: restHeaders,
      body: JSON.stringify({ title: 'Screen 9', html: '<div>Screen 9</div>' }),
    });
    expect(ninthRest.status).toBe(403);
    expect(JSON.parse(ninthRest.body).code).toBe('QUOTA_EXCEEDED');

    const ninthMcp = await callMcpTool(handle.port, pat1.token, 'create_artboards', {
      boardId: starterBoard.id,
      screens: [{ title: 'Screen 9 MCP', html: '<div>Screen 9 MCP</div>' }],
    });
    expect((ninthMcp.json as { result: { isError?: boolean } }).result.isError).toBe(true);

    // 6. 5-path 0B binary upload block
    // Path 1: POST /api/assets
    const assetUpload = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers: restHeaders,
      body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
    });
    expect(assetUpload.status).toBe(403);
    expect(JSON.parse(assetUpload.body).code).toBe('QUOTA_EXCEEDED');

    // Path 2: POST /api/boards/:boardId/references (binary PNG)
    const refBinaryUpload = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/references`,
      headers: restHeaders,
      body: JSON.stringify({
        filename: 'ref.png',
        dataUrl: TINY_PNG_DATA_URL,
        role: 'inspiration',
      }),
    });
    expect(refBinaryUpload.status).toBe(403);
    expect(JSON.parse(refBinaryUpload.body).code).toBe('QUOTA_EXCEEDED');

    // Path 3: POST /api/boards/:boardId/fonts
    const fontUpload = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/fonts`,
      headers: restHeaders,
      body: JSON.stringify({
        filename: 'custom.woff2',
        family: 'CustomSans',
        dataUrl: TINY_WOFF2_DATA_URL,
      }),
    });
    expect(fontUpload.status).toBe(403);
    expect(JSON.parse(fontUpload.body).code).toBe('QUOTA_EXCEEDED');

    // Path 4: MCP board_references upload_asset
    const mcpUploadAsset = await callMcpTool(handle.port, pat1.token, 'board_references', {
      action: 'upload_asset',
      dataUrl: TINY_PNG_DATA_URL,
    });
    expect((mcpUploadAsset.json as { result: { isError?: boolean } }).result.isError).toBe(true);
    expect(
      (mcpUploadAsset.json as { result: { content: Array<{ text: string }> } }).result.content[0]!
        .text,
    ).toContain('QUOTA_EXCEEDED');

    // Positive controls: text-only doc ref (.md), clean handoff.zip, clean export_handoff, static_fallback
    const docRefRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${starterBoard.id}/references`,
      headers: restHeaders,
      body: JSON.stringify({
        filename: 'notes.md',
        text: '# Brand Notes\nClean minimal layout.',
        role: 'spec',
      }),
    });
    expect(docRefRes.status).toBe(201);

    const cleanZip = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${starterBoard.id}/handoff.zip`,
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(cleanZip.status).toBe(200);

    const cleanExportMcp = await callMcpTool(handle.port, pat1.token, 'export_handoff', {
      boardId: starterBoard.id,
      status: 'all',
    });
    expect((cleanExportMcp.json as { result: { isError?: boolean } }).result.isError).toBeFalsy();

    // inspect_artboard -> static_fallback
    const artboardsRes = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${starterBoard.id}/artboards`,
      headers: restHeaders,
    });
    const { artboards } = JSON.parse(artboardsRes.body) as { artboards: Array<{ id: string }> };
    const inspectMcp = await callMcpTool(handle.port, pat1.token, 'inspect_artboard', {
      artboardId: artboards[0]!.id,
    });
    const inspectPayload = JSON.parse(
      (inspectMcp.json as { result: { content: Array<{ text: string }> } }).result.content[0]!.text,
    ) as { audit: { mode: string } };
    expect(inspectPayload.audit.mode).toBe('static_fallback');

    // Path 5: embedded data:image/* URI in artboard blocks handoff.zip and export_handoff
    await handle.store.updateArtboard(artboards[0]!.id, {
      html: `<div><img src="${TINY_PNG_DATA_URL}" alt="x" /></div>`,
    });
    const dirtyZip = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${starterBoard.id}/handoff.zip`,
      headers: { Host: 'app.example.com', Cookie: `oc_session=${guestCookie}` },
    });
    expect(dirtyZip.status).toBe(403);
    expect(JSON.parse(dirtyZip.body).code).toBe('QUOTA_EXCEEDED');

    const dirtyExportMcp = await callMcpTool(handle.port, pat1.token, 'export_handoff', {
      boardId: starterBoard.id,
      status: 'all',
    });
    expect((dirtyExportMcp.json as { result: { isError?: boolean } }).result.isError).toBe(true);

    // Zero asset bytes written
    expect(authStore.getWorkspaceAssetBytes(guestMe.workspace.id)).toBe(0);

    // 7. Revoking 1st PAT still blocks 2nd mint
    const revokeRes = await rawRequest(handle.port, {
      method: 'DELETE',
      path: `/api/auth/tokens/${pat1.summary.id}`,
      headers: restHeaders,
    });
    expect(revokeRes.status).toBe(200);

    const patAfterRevoke = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: restHeaders,
      body: JSON.stringify({ label: 'After Revoke' }),
    });
    expect(patAfterRevoke.status).toBe(403);
    expect(JSON.parse(patAfterRevoke.body).code).toBe('QUOTA_EXCEEDED');

    // 8. Separate guest: expired PAT rejected with 401 on /mcp
    const guest2Res = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    const guest2Cookie = extractCookieValue(guest2Res.headers, 'oc_session')!;
    const guest2PatRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: `oc_session=${guest2Cookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ label: 'Expiring PAT' }),
    });
    const guest2Pat = (JSON.parse(guest2PatRes.body) as { token: string }).token;

    nowMs += 25 * 60 * 60 * 1000;
    const expiredMcp = await callMcpTool(handle.port, guest2Pat, 'boards', { action: 'list' });
    expect(expiredMcp.status).toBe(401);
  });

  it('enforces guest 60/min (configured override) write rate limit across REST writes and /mcp (AC-2)', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'rate-limit.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GUEST_WRITES_PER_MIN: '2',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const guestRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/guest',
      headers: { Host: 'app.example.com', Origin: 'https://app.example.com' },
    });
    const guestCookie = extractCookieValue(guestRes.headers, 'oc_session')!;
    const restHeaders = {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: `oc_session=${guestCookie}`,
      'Content-Type': 'application/json',
    };

    const patRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: restHeaders,
      body: JSON.stringify({ label: 'RL Agent' }),
    });
    expect(patRes.status).toBe(201);
    const { token: pat } = JSON.parse(patRes.body) as { token: string };

    // POST /api/auth/tokens consumed 1 REST write; 2nd REST write succeeds, 3rd -> 429
    const boardsRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: restHeaders,
    });
    const { boards } = JSON.parse(boardsRes.body) as { boards: Board[] };
    const boardId = boards[0]!.id;

    const w2 = await rawRequest(handle.port, {
      method: 'PATCH',
      path: `/api/boards/${boardId}`,
      headers: restHeaders,
      body: JSON.stringify({ name: 'Renamed 1' }),
    });
    expect(w2.status).toBe(200);

    const w3 = await rawRequest(handle.port, {
      method: 'PATCH',
      path: `/api/boards/${boardId}`,
      headers: restHeaders,
      body: JSON.stringify({ name: 'Renamed 2' }),
    });
    expect(w3.status).toBe(429);
    expect(Number(w3.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // /mcp bucket (2/min): 1st & 2nd succeed, 3rd -> 429
    expect((await callMcpTool(handle.port, pat, 'boards', { action: 'list' })).status).toBe(200);
    expect((await callMcpTool(handle.port, pat, 'boards', { action: 'list' })).status).toBe(200);
    const m3 = await callMcpTool(handle.port, pat, 'boards', { action: 'list' });
    expect(m3.status).toBe(429);
    expect(Number(m3.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});
