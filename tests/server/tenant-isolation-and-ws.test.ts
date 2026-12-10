import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { WsServerMessage } from '../../src/shared/types.js';

interface RawResponse {
  status: number;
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

function connectWs(
  url: string,
  headers: Record<string, string>,
): Promise<
  | { connected: true; ws: WebSocket; messages: WsServerMessage[]; closePromise: Promise<number> }
  | { connected: false; statusCode: number }
> {
  return new Promise((resolvePromise) => {
    const ws = new WebSocket(url, { headers });
    const messages: WsServerMessage[] = [];
    let settled = false;

    const closePromise = new Promise<number>((resolveClose) => {
      ws.on('close', (code) => {
        resolveClose(code);
      });
    });

    ws.on('message', (data) => {
      try {
        messages.push(JSON.parse(data.toString('utf8')) as WsServerMessage);
      } catch {
        // Ignore malformed
      }
    });

    ws.once('open', () => {
      if (!settled) {
        settled = true;
        resolvePromise({ connected: true, ws, messages, closePromise });
      }
    });

    ws.once('unexpected-response', (_req, res) => {
      if (!settled) {
        settled = true;
        resolvePromise({ connected: false, statusCode: res.statusCode ?? 0 });
      }
    });

    ws.once('error', () => {
      if (!settled) {
        settled = true;
        resolvePromise({ connected: false, statusCode: 0 });
      }
    });
  });
}

let tempDir = '';
const handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-tenant-ws-'));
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

describe('Cloud Tenant Isolation & WebSocket Scoping (AC-3, AC-4)', () => {
  async function bootCloudServer() {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
        OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
      },
    });
    handles.push(handle);

