import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type {
  Artboard,
  Board,
  BoardFlowStart,
  StoreWsMessage,
  WsServerMessage,
} from '../../src/shared/types.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';

function connectWs(
  port: number,
  boardId: string,
): Promise<{ ws: WebSocket; messages: WsServerMessage[] }> {
  const url = `ws://127.0.0.1:${port}/ws?boardId=${encodeURIComponent(boardId)}`;
  const messages: WsServerMessage[] = [];
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: { Origin: `http://127.0.0.1:${port}` },
    });
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as WsServerMessage);
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitForEvent(
  messages: WsServerMessage[],
  type: string,
  timeoutMs = 1500,
): Promise<StoreWsMessage> {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const found = messages.find(
      (m): m is StoreWsMessage => m.type === 'store:event' && m.event.type === type,
    );
    if (found) return found;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(
    `Timed out waiting for WS event "${type}" (got: ${messages.map((m) => (m.type === 'store:event' ? m.event.type : m.type)).join(', ')})`,
  );
}

async function cloudReq(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          Host: HOST,
          Origin: ORIGIN,
          ...headers,
          ...(payload !== undefined
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(payload)),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          if (text.startsWith('{') || text.startsWith('[')) {
            json = JSON.parse(text) as Record<string, unknown>;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe('Flow Starts REST API, WS sync, RBAC, and workspace tenancy (AC-7)', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = '';
    }
  });

  it('supports GET/POST/PATCH/DELETE flow-starts with post-commit WS events and legacy board sync', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-flow-starts-rest-'));
    const server = await startCanvasServer({ port: 0, dbPath: join(tempDir, 'canvas.db') });
    handles.push(server);

    const { board } = (await (
      await fetch(`${server.url}/api/boards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ name: 'Flow Starts Board' }),
      })
    ).json()) as { board: Board };

    const { artboard: a1 } = (await (
      await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Onboarding', html: '<div>Step 1</div>' }),
      })
    ).json()) as { artboard: Artboard };

    const { artboard: a2 } = (await (
      await fetch(`${server.url}/api/boards/${board.id}/artboards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ title: 'Checkout', html: '<div>Cart</div>' }),
      })
    ).json()) as { artboard: Artboard };

    const { ws, messages } = await connectWs(server.port, board.id);
    try {
      // Initial list is empty
      const listEmpty = await fetch(`${server.url}/api/boards/${board.id}/flow-starts`);
      expect(listEmpty.status).toBe(200);
      expect(((await listEmpty.json()) as { flowStarts: BoardFlowStart[] }).flowStarts).toEqual([]);

      // Create first flow start
      const createRes = await fetch(`${server.url}/api/boards/${board.id}/flow-starts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ artboardId: a1.id, name: 'Signup Journey' }),
      });
      expect(createRes.status).toBe(201);
      const { flowStart: fs1 } = (await createRes.json()) as { flowStart: BoardFlowStart };
      expect(fs1.name).toBe('Signup Journey');
      expect(fs1.artboardId).toBe(a1.id);
      expect(fs1.pageId).toBe(a1.pageId);

      const createdEv = await waitForEvent(messages, 'flow-start:changed');
      expect(createdEv.event.entityId).toBe(fs1.id);

      // Create second flow start
      const createRes2 = await fetch(`${server.url}/api/boards/${board.id}/flow-starts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ artboardId: a2.id, name: 'Purchase Flow' }),
      });
      expect(createRes2.status).toBe(201);
      const { flowStart: fs2 } = (await createRes2.json()) as { flowStart: BoardFlowStart };

      // Rename + reorder fs2 to position 0
      const patchRes = await fetch(`${server.url}/api/flow-starts/${fs2.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ name: 'Express Checkout', position: 0 }),
      });
      expect(patchRes.status).toBe(200);
      const { flowStart: patched } = (await patchRes.json()) as { flowStart: BoardFlowStart };
      expect(patched.name).toBe('Express Checkout');
      expect(patched.position).toBe(0);

      // Board legacy prototypeStartArtboardId updated to a2
      const boardRes = await fetch(`${server.url}/api/boards/${board.id}`);
      const { board: syncedBoard } = (await boardRes.json()) as { board: Board };
      expect(syncedBoard.prototypeStartArtboardId).toBe(a2.id);

      // Delete fs2 -> 204 + WS flow-start:deleted
      messages.length = 0;
      const delRes = await fetch(`${server.url}/api/flow-starts/${fs2.id}`, {
        method: 'DELETE',
        headers: { Origin: server.url },
      });
      expect(delRes.status).toBe(204);
      const delEv = await waitForEvent(messages, 'flow-start:deleted');
      expect(delEv.event.entityId).toBe(fs2.id);

      // List shows only fs1
      const listFinal = await fetch(`${server.url}/api/boards/${board.id}/flow-starts`);
      const { flowStarts } = (await listFinal.json()) as { flowStarts: BoardFlowStart[] };
      expect(flowStarts.map((s) => s.id)).toEqual([fs1.id]);
    } finally {
      ws.close();
    }
  });

  it('enforces viewer FORBIDDEN RBAC and cross-workspace NOT_FOUND isolation in cloud mode', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-flow-starts-rbac-'));
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        ...CLOUD_TEST_OAUTH_ENV,
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'owner@example.com',
        OPEN_CANVAS_ASSET_STORE: 'local',
        OPEN_CANVAS_ASSETS_DIR: join(tempDir, 'assets'),
      },
    });
    handles.push(server);

    const owner = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-owner',
      email: 'owner@example.com',
      name: 'Owner',
    });
    server.authStore.reconcileOwnerWorkspacePlans(
      owner.user.id,
      server.runtimeConfig.plans.proEmails,
    );
    const viewer = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-viewer',
      email: 'viewer@example.com',
      name: 'Viewer',
    });
    const outsider = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-outsider',
      email: 'outsider@example.com',
      name: 'Outsider',
    });

    const teamRes = await cloudReq(server.port, 'POST', '/api/workspaces', owner.headers, {
      name: 'Shared Team',
    });
    expect(teamRes.status).toBe(201);
    const teamId = String((teamRes.json.workspace as { id: string }).id);
    server.authStore.addWorkspaceMember({
      workspaceId: teamId,
      userId: viewer.user.id,
      role: 'viewer',
    });
    await cloudReq(server.port, 'POST', `/api/workspaces/${teamId}/switch`, viewer.headers, {});

    const createBoardRes = await cloudReq(server.port, 'POST', '/api/boards', owner.headers, {
      name: 'Team Flow Board',
    });
    expect(createBoardRes.status).toBe(201);
    const board = createBoardRes.json.board as Board;

    const createArtRes = await cloudReq(
      server.port,
      'POST',
      `/api/boards/${board.id}/artboards`,
      owner.headers,
      { title: 'Home', html: '<div>Home</div>' },
    );
    const artboard = createArtRes.json.artboard as Artboard;

    const createFsRes = await cloudReq(
      server.port,
      'POST',
      `/api/boards/${board.id}/flow-starts`,
      owner.headers,
      { artboardId: artboard.id, name: 'Main Flow' },
    );
    expect(createFsRes.status).toBe(201);
    const fs = createFsRes.json.flowStart as BoardFlowStart;

    // Viewer can read (200)
    const viewerGet = await cloudReq(
      server.port,
      'GET',
      `/api/boards/${board.id}/flow-starts`,
      viewer.headers,
    );
    expect(viewerGet.status).toBe(200);

    // Viewer cannot create, rename, or delete (403 FORBIDDEN)
    const viewerPost = await cloudReq(
      server.port,
      'POST',
      `/api/boards/${board.id}/flow-starts`,
      viewer.headers,
      { artboardId: artboard.id, name: 'Blocked' },
    );
    expect(viewerPost.status).toBe(403);
    expect(viewerPost.json.code).toBe('FORBIDDEN');

    const viewerPatch = await cloudReq(
      server.port,
      'PATCH',
      `/api/flow-starts/${fs.id}`,
      viewer.headers,
      { name: 'Blocked Rename' },
    );
    expect(viewerPatch.status).toBe(403);
    expect(viewerPatch.json.code).toBe('FORBIDDEN');

    const viewerDelete = await cloudReq(
      server.port,
      'DELETE',
      `/api/flow-starts/${fs.id}`,
      viewer.headers,
    );
    expect(viewerDelete.status).toBe(403);
    expect(viewerDelete.json.code).toBe('FORBIDDEN');

    // Outsider gets 404 NOT_FOUND on all endpoints
    const outsiderGet = await cloudReq(
      server.port,
      'GET',
      `/api/boards/${board.id}/flow-starts`,
      outsider.headers,
    );
    expect(outsiderGet.status).toBe(404);

    const outsiderPatch = await cloudReq(
      server.port,
      'PATCH',
      `/api/flow-starts/${fs.id}`,
      outsider.headers,
      { name: 'Hijack' },
    );
    expect(outsiderPatch.status).toBe(404);

    const outsiderDelete = await cloudReq(
      server.port,
      'DELETE',
      `/api/flow-starts/${fs.id}`,
      outsider.headers,
    );
    expect(outsiderDelete.status).toBe(404);
  });
});
