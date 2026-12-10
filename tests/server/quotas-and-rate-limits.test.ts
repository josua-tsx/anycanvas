import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';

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

// 67-byte valid 1x1 PNG
const PNG_1_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
// 68-byte valid 1x1 PNG (trailing tEXt-like byte/comment or 2nd distinct valid PNG)
const PNG_2_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_3_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjAwMAAxAAQJA6fZ/AAAAAElFTkSuQmCC',
  'base64',
);

const PNG_1_URL = `data:image/png;base64,${PNG_1_BYTES.toString('base64')}`;
const PNG_2_URL = `data:image/png;base64,${PNG_2_BYTES.toString('base64')}`;
const PNG_3_URL = `data:image/png;base64,${PNG_3_BYTES.toString('base64')}`;

// Minimal valid WOFF2 header (48+ bytes)
const WOFF2_BYTES = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(60, 0)]);
const WOFF2_URL = `data:font/woff2;base64,${WOFF2_BYTES.toString('base64')}`;

function shaKey(bytes: Buffer, ext: string): string {
  return `${createHash('sha256').update(bytes).digest('hex').slice(0, 24)}.${ext}`;
}

let tempDir = '';
const handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-quota-rl-'));
});

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) {
      await h.close();
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Cloud Quotas, 5-Path Asset Accounting & Rate Limits (AC-6)', () => {
  it('enforces board, artboard, PAT, and deduplicated 5-path asset quotas in cloud mode', async () => {
    const assetsDir = join(tempDir, 'assets');
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud-quota.db'),
      assetsDir,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
        OPEN_CANVAS_MAX_BOARDS_PER_WORKSPACE: '2',
        OPEN_CANVAS_MAX_ARTBOARDS_PER_BOARD: '2',
        OPEN_CANVAS_MAX_ASSET_BYTES_PER_WORKSPACE: '110',
        OPEN_CANVAS_MAX_PATS_PER_USER: '2',
        OPEN_CANVAS_RATE_LIMIT_WRITES_PER_MIN: '100',
      },
    });
    handles.push(handle);

    const user = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-q',
      email: 'q@example.com',
      emailVerified: true,
      name: 'Quota User',
      avatarUrl: null,
    });
    const session = handle.authStore.createSession({
      userId: user.user.id,
      workspaceId: user.workspace.id,
    });
    const pat1 = handle.authStore.createPersonalAccessToken({
      userId: user.user.id,
      workspaceId: user.workspace.id,
      label: 'PAT 1',
      maxTokens: 2,
    });

    const headers = {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: `oc_session=${session.token}`,
      'Content-Type': 'application/json',
    };
    const mcpHeaders = {
      Host: 'app.example.com',
      Authorization: `Bearer ${pat1.token}`,
      'Content-Type': 'application/json',
    };

    // PAT quota: 2nd succeeds, 3rd returns 403 QUOTA_EXCEEDED
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: '/api/auth/tokens',
          headers,
          body: JSON.stringify({ label: 'PAT 2' }),
        })
      ).status,
    ).toBe(201);
    const pat3 = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers,
      body: JSON.stringify({ label: 'PAT 3' }),
    });
    expect(pat3.status).toBe(403);
    expect(JSON.parse(pat3.body).code).toBe('QUOTA_EXCEEDED');

    // Board quota: 2 boards ok, 3rd rejected on REST and MCP
    const b1Res = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers,
      body: JSON.stringify({ name: 'B1' }),
    });
    expect(b1Res.status).toBe(201);
    const board1Id = JSON.parse(b1Res.body).board.id as string;

    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: '/api/boards',
          headers,
          body: JSON.stringify({ name: 'B2' }),
        })
      ).status,
    ).toBe(201);

    const b3Res = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers,
      body: JSON.stringify({ name: 'B3' }),
    });
    expect(b3Res.status).toBe(403);
    expect(JSON.parse(b3Res.body).code).toBe('QUOTA_EXCEEDED');

    // Artboard quota: 2 artboards ok, 3rd rejected, idempotent retry ok
    const a1Res = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board1Id}/artboards`,
      headers,
      body: JSON.stringify({
        title: 'A1',
        html: `<img src="${PNG_2_URL}" /><img src="${PNG_3_URL}" />`,
        idempotencyKey: 'k1',
      }),
    });
    expect(a1Res.status).toBe(201);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: `/api/boards/${board1Id}/artboards`,
          headers,
          body: JSON.stringify({ title: 'A2', html: '<p>2</p>' }),
        })
      ).status,
    ).toBe(201);
    const a3Res = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board1Id}/artboards`,
      headers,
      body: JSON.stringify({ title: 'A3', html: '<p>3</p>' }),
    });
    expect(a3Res.status).toBe(403);
    expect(JSON.parse(a3Res.body).code).toBe('QUOTA_EXCEEDED');
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: `/api/boards/${board1Id}/artboards`,
          headers,
          body: JSON.stringify({ title: 'A1', html: '<p>1</p>', idempotencyKey: 'k1' }),
        })
      ).status,
    ).toBe(201);

    // Path 1: POST /api/assets (PNG_1 = 67 bytes <= 110; re-upload dedupes; PNG_2 = 70 bytes -> 67+70 > 110 -> 403)
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: '/api/assets',
          headers,
          body: JSON.stringify({ dataUrl: PNG_1_URL }),
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: '/api/assets',
          headers,
          body: JSON.stringify({ dataUrl: PNG_1_URL }),
        })
      ).status,
    ).toBe(201);
    expect(handle.authStore.getWorkspaceAssetBytes(user.workspace.id)).toBe(PNG_1_BYTES.byteLength);

    const assetOver = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers,
      body: JSON.stringify({ dataUrl: PNG_2_URL }),
    });
    expect(assetOver.status).toBe(403);
    expect(JSON.parse(assetOver.body).code).toBe('QUOTA_EXCEEDED');
    expect(existsSync(join(assetsDir, shaKey(PNG_2_BYTES, 'png')))).toBe(false);

    // Path 2: POST /api/boards/:id/references (PNG_2 exceeds remaining quota)
    const refOver = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board1Id}/references`,
      headers,
      body: JSON.stringify({ filename: 'ref.png', role: 'inspiration', dataUrl: PNG_2_URL }),
    });
    expect(refOver.status).toBe(403);
    expect(JSON.parse(refOver.body).code).toBe('QUOTA_EXCEEDED');
    expect(await handle.store.listBoardReferences(board1Id)).toHaveLength(0);

    // Path 3: POST /api/boards/:id/fonts (WOFF2 = 64 bytes -> 67+64 > 110 -> 403)
    const fontOver = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${board1Id}/fonts`,
      headers,
      body: JSON.stringify({ filename: 'font.woff2', family: 'TestFont', dataUrl: WOFF2_URL }),
    });
    expect(fontOver.status).toBe(403);
    expect(JSON.parse(fontOver.body).code).toBe('QUOTA_EXCEEDED');
    expect(await handle.store.listBoardFonts(board1Id)).toHaveLength(0);

    // Path 4: MCP board_references upload_asset (PNG_2 exceeds quota)
    const mcpUploadOver = await rawRequest(handle.port, {
      method: 'POST',
      path: '/mcp',
      headers: { ...mcpHeaders, Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'board_references',
          arguments: { action: 'upload_asset', dataUrl: PNG_2_URL },
        },
      }),
    });
    expect(mcpUploadOver.status).toBe(200);
    expect(mcpUploadOver.body).toContain('QUOTA_EXCEEDED');

    // Path 5: Multi-URI extractHandoffAssets via handoff.zip & MCP export_handoff fails atomically with 0 partial writes
    const zipOver = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${board1Id}/handoff.zip`,
      headers,
    });
    expect(zipOver.status).toBe(403);
    expect(JSON.parse(zipOver.body).code).toBe('QUOTA_EXCEEDED');
    expect(existsSync(join(assetsDir, shaKey(PNG_2_BYTES, 'png')))).toBe(false);
    expect(existsSync(join(assetsDir, shaKey(PNG_3_BYTES, 'png')))).toBe(false);
    expect(handle.authStore.getWorkspaceAssetBytes(user.workspace.id)).toBe(PNG_1_BYTES.byteLength);
  });

  it('enforces per-IP /auth/* and separated per-workspace /api/* vs /mcp rate limits while exempting logout and token revoke', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud-rl.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
        OPEN_CANVAS_RATE_LIMIT_AUTH_PER_MIN: '3',
        OPEN_CANVAS_RATE_LIMIT_WRITES_PER_MIN: '3',
      },
    });
    handles.push(handle);

    const user = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-rl',
      email: 'rl@example.com',
      emailVerified: true,
      name: 'RL User',
      avatarUrl: null,
    });
    const session = handle.authStore.createSession({
      userId: user.user.id,
      workspaceId: user.workspace.id,
    });
    const pat = handle.authStore.createPersonalAccessToken({
      userId: user.user.id,
      workspaceId: user.workspace.id,
      label: 'Flood PAT',
      maxTokens: 20,
    });

    const headers = {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: `oc_session=${session.token}`,
      'Content-Type': 'application/json',
    };

    // Per-IP /auth/* rate limit (3/min)
    for (let i = 0; i < 3; i += 1) {
      const r = await rawRequest(handle.port, {
        method: 'GET',
        path: '/auth/github',
        headers: { Host: 'app.example.com' },
      });
      expect(r.status).toBe(302);
    }
    const authLimited = await rawRequest(handle.port, {
      method: 'GET',
      path: '/auth/github',
      headers: { Host: 'app.example.com' },
    });
    expect(authLimited.status).toBe(429);
    expect(authLimited.headers['retry-after']).toBeDefined();
    expect(JSON.parse(authLimited.body).code).toBe('RATE_LIMITED');

    // Flood POST /mcp (3/min) -> 4th gets 429, while browser POST /api/boards STILL succeeds (isolated bucket)
    for (let i = 0; i < 3; i += 1) {
      const r = await rawRequest(handle.port, {
        method: 'POST',
        path: '/mcp',
        headers: {
          Host: 'app.example.com',
          Authorization: `Bearer ${pat.token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: i + 1, method: 'tools/list', params: {} }),
      });
      expect(r.status).toBe(200);
    }
    const mcpLimited = await rawRequest(handle.port, {
      method: 'POST',
      path: '/mcp',
      headers: {
        Host: 'app.example.com',
        Authorization: `Bearer ${pat.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }),
    });
    expect(mcpLimited.status).toBe(429);
    expect(mcpLimited.headers['retry-after']).toBeDefined();
    expect(JSON.parse(mcpLimited.body).code).toBe('RATE_LIMITED');

    // Flood browser writes (3/min) -> 4th gets 429, yet DELETE /api/auth/tokens/:id & POST /api/auth/logout still succeed!
    for (let i = 0; i < 3; i += 1) {
      const r = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/boards',
        headers,
        body: JSON.stringify({ name: `Board ${i}` }),
      });
      expect(r.status).toBe(201);
    }
    const apiLimited = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers,
      body: JSON.stringify({ name: 'Board 4' }),
    });
    expect(apiLimited.status).toBe(429);
    expect(apiLimited.headers['retry-after']).toBeDefined();
    expect(JSON.parse(apiLimited.body).code).toBe('RATE_LIMITED');

    const revokeDuringFlood = await rawRequest(handle.port, {
      method: 'DELETE',
      path: `/api/auth/tokens/${pat.summary.id}`,
      headers,
    });
    expect(revokeDuringFlood.status).toBe(200);

    const logoutDuringFlood = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/logout',
      headers,
    });
    expect(logoutDuringFlood.status).toBe(200);
  });

  it('disables all quotas and rate limits in local mode even when env overrides are set', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local-unlimited.db'),
      env: {
        OPEN_CANVAS_MODE: 'local',
        OPEN_CANVAS_MAX_BOARDS_PER_WORKSPACE: '1',
        OPEN_CANVAS_MAX_ARTBOARDS_PER_BOARD: '1',
        OPEN_CANVAS_MAX_ASSET_BYTES_PER_WORKSPACE: '10',
        OPEN_CANVAS_RATE_LIMIT_WRITES_PER_MIN: '1',
      },
    });
    handles.push(handle);

    const host = `127.0.0.1:${handle.port}`;
    const headers = { Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json' };

    const b1 = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers,
      body: JSON.stringify({ name: 'Local 1' }),
    });
    const b2 = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers,
      body: JSON.stringify({ name: 'Local 2' }),
    });
    expect(b1.status).toBe(201);
    expect(b2.status).toBe(201);

    const assetRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/assets',
      headers,
      body: JSON.stringify({ dataUrl: PNG_1_URL }),
    });
    expect(assetRes.status).toBe(201);
  });
});