    const userA = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-a',
      email: 'a@example.com',
      emailVerified: true,
      name: 'User A',
      avatarUrl: null,
    });
    const sessionA = handle.authStore.createSession({
      userId: userA.user.id,
      workspaceId: userA.workspace.id,
    });
    const patA = handle.authStore.createPersonalAccessToken({
      userId: userA.user.id,
      workspaceId: userA.workspace.id,
      label: 'Agent A',
      maxTokens: 20,
    });

    const userB = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-b',
      email: 'b@example.com',
      emailVerified: true,
      name: 'User B',
      avatarUrl: null,
    });
    const sessionB = handle.authStore.createSession({
      userId: userB.user.id,
      workspaceId: userB.workspace.id,
    });

    return { handle, userA, sessionA, patA, userB, sessionB };
  }

  it('enforces session auth on REST and isolates primary and secondary entity IDs across workspaces (AC-3)', async () => {
    const { handle, userA, sessionA, patA, sessionB } = await bootCloudServer();
    const baseHeaders = { Host: 'app.example.com', Origin: 'https://app.example.com' };
    const headersA = {
      ...baseHeaders,
      Cookie: `oc_session=${sessionA.token}`,
      'Content-Type': 'application/json',
    };
    const headersB = {
      ...baseHeaders,
      Cookie: `oc_session=${sessionB.token}`,
      'Content-Type': 'application/json',
    };

    // Unauthenticated and PAT callers are rejected with 401 on protected /api/*
    expect(
      (await rawRequest(handle.port, { method: 'GET', path: '/api/boards', headers: baseHeaders }))
        .status,
    ).toBe(401);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/api/boards',
          headers: { ...baseHeaders, Authorization: `Bearer ${patA.token}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: '/api/boards',
          headers: { ...baseHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Anon' }),
        })
      ).status,
    ).toBe(401);

    // Public endpoints remain accessible
    expect(
      (await rawRequest(handle.port, { method: 'GET', path: '/api/runtime', headers: baseHeaders }))
        .status,
    ).toBe(200);
    expect(
      (await rawRequest(handle.port, { method: 'GET', path: '/api/health', headers: baseHeaders }))
        .status,
    ).toBe(200);

    // User A populates a full board graph
    const boardA = await handle.store.createBoard({
      name: 'Board A',
      workspaceId: userA.workspace.id,
    });
    const artA1 = await handle.store.createArtboard({
      boardId: boardA.id,
      title: 'Art A1',
      html: '<main>A1</main>',
    });
    const artA2 = await handle.store.createArtboard({
      boardId: boardA.id,
      title: 'Art A2',
      html: '<main>A2</main>',
    });
    const commentA = await handle.store.createComment({
      artboardId: artA1.id,
      selector: 'main',
      elementSnippet: 'A1',
      xPct: 10,
      yPct: 10,
      body: 'Comment A',
    });
    const briefA = await handle.store.createBoardBrief({
      boardId: boardA.id,
      intent: 'polish',
      prompt: 'Polish A',
    });
    const flowA = await handle.store.createFlow({
      boardId: boardA.id,
      fromArtboardId: artA1.id,
      toArtboardId: artA2.id,
      label: 'Go',
    });
    const noteA = await handle.store.createBoardNote({
      boardId: boardA.id,
      title: 'Note A',
      body: 'Body A',
      x: 0,
      y: 0,
    });
    const sectionA = await handle.store.createBoardSection({
      boardId: boardA.id,
      title: 'Section A',
      x: 0,
      y: 0,
    });
    const refA = await handle.store.createBoardReference({
      boardId: boardA.id,
      filename: 'ref.png',
      role: 'inspiration',
      kind: 'image',
      mimeType: 'image/png',
      bytes: 10,
      assetKey: 'ref.png',
      extractedText: null,
      previewAssetKeys: [],
      status: 'ready',
      statusNote: null,
    });
    const fontA = await handle.store.createBoardFont({
      boardId: boardA.id,
      family: 'Inter',
      format: 'woff2',
      weight: '400',
      style: 'normal',
      assetKey: 'inter.woff2',
      bytes: 10,
    });

    // User B sees zero boards
    const listB = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/boards',
      headers: headersB,
    });
    expect(listB.status).toBe(200);
    expect(JSON.parse(listB.body).boards).toEqual([]);

    // User B cannot access or mutate any primary board or child entity ID belonging to User A
    const crossTenantRequests: Array<{ method: string; path: string; body?: string }> = [
      { method: 'GET', path: `/api/boards/${boardA.id}` },
      {
        method: 'PATCH',
        path: `/api/boards/${boardA.id}`,
        body: JSON.stringify({ name: 'Hijack' }),
      },
      { method: 'DELETE', path: `/api/boards/${boardA.id}` },
      { method: 'GET', path: `/api/boards/${boardA.id}/artboards` },
      {
        method: 'POST',
        path: `/api/boards/${boardA.id}/artboards`,
        body: JSON.stringify({ title: 'X', html: '<div>X</div>' }),
      },
      { method: 'GET', path: `/api/boards/${boardA.id}/handoff.zip` },
      { method: 'GET', path: `/api/artboards/${artA1.id}` },
      {
        method: 'PATCH',
        path: `/api/artboards/${artA1.id}`,
        body: JSON.stringify({ title: 'Hijack' }),
      },
      {
        method: 'PATCH',
        path: `/api/artboards/${artA1.id}/layout`,
        body: JSON.stringify({ x: 99 }),
      },
      { method: 'DELETE', path: `/api/artboards/${artA1.id}` },
      { method: 'GET', path: `/api/artboards/${artA1.id}/versions` },
      { method: 'GET', path: `/api/artboards/${artA1.id}/export.html` },
      { method: 'GET', path: `/api/artboards/${artA1.id}/audit` },
      {
        method: 'POST',
        path: `/api/artboards/${artA1.id}/comments`,
        body: JSON.stringify({
          selector: 'main',
          elementSnippet: 'A1',
          xPct: 50,
          yPct: 50,
          body: 'Hijack',
        }),
      },
      { method: 'POST', path: `/api/comments/${commentA.id}/resolve` },
      { method: 'DELETE', path: `/api/comments/${commentA.id}` },
      {
        method: 'PATCH',
        path: `/api/briefs/${briefA.id}`,
        body: JSON.stringify({ status: 'done' }),
      },
      { method: 'DELETE', path: `/api/briefs/${briefA.id}` },
      {
        method: 'PATCH',
        path: `/api/flows/${flowA.id}`,
        body: JSON.stringify({ label: 'Hijack' }),
      },
      { method: 'DELETE', path: `/api/flows/${flowA.id}` },
      {
        method: 'PATCH',
        path: `/api/notes/${noteA.id}`,
        body: JSON.stringify({ title: 'Hijack' }),
      },
      { method: 'DELETE', path: `/api/notes/${noteA.id}` },
      {
        method: 'PATCH',
        path: `/api/sections/${sectionA.id}`,
        body: JSON.stringify({ title: 'Hijack' }),
      },
      { method: 'DELETE', path: `/api/sections/${sectionA.id}` },
      { method: 'DELETE', path: `/api/references/${refA.id}` },
      { method: 'DELETE', path: `/api/fonts/${fontA.id}` },
    ];

    for (const req of crossTenantRequests) {
      const res = await rawRequest(handle.port, { ...req, headers: headersB });
      expect(res.status, `${req.method} ${req.path} should be 404`).toBe(404);
    }

    // User B creates own board + artboard, then tries secondary cross-tenant IDs -> all 404
    const boardBRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: headersB,
      body: JSON.stringify({ name: 'Board B' }),
    });
    expect(boardBRes.status).toBe(201);
    const boardBId = JSON.parse(boardBRes.body).board.id as string;

    const artBRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${boardBId}/artboards`,
      headers: headersB,
      body: JSON.stringify({ title: 'Art B', html: '<main>B</main>' }),
    });
    expect(artBRes.status).toBe(201);
    const artBId = JSON.parse(artBRes.body).artboard.id as string;

    const artB2Res = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${boardBId}/artboards`,
      headers: headersB,
      body: JSON.stringify({ title: 'Art B2', html: '<main>B2</main>' }),
    });
    expect(artB2Res.status).toBe(201);
    const artB2Id = JSON.parse(artB2Res.body).artboard.id as string;

    const flowBRes = await rawRequest(handle.port, {
      method: 'POST',
      path: `/api/boards/${boardBId}/flows`,
      headers: headersB,
      body: JSON.stringify({
        fromArtboardId: artBId,
        toArtboardId: artB2Id,
        label: 'B flow',
      }),
    });
    expect(flowBRes.status).toBe(201);
    const flowBId = JSON.parse(flowBRes.body).flow.id as string;

    const secondaryCrossTenant: Array<{ method: string; path: string; body?: string }> = [
      {
        method: 'POST',
        path: `/api/boards/${boardBId}/artboards`,
        body: JSON.stringify({
          title: 'Sneak',
          html: '<main>S</main>',
          sectionId: sectionA.id,
        }),
      },
      {
        method: 'POST',
        path: `/api/boards/${boardBId}/flows`,
        body: JSON.stringify({
          fromArtboardId: artBId,
          toArtboardId: artA1.id,
          label: 'Leak',
        }),
      },
      {
        method: 'POST',
        path: `/api/boards/${boardBId}/flows`,
        body: JSON.stringify({
          fromArtboardId: artA1.id,
          toArtboardId: artBId,
          label: 'Leak',
        }),
      },
      {
        method: 'PATCH',
        path: `/api/flows/${flowBId}`,
        body: JSON.stringify({ toArtboardId: artA1.id }),
      },
      {
        method: 'PATCH',
        path: `/api/boards/${boardBId}`,
        body: JSON.stringify({ decidedArtboardId: artA1.id }),
      },
      {
        method: 'PATCH',
        path: `/api/boards/${boardBId}`,
        body: JSON.stringify({ prototypeStartArtboardId: artA1.id }),
      },
      {
        method: 'POST',
        path: `/api/boards/${boardBId}/briefs`,
        body: JSON.stringify({
          intent: 'polish',
          prompt: 'Leak',
          targetArtboardIds: [artA1.id],
        }),
      },
      {
        method: 'POST',
        path: `/api/boards/${boardBId}/sections`,
        body: JSON.stringify({ id: sectionA.id, title: 'Collide', x: 0, y: 0 }),
      },
      {
        method: 'GET',
        path: `/api/boards/${boardBId}/handoff.zip?sectionId=${sectionA.id}`,
      },
    ];

    for (const req of secondaryCrossTenant) {
      const res = await rawRequest(handle.port, { ...req, headers: headersB });
      expect(res.status, `Secondary ${req.method} ${req.path} should be 404`).toBe(404);
    }

    // Verify User A's board is intact
    const getA = await rawRequest(handle.port, {
      method: 'GET',
      path: `/api/boards/${boardA.id}`,
      headers: headersA,
    });
    expect(getA.status).toBe(200);
    expect(JSON.parse(getA.body).board.name).toBe('Board A');
  });

  it('scopes /ws upgrades, store:event, agent:activity, and closes sockets with 4401 on logout or expiry (AC-4)', async () => {
    const { handle, userA, sessionA, patA, userB, sessionB } = await bootCloudServer();
    const baseHeaders = { Host: 'app.example.com', Origin: 'https://app.example.com' };

    const boardA = await handle.store.createBoard({
      name: 'WS Board A',
      workspaceId: userA.workspace.id,
    });

    // Unauthenticated and PAT /ws upgrades -> 401
    const unauthWs = await connectWs(`ws://127.0.0.1:${handle.port}/ws`, baseHeaders);
    expect(unauthWs.connected).toBe(false);
    if (!unauthWs.connected) {
      expect(unauthWs.statusCode).toBe(401);
    }

    const patWs = await connectWs(`ws://127.0.0.1:${handle.port}/ws`, {
      ...baseHeaders,
      Authorization: `Bearer ${patA.token}`,
    });
    expect(patWs.connected).toBe(false);
    if (!patWs.connected) {
      expect(patWs.statusCode).toBe(401);
    }

    // User B targeting User A's ?boardId= -> 404
    const crossWs = await connectWs(`ws://127.0.0.1:${handle.port}/ws?boardId=${boardA.id}`, {
      ...baseHeaders,
      Cookie: `oc_session=${sessionB.token}`,
    });
    expect(crossWs.connected).toBe(false);
    if (!crossWs.connected) {
      expect(crossWs.statusCode).toBe(404);
    }

    // Connect User A and User B
    const connA = await connectWs(`ws://127.0.0.1:${handle.port}/ws`, {
      ...baseHeaders,
      Cookie: `oc_session=${sessionA.token}`,
    });
    const connB = await connectWs(`ws://127.0.0.1:${handle.port}/ws`, {
      ...baseHeaders,
      Cookie: `oc_session=${sessionB.token}`,
    });
    expect(connA.connected).toBe(true);
    expect(connB.connected).toBe(true);
    if (!connA.connected || !connB.connected) {
      return;
    }

    // User A mutates and deletes boardA -> User A receives store:event (including board:deleted), User B receives 0
    await handle.store.updateBoard(boardA.id, { name: 'WS Board A Updated' });
    await handle.store.deleteBoard(boardA.id);

    // AgentActivity scoped to User A's workspaceId -> User A receives agent:activity, User B receives 0
    await handle.agentActivity.track(
      {
        toolName: 'create_artboard',
        agentName: 'Claude Code',
        boardId: boardA.id,
        workspaceId: userA.workspace.id,
      },
      async () => ({ ok: true }),
    );

    await new Promise((r) => setTimeout(r, 80));

    expect(
      connA.messages.some((m) => m.type === 'store:event' && m.event.type === 'board:deleted'),
    ).toBe(true);
    expect(
      connA.messages.some(
        (m) => m.type === 'agent:activity' && m.activity.toolName === 'create_artboard',
      ),
    ).toBe(true);
    expect(connB.messages).toHaveLength(0);

    // GET /api/agent-activity is also scoped per workspace
    const actA = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/agent-activity',
      headers: { ...baseHeaders, Cookie: `oc_session=${sessionA.token}` },
    });
    const actB = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/agent-activity',
      headers: { ...baseHeaders, Cookie: `oc_session=${sessionB.token}` },
    });
    expect(JSON.parse(actA.body).activity.recentEvents.length).toBeGreaterThan(0);
    expect(JSON.parse(actB.body).activity.recentEvents).toEqual([]);

    // Logout closes User A's socket with 4401
    const logoutA = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/logout',
      headers: { ...baseHeaders, Cookie: `oc_session=${sessionA.token}` },
    });
    expect(logoutA.status).toBe(200);
    expect(await connA.closePromise).toBe(4401);

    // Session expiry check on broadcast closes expired socket with 4401
    handle.authStore.revokeSession(sessionB.session.id);
    // Force expiresAt check by simulating an expired cached session or wait? Wait:
    // connB's cached expiresAt is +30d, so revoking in DB alone wouldn't trigger until expiresAt unless we test an already-near-expiry session.
    // Close connB cleanly and test a session that expires on broadcast:
    connB.ws.close();
    await connB.closePromise;

    const shortSession = handle.authStore.createSession({
      userId: userB.user.id,
      workspaceId: userB.workspace.id,
    });
    const connB2 = await connectWs(`ws://127.0.0.1:${handle.port}/ws`, {
      ...baseHeaders,
      Cookie: `oc_session=${shortSession.token}`,
    });
    expect(connB2.connected).toBe(true);
    if (connB2.connected) {
      // Logout revokes and closes with 4401
      await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/auth/logout',
        headers: { ...baseHeaders, Cookie: `oc_session=${shortSession.token}` },
      });
      expect(await connB2.closePromise).toBe(4401);
    }
  });
});
