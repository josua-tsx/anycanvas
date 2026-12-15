import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { WsServerMessage } from '../../src/shared/types.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';

async function httpJson(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: Record<string, unknown>;
}> {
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
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          if (text) {
            try {
              json = JSON.parse(text) as Record<string, unknown>;
            } catch {
              json = {};
            }
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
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

describe('cloud shares, stakeholder commenting & MCP attribution (AC-2, AC-3)', () => {
  let tempDir: string;
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-cloud-shares-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('enforces local 404, owner/guest/cross-tenant ACLs, payload redaction, read-only session check, stakeholder commenting, WS delivery, and MCP attribution', async () => {
    // 1. Local mode returns 404 on share routes
    const localServer = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(localServer);
    const localBoard = await localServer.store.createBoard({ name: 'Local' });
    const localShareRes = await new Promise<{ status: number }>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port: localServer.port,
          path: `/api/boards/${localBoard.id}/share`,
          method: 'GET',
          headers: { Host: `127.0.0.1:${localServer.port}` },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(localShareRes.status).toBe(404);
    await localServer.close();
    handles.pop();

    // 2. Cloud mode
    const s = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_SHARE_COMMENT_RATE_PER_IP_PER_MIN: '4',
        OPEN_CANVAS_SHARE_MAX_OPEN_COMMENTS_PER_BOARD: '2',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(s);

    const owner = createCloudTestSession(s.authStore, {
      providerUserId: 'gh-owner',
      email: 'owner@example.com',
      name: 'Owner Name',
    });
    const other = createCloudTestSession(s.authStore, {
      providerUserId: 'gh-other',
      email: 'other@example.com',
      name: 'Other User',
    });

    const board = await s.store.createBoard({
      name: 'Public Showcase',
      workspaceId: owner.workspace.id,
      designMd: 'SECRET DESIGN SYSTEM PROMPT',
    });
    const artboard = await s.store.createArtboard({
      boardId: board.id,
      title: 'Landing',
      html: '<div>Hello</div>',
    });
    await s.store.createBoardNote({
      boardId: board.id,
      title: 'Private Note',
      body: 'Do not leak this',
      x: 0,
      y: 0,
    });
    await s.store.createBoardBrief({
      boardId: board.id,
      intent: 'polish',
      prompt: 'Private brief',
    });

    // Other board for cross-board artboardId rejection
    const otherBoard = await s.store.createBoard({
      name: 'Other',
      workspaceId: other.workspace.id,
    });
    const otherArtboard = await s.store.createArtboard({
      boardId: otherBoard.id,
      title: 'Other Screen',
      html: '<div>Other</div>',
    });

    // Guest cannot manage shares
    const guestRes = await httpJson(s.port, 'POST', '/api/auth/guest', { Origin: ORIGIN });
    expect(guestRes.status).toBe(201);
    const guestSession = s.authStore.createGuestWorkspace();
    const guestBoard = await s.store.createBoard({
      name: 'Guest Board',
      workspaceId: guestSession.workspace.id,
    });
    const guestShareAttempt = await httpJson(
      s.port,
      'PUT',
      `/api/boards/${guestBoard.id}/share`,
      { Cookie: `oc_session=${guestSession.sessionToken}`, Origin: ORIGIN },
      { enabled: true },
    );
    expect(guestShareAttempt.status).toBe(403);

    // Cross-tenant owner gets 404
    const crossTenant = await httpJson(s.port, 'GET', `/api/boards/${board.id}/share`, {
      Cookie: other.cookieHeader,
      Origin: ORIGIN,
    });
    expect(crossTenant.status).toBe(404);

    // Owner enables share with allowComments = false
    const putShare = await httpJson(
      s.port,
      'PUT',
      `/api/boards/${board.id}/share`,
      { Cookie: owner.cookieHeader, Origin: ORIGIN },
      { enabled: true, defaultMode: 'prototype', allowComments: false },
    );
    expect(putShare.status).toBe(200);
    const token1 = (putShare.json.share as { token: string }).token;

    // Public GET omits private fields & viewerName is null for anonymous and guest callers
    const anonGet = await httpJson(s.port, 'GET', `/api/shares/${token1}`, {});
    expect(anonGet.status).toBe(200);
    expect(anonGet.json.viewerName).toBeNull();
    const serialized = JSON.stringify(anonGet.json);
    expect(serialized).not.toContain('SECRET DESIGN SYSTEM PROMPT');
    expect(serialized).not.toContain('Private Note');
    expect(serialized).not.toContain('Private brief');
    expect(serialized).not.toContain('owner@example.com');

    const guestGet = await httpJson(s.port, 'GET', `/api/shares/${token1}`, {
      Cookie: `oc_session=${guestSession.sessionToken}`,
    });
    expect(guestGet.json.viewerName).toBeNull();

    const personalGet = await httpJson(s.port, 'GET', `/api/shares/${token1}`, {
      Cookie: other.cookieHeader,
    });
    expect(personalGet.json.viewerName).toBe('Other User');

    // Disabled commenting returns 403
    const disabledComment = await httpJson(
      s.port,
      'POST',
      `/api/shares/${token1}/comments`,
      { Origin: ORIGIN },
      {
        artboardId: artboard.id,
        authorName: 'Sarah',
        selector: 'div',
        elementSnippet: 'Hello',
        xPct: 10,
        yPct: 10,
        body: 'Blocked',
      },
    );
    expect(disabledComment.status).toBe(403);

    // Enable commenting
    await httpJson(
      s.port,
      'PUT',
      `/api/boards/${board.id}/share`,
      { Cookie: owner.cookieHeader, Origin: ORIGIN },
      { allowComments: true },
    );

    // Connect owner WS to verify live comment:changed delivery
    const wsMessages: WsServerMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?boardId=${board.id}`, {
      headers: { Host: HOST, Origin: ORIGIN, Cookie: owner.cookieHeader },
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.on('message', (data) => {
      wsMessages.push(JSON.parse(String(data)) as WsServerMessage);
    });

    // Missing Origin -> 403
    const badOrigin = await httpJson(
      s.port,
      'POST',
      `/api/shares/${token1}/comments`,
      {},
      {
        artboardId: artboard.id,
        authorName: 'Sarah',
        selector: 'div',
        elementSnippet: 'Hello',
        xPct: 10,
        yPct: 10,
        body: 'No origin',
      },
    );
    expect(badOrigin.status).toBe(403);

    // Cross-board artboardId -> 404
    const wrongBoard = await httpJson(
      s.port,
      'POST',
      `/api/shares/${token1}/comments`,
      { Origin: ORIGIN },
      {
        artboardId: otherArtboard.id,
        authorName: 'Sarah',
        selector: 'div',
        elementSnippet: 'Other',
        xPct: 10,
        yPct: 10,
        body: 'Wrong board',
      },
    );
    expect(wrongBoard.status).toBe(404);

    // Valid stakeholder comment #1 -> 201 + WS event
    const ok1 = await httpJson(
      s.port,
      'POST',
      `/api/shares/${token1}/comments`,
      { Origin: ORIGIN },
      {
        artboardId: artboard.id,
        authorName: 'Sarah',
        selector: 'div',
        elementSnippet: 'Hello',
        xPct: 15,
        yPct: 25,
        body: 'Increase heading contrast',
      },
    );
    expect(ok1.status).toBe(201);
    expect((ok1.json.comment as { authorName: string; authorType: string }).authorName).toBe(
      'Sarah',
    );
    expect((ok1.json.comment as { authorType: string }).authorType).toBe('stakeholder');

    await new Promise((r) => setTimeout(r, 80));
    expect(
      wsMessages.some((m) => m.type === 'store:event' && m.event.type === 'comment:changed'),
    ).toBe(true);
    ws.close();

    // Valid stakeholder comment #2 -> 201
    const ok2 = await httpJson(
      s.port,
      'POST',
      `/api/shares/${token1}/comments`,
      { Origin: ORIGIN },
      {
        artboardId: artboard.id,
        authorName: 'Alex',
        selector: 'div',
        elementSnippet: 'Hello',
        xPct: 30,
        yPct: 40,
        body: 'Second note',
      },
    );
    expect(ok2.status).toBe(201);

    // 3rd comment hits maxOpenCommentsPerBoard (2) -> 403 QUOTA_EXCEEDED
    const capHit = await httpJson(
      s.port,
      'POST',
      `/api/shares/${token1}/comments`,
      { Origin: ORIGIN },
      {
        artboardId: artboard.id,
        authorName: 'Alex',
        selector: 'div',
        elementSnippet: 'Hello',
        xPct: 30,
        yPct: 40,
        body: 'Third note',
      },
    );
    expect(capHit.status).toBe(403);
    expect(capHit.json.code).toBe('QUOTA_EXCEEDED');

    // 5th request hits per-IP rate limit (4/min) -> 429
    const rlHit = await httpJson(
      s.port,
      'POST',
      `/api/shares/${token1}/comments`,
      { Origin: ORIGIN },
      {
        artboardId: artboard.id,
        authorName: 'Alex',
        selector: 'div',
        elementSnippet: 'Hello',
        xPct: 30,
        yPct: 40,
        body: 'Fourth note',
      },
    );
    expect(rlHit.status).toBe(429);
    expect(Number(rlHit.headers['retry-after'])).toBeGreaterThan(0);

    // Owner comment route pins the signed-in author and ignores a spoofed body.
    const ownerComment = await httpJson(
      s.port,
      'POST',
      `/api/artboards/${artboard.id}/comments`,
      { Cookie: owner.cookieHeader, Origin: ORIGIN },
      {
        selector: 'div',
        elementSnippet: 'Hello',
        xPct: 5,
        yPct: 5,
        body: 'Owner note',
        authorType: 'stakeholder',
        authorName: 'Spoofed',
      },
    );
    expect(ownerComment.status).toBe(201);
    expect((ownerComment.json.comment as { authorType: string }).authorType).toBe('owner');
    expect((ownerComment.json.comment as { authorName: string | null }).authorName).toBe(
      'Owner Name',
    );

    // MCP get_board_feedback surfaces stakeholder attribution
    const patRes = await httpJson(
      s.port,
      'POST',
      '/api/auth/tokens',
      { Cookie: owner.cookieHeader, Origin: ORIGIN },
      { label: 'MCP' },
    );
    const pat = patRes.json.token as string;
    const mcpRes = await httpJson(
      s.port,
      'POST',
      '/mcp',
      {
        Origin: ORIGIN,
        Authorization: `Bearer ${pat}`,
        Accept: 'application/json, text/event-stream',
      },
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'board_feedback', arguments: { action: 'get', boardId: board.id } },
      },
    );
    const mcpText =
      (mcpRes.json.result as { content?: Array<{ text?: string }> } | undefined)?.content?.[0]
        ?.text ?? '';
    expect(mcpText).toContain('"authorName":"Sarah"');
    expect(mcpText).toContain('"authorType":"stakeholder"');

    // Rotate invalidates token1 immediately
    const rot = await httpJson(s.port, 'POST', `/api/boards/${board.id}/share/rotate`, {
      Cookie: owner.cookieHeader,
      Origin: ORIGIN,
    });
    expect(rot.status).toBe(200);
    const token2 = (rot.json.share as { token: string }).token;
    expect(token2).not.toBe(token1);
    expect((await httpJson(s.port, 'GET', `/api/shares/${token1}`, {})).status).toBe(404);
    expect((await httpJson(s.port, 'GET', `/api/shares/${token2}`, {})).status).toBe(200);

    // Delete disables share
    const del = await httpJson(s.port, 'DELETE', `/api/boards/${board.id}/share`, {
      Cookie: owner.cookieHeader,
      Origin: ORIGIN,
    });
    expect(del.status).toBe(200);
    expect((await httpJson(s.port, 'GET', `/api/shares/${token2}`, {})).status).toBe(404);
  });
});
