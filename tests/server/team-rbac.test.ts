import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import {
  CLOUD_TEST_OAUTH_ENV,
  type CloudTestSession,
  createCloudTestSession,
} from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);

function requestJson(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown>; body: Buffer }> {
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
            ? { 'Content-Length': String(Buffer.byteLength(payload)) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString('utf8');
          let json: Record<string, unknown> = {};
          if (text.startsWith('{') || text.startsWith('[')) {
            json = JSON.parse(text) as Record<string, unknown>;
          }
          resolve({ status: res.statusCode ?? 0, json, body: raw });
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

function headers(session: CloudTestSession): Record<string, string> {
  return { ...session.headers, Host: HOST, Origin: ORIGIN };
}

function signIn(
  handle: CanvasServerHandle,
  id: string,
  email: string,
  name = id,
): CloudTestSession {
  const session = createCloudTestSession(handle.authStore, {
    providerUserId: id,
    email,
    name,
  });
  handle.authStore.reconcileOwnerWorkspacePlans(
    session.user.id,
    handle.runtimeConfig.plans.proEmails,
  );
  return session;
}

describe('team REST role matrix', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-rbac-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('lets viewers read, comment, and download handoff, and blocks every other mutation', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'rbac.db'),
      assetsDir: join(tempDir, 'assets'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const alice = signIn(handle, 'alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'bob', 'bob@example.com', 'Bob');
    const carol = signIn(handle, 'carol', 'carol@example.com', 'C'.repeat(80));
    const dave = signIn(handle, 'dave', 'dave@example.com', 'Dave');
    const team = await requestJson(handle.port, 'POST', '/api/workspaces', headers(alice), {
      name: 'Studio',
    });
    expect(team.status).toBe(201);
    const teamId = String((team.json.workspace as { id: string }).id);
    handle.authStore.addWorkspaceMember({
      workspaceId: teamId,
      userId: bob.user.id,
      role: 'editor',
    });
    handle.authStore.addWorkspaceMember({
      workspaceId: teamId,
      userId: carol.user.id,
      role: 'viewer',
    });
    expect(
      (await requestJson(handle.port, 'POST', `/api/workspaces/${teamId}/switch`, headers(bob), {}))
        .status,
    ).toBe(200);
    expect(
      (
        await requestJson(
          handle.port,
          'POST',
          `/api/workspaces/${teamId}/switch`,
          headers(carol),
          {},
        )
      ).status,
    ).toBe(200);

    const boardRes = await requestJson(handle.port, 'POST', '/api/boards', headers(alice), {
      name: 'Home',
    });
    expect(boardRes.status).toBe(201);
    const boardId = String((boardRes.json.board as { id: string }).id);
    const artRes = await requestJson(
      handle.port,
      'POST',
      `/api/boards/${boardId}/artboards`,
      headers(alice),
      {
        title: 'Hero',
        html: `<img src="data:image/png;base64,${PNG.toString('base64')}">`,
        x: 0,
        y: 0,
        width: 400,
        height: 300,
      },
    );
    expect(artRes.status).toBe(201);
    const artboardId = String((artRes.json.artboard as { id: string }).id);

    const viewerRead = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${boardId}`,
      headers(carol),
    );
    expect(viewerRead.status).toBe(200);
    const viewerApplySkill = await requestJson(
      handle.port,
      'POST',
      `/api/boards/${boardId}/design-skills/apple-hig/apply`,
      headers(carol),
      { mode: 'replace' },
    );
    expect(viewerApplySkill.status).toBe(403);
    const stranger = await requestJson(handle.port, 'GET', `/api/boards/${boardId}`, headers(dave));
    expect(stranger.status).toBe(404);

    const viewerCreate = await requestJson(handle.port, 'POST', '/api/boards', headers(carol), {
      name: 'Nope',
    });
    expect(viewerCreate.status).toBe(403);
    expect(viewerCreate.json.code).toBe('FORBIDDEN');
    const viewerArt = await requestJson(
      handle.port,
      'PATCH',
      `/api/artboards/${artboardId}`,
      headers(carol),
      { title: 'Changed' },
    );
    expect(viewerArt.status).toBe(403);
    const editorNote = await requestJson(
      handle.port,
      'POST',
      `/api/boards/${boardId}/notes`,
      headers(bob),
      { title: 'Note', body: 'Keep the hero', x: 10, y: 10 },
    );
    expect(editorNote.status).toBe(201);
    const viewerNote = await requestJson(
      handle.port,
      'POST',
      `/api/boards/${boardId}/notes`,
      headers(carol),
      { title: 'Note', body: 'No', x: 20, y: 20 },
    );
    expect(viewerNote.status).toBe(403);

    const assetKeysBefore = handle.authStore.listWorkspaceAssetKeys(teamId);
    const zip = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${boardId}/handoff.zip?status=all`,
      headers(carol),
    );
    expect(zip.status).toBe(200);
    expect(zip.body.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(handle.authStore.listWorkspaceAssetKeys(teamId)).toEqual(assetKeysBefore);

    const viewerComment = await requestJson(
      handle.port,
      'POST',
      `/api/artboards/${artboardId}/comments`,
      headers(carol),
      { body: 'Too tight', xPct: 10, yPct: 20 },
    );
    expect(viewerComment.status).toBe(201);
    const viewerCommentBody = viewerComment.json.comment as {
      id: string;
      authorUserId: string;
      authorName: string;
      authorType: string;
    };
    expect(viewerCommentBody.authorType).toBe('member');
    expect(viewerCommentBody.authorUserId).toBe(carol.user.id);
    expect(viewerCommentBody.authorName).toBe('C'.repeat(60));

    const editorComment = await requestJson(
      handle.port,
      'POST',
      `/api/artboards/${artboardId}/comments`,
      headers(bob),
      { body: 'Editor note', xPct: 30, yPct: 40 },
    );
    expect(editorComment.status).toBe(201);
    const editorCommentId = String((editorComment.json.comment as { id: string }).id);

    const ownResolve = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${viewerCommentBody.id}/resolve`,
      headers(carol),
      {},
    );
    expect(ownResolve.status).toBe(200);
    const otherResolve = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${editorCommentId}/resolve`,
      headers(carol),
      {},
    );
    expect(otherResolve.status).toBe(403);
    expect(otherResolve.json.code).toBe('FORBIDDEN');
    const otherDelete = await requestJson(
      handle.port,
      'DELETE',
      `/api/comments/${editorCommentId}`,
      headers(carol),
    );
    expect(otherDelete.status).toBe(403);
    const editorResolve = await requestJson(
      handle.port,
      'POST',
      `/api/comments/${editorCommentId}/resolve`,
      headers(bob),
      {},
    );
    expect(editorResolve.status).toBe(200);

    const share = await requestJson(
      handle.port,
      'PUT',
      `/api/boards/${boardId}/share`,
      headers(alice),
      { enabled: true, allowComments: true },
    );
    expect(share.status).toBe(200);
    const editorShareGet = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${boardId}/share`,
      headers(bob),
    );
    expect(editorShareGet.status).toBe(200);
    const viewerShareGet = await requestJson(
      handle.port,
      'GET',
      `/api/boards/${boardId}/share`,
      headers(carol),
    );
    expect(viewerShareGet.status).toBe(403);
    expect(viewerShareGet.json.code).toBe('FORBIDDEN');
    const viewerShare = await requestJson(
      handle.port,
      'PUT',
      `/api/boards/${boardId}/share`,
      headers(carol),
      { enabled: false },
    );
    expect(viewerShare.status).toBe(403);
    const token = String((share.json.share as { token: string }).token);
    const publicShare = await requestJson(handle.port, 'GET', `/api/shares/${token}`, {
      Host: HOST,
      Cookie: carol.cookieHeader,
    });
    expect(publicShare.status).toBe(200);
    const comments = publicShare.json.comments as Array<{ authorUserId: string | null }>;
    expect(comments.length).toBeGreaterThan(0);
    expect(comments.every((comment) => comment.authorUserId === null)).toBe(true);
    expect(publicShare.json.viewerName).toBe('C'.repeat(80));
  });
});
