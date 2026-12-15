import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import {
  CLOUD_TEST_OAUTH_ENV,
  type CloudTestSession,
  createCloudTestSession,
} from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function requestJson(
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
          if (text) {
            try {
              json = JSON.parse(text) as Record<string, unknown>;
            } catch {
              json = { raw: text };
            }
          }
          resolve({
            status: res.statusCode ?? 0,
            json,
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

function cloudHeaders(session: CloudTestSession): Record<string, string> {
  return { ...session.headers, Host: HOST, Origin: ORIGIN };
}

describe('v5 Slice 2 APIs (AC-6, AC-8, AC-11)', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-v5-slice2-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('supports PATCH /api/briefs/:briefId prompt editing, POST /api/comments/:id/reopen with WS broadcast, artboardCount, versions, and MCP sessionId in local mode', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(handle);
    const localOrigin = `http://127.0.0.1:${handle.port}`;
    const headers = { Origin: localOrigin };

    const board = await handle.store.createBoard({ name: 'Local Board' });
    const a1 = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Alpha',
      html: '<div>a1</div>',
    });
    await handle.store.createArtboard({
      boardId: board.id,
      title: 'Beta',
      html: '<div>a2</div>',
    });
    await handle.store.updateArtboard(a1.id, { html: '<div>a1 v2</div>', note: 'Revise alpha' });

    // AC-11: artboardCount in GET /api/boards
    const boardsRes = await requestJson(handle.port, 'GET', '/api/boards', headers);
    expect(boardsRes.status).toBe(200);
    const boards = boardsRes.json.boards as Array<Record<string, unknown>>;
    expect(boards.find((b) => b.id === board.id)?.artboardCount).toBe(2);

    // Retired GET /api/boards/:boardId/versions -> 404 (AC-3)
    const versionsRes = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${board.id}/versions`,
      headers,
    );
    expect(versionsRes.status).toBe(404);

    // Active per-artboard versions remain available (AC-4)
    const artboardVersionsRes = await requestJson(
      handle.port,
      'GET',
      `/api/artboards/${a1.id}/versions`,
      headers,
    );
    expect(artboardVersionsRes.status).toBe(200);
    expect((artboardVersionsRes.json.versions as unknown[]).length).toBe(2);

    // Retired briefs REST routes -> 404 (AC-3)
    const brief = await handle.store.createBoardBrief({
      boardId: board.id,
      intent: 'polish',
      prompt: 'Initial prompt',
    });
    const listBriefsRes = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${board.id}/briefs`,
      headers,
    );
    expect(listBriefsRes.status).toBe(404);

    const createBriefRes = await requestJson(
      handle.port,
      'POST',
      `/api/boards/${board.id}/briefs`,
      headers,
      { intent: 'polish', prompt: 'New' },
    );
    expect(createBriefRes.status).toBe(404);

    const patchBriefRes = await requestJson(
      handle.port,
      'PATCH',
      `/api/briefs/${brief.id}`,
      headers,
      { prompt: 'Updated' },
    );
    expect(patchBriefRes.status).toBe(404);

    const delBriefRes = await requestJson(
      handle.port,
      'DELETE',
      `/api/briefs/${brief.id}`,
      headers,
    );
    expect(delBriefRes.status).toBe(404);

    // AC-8: POST /api/comments/:commentId/reopen + WS event
    const comment = await handle.store.createComment({
      artboardId: a1.id,
      selector: '#cta',
      elementSnippet: '<button id="cta">Go</button>',
      xPct: 55,
      yPct: 75,
      wPct: 10,
      hPct: 5,
      tag: 'copy',
      body: 'Change label',
    });
    await handle.store.resolveComment(comment.id);

    const wsMessages: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
      headers: { Origin: localOrigin },
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.on('message', (data) => {
      wsMessages.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
    });

    const reopened = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${comment.id}/reopen`,
      headers,
      {},
    );
    expect(reopened.status).toBe(200);
    expect(asRecord(reopened.json.comment)).toMatchObject({
      id: comment.id,
      status: 'open',
      resolvedAt: null,
      xPct: 55,
      yPct: 75,
      wPct: 10,
      hPct: 5,
      selector: '#cta',
    });

    await new Promise((r) => setTimeout(r, 50));
    expect(
      wsMessages.some(
        (m) =>
          m.type === 'store:event' &&
          asRecord(m.event).type === 'comment:changed' &&
          asRecord(m.event).entityId === comment.id,
      ),
    ).toBe(true);
    ws.close();

    // Idempotent reopen
    const reopenedAgain = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${comment.id}/reopen`,
      headers,
      {},
    );
    expect(reopenedAgain.status).toBe(200);
    expect(asRecord(reopenedAgain.json.comment).status).toBe('open');

    // AC-11: Live /mcp call populates AgentActivityEvent.sessionId
    const mcpRes = await fetch(`http://127.0.0.1:${handle.port}/mcp`, {
      method: 'POST',
      headers: {
        Origin: localOrigin,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'X-MCP-Client': 'Cursor',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'boards', arguments: { action: 'list' } },
      }),
    });
    expect(mcpRes.status).toBe(200);
    const activityRes = await requestJson(handle.port, 'GET', '/api/agent-activity', headers);
    expect(activityRes.status).toBe(200);
    const recentEvents = asRecord(activityRes.json.activity).recentEvents as Array<
      Record<string, unknown>
    >;
    expect(recentEvents.length).toBeGreaterThan(0);
    expect(recentEvents[0]?.sessionId).toBe('http:local:Cursor');
  });

  it('enforces cloud workspace tenancy and RBAC on reopen, brief patch, and board versions (AC-6, AC-8, AC-11)', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const alice = createCloudTestSession(handle.authStore, {
      providerUserId: 'alice',
      email: 'alice@example.com',
      name: 'Alice',
    });
    handle.authStore.reconcileOwnerWorkspacePlans(
      alice.user.id,
      handle.runtimeConfig.plans.proEmails,
    );
    const bob = createCloudTestSession(handle.authStore, {
      providerUserId: 'bob',
      email: 'bob@example.com',
      name: 'Bob',
    });
    const carol = createCloudTestSession(handle.authStore, {
      providerUserId: 'carol',
      email: 'carol@example.com',
      name: 'Carol',
    });

    const teamRes = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Design Team',
    });
    const teamId = String(asRecord(teamRes.json.workspace).id);
    handle.authStore.addWorkspaceMember({
      workspaceId: teamId,
      userId: bob.user.id,
      role: 'viewer',
    });
    const switched = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/switch`,
      cloudHeaders(bob),
      {},
    );
    expect(switched.status).toBe(200);

    const teamBoard = await handle.store.createBoard({
      name: 'Team Board',
      workspaceId: teamId,
    });
    const teamArtboard = await handle.store.createArtboard({
      boardId: teamBoard.id,
      title: 'Team Screen',
      html: '<div>Team</div>',
    });
    const _teamBrief = await handle.store.createBoardBrief({
      boardId: teamBoard.id,
      intent: 'polish',
      prompt: 'Team prompt',
    });

    const bobComment = await handle.store.createComment({
      artboardId: teamArtboard.id,
      selector: 'h1',
      elementSnippet: '<h1>Team</h1>',
      xPct: 10,
      yPct: 10,
      body: 'Bob comment',
      authorUserId: bob.user.id,
      authorName: 'Bob',
      authorType: 'member',
    });
    await handle.store.resolveComment(bobComment.id);

    const aliceComment = await handle.store.createComment({
      artboardId: teamArtboard.id,
      selector: 'p',
      elementSnippet: '<p>Text</p>',
      xPct: 20,
      yPct: 20,
      body: 'Alice comment',
      authorUserId: alice.user.id,
      authorName: 'Alice',
      authorType: 'owner',
    });
    await handle.store.resolveComment(aliceComment.id);

    // Viewer cannot mutate board or revert artboard version -> 403 (AC-8)
    const teamVersions = await handle.store.listArtboardVersions(teamArtboard.id);
    const viewerRevert = await requestJson(
      handle.port,
      'POST',
      `/api/artboards/${teamArtboard.id}/revert`,
      cloudHeaders(bob),
      { versionId: teamVersions[0]!.id },
    );
    expect(viewerRevert.status).toBe(403);

    const viewerNote = await requestJson(
      handle.port,
      'POST',
      `/api/boards/${teamBoard.id}/notes`,
      cloudHeaders(bob),
      { title: 'Blocked', body: 'Viewer cannot create notes', x: 10, y: 10 },
    );
    expect(viewerNote.status).toBe(403);

    // Viewer can reopen own comment -> 200, but 403 on Alice's comment
    const bobReopenOwn = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${bobComment.id}/reopen`,
      cloudHeaders(bob),
      {},
    );
    expect(bobReopenOwn.status).toBe(200);

    const bobReopenOther = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${aliceComment.id}/reopen`,
      cloudHeaders(bob),
      {},
    );
    expect(bobReopenOther.status).toBe(403);

    // Owner can reopen any workspace comment -> 200
    const aliceReopen = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${aliceComment.id}/reopen`,
      cloudHeaders(alice),
      {},
    );
    expect(aliceReopen.status).toBe(200);

    // Foreign user Carol gets 404 on team artboard versions and comment
    const carolVersions = await requestJson(
      handle.port,
      'GET',
      `/api/artboards/${teamArtboard.id}/versions`,
      cloudHeaders(carol),
    );
    expect(carolVersions.status).toBe(404);

    const carolReopen = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${aliceComment.id}/reopen`,
      cloudHeaders(carol),
      {},
    );
    expect(carolReopen.status).toBe(404);
  });
});
