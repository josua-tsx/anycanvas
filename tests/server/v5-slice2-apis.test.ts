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

    // AC-11: GET /api/boards/:boardId/versions
    const versionsRes = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${board.id}/versions`,
      headers,
    );
    expect(versionsRes.status).toBe(200);
    const versions = versionsRes.json.versions as Array<Record<string, unknown>>;
    expect(versions).toHaveLength(3);
    expect(versions.map((v) => `${v.artboardTitle}:v${v.versionNumber}`)).toEqual([
      'Alpha:v2',
      'Beta:v1',
      'Alpha:v1',
    ]);
    for (const v of versions) {
      expect('html' in v).toBe(false);
    }

    const limitedRes = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${board.id}/versions?limit=2`,
      headers,
    );
    expect(limitedRes.status).toBe(200);
    expect(limitedRes.json.versions).toHaveLength(2);

    for (const badLimit of ['0', '-1', '251', 'abc', '1.5', '']) {
      const badRes = await requestJson(
        handle.port,
        'GET',
        `/api/boards/${board.id}/versions?limit=${badLimit}`,
        headers,
      );
      expect(badRes.status).toBe(400);
    }

    // AC-6: PATCH /api/briefs/:briefId prompt editing
    const brief = await handle.store.createBoardBrief({
      boardId: board.id,
      intent: 'polish',
      prompt: 'Initial prompt',
    });
    const emptyPatch = await requestJson(
      handle.port,
      'PATCH',
      `/api/briefs/${brief.id}`,
      headers,
      {},
    );
    expect(emptyPatch.status).toBe(400);

    const blankPrompt = await requestJson(
      handle.port,
      'PATCH',
      `/api/briefs/${brief.id}`,
      headers,
      {
        prompt: '   ',
      },
    );
    expect(blankPrompt.status).toBe(400);

    const hugePrompt = await requestJson(handle.port, 'PATCH', `/api/briefs/${brief.id}`, headers, {
      prompt: 'x'.repeat(16 * 1024 + 1),
    });
    expect(hugePrompt.status).toBe(413);

    const edited = await requestJson(handle.port, 'PATCH', `/api/briefs/${brief.id}`, headers, {
      prompt: '  Updated initial prompt  ',
    });
    expect(edited.status).toBe(200);
    expect(asRecord(edited.json.brief).prompt).toBe('Updated initial prompt');
    expect(asRecord(edited.json.brief).status).toBe('pending');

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
        params: { name: 'list_boards', arguments: {} },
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
    const teamBrief = await handle.store.createBoardBrief({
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

    // Viewer cannot edit brief -> 403
    const viewerBrief = await requestJson(
      handle.port,
      'PATCH',
      `/api/briefs/${teamBrief.id}`,
      cloudHeaders(bob),
      { prompt: 'Hijack' },
    );
    expect(viewerBrief.status).toBe(403);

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

    // Foreign user Carol gets 404 on team board versions, brief, and comment
    const carolVersions = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${teamBoard.id}/versions`,
      cloudHeaders(carol),
    );
    expect(carolVersions.status).toBe(404);

    const carolBrief = await requestJson(
      handle.port,
      'PATCH',
      `/api/briefs/${teamBrief.id}`,
      cloudHeaders(carol),
      { prompt: 'Foreign' },
    );
    expect(carolBrief.status).toBe(404);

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
