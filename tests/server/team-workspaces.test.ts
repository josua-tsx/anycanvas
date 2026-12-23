import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { computeAssetKey } from '../../src/server/asset-store.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import {
  CLOUD_TEST_OAUTH_ENV,
  type CloudTestSession,
  createCloudTestSession,
} from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';

interface JsonResponse {
  status: number;
  json: Record<string, unknown>;
  setCookie: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function requestJson(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<JsonResponse> {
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
          const text = Buffer.concat(chunks).toString('utf8');
          const rawCookie = res.headers['set-cookie'];
          resolve({
            status: res.statusCode ?? 0,
            json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
            setCookie: Array.isArray(rawCookie) ? rawCookie : rawCookie ? [rawCookie] : [],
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
  return {
    ...session.headers,
    Host: HOST,
    Origin: ORIGIN,
  };
}

function signIn(
  handle: CanvasServerHandle,
  providerUserId: string,
  email: string,
  name: string,
): CloudTestSession {
  const session = createCloudTestSession(handle.authStore, { providerUserId, email, name });
  handle.authStore.reconcileOwnerWorkspacePlans(
    session.user.id,
    handle.runtimeConfig.plans.proEmails,
  );
  return session;
}

function connectWs(
  port: number,
  cookie: string,
): Promise<{ ws: WebSocket; closePromise: Promise<number> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Host: HOST, Origin: ORIGIN, Cookie: cookie },
    });
    const closePromise = new Promise<number>((resolveClose) => {
      ws.on('close', (code) => resolveClose(code));
    });
    ws.once('open', () => resolve({ ws, closePromise }));
    ws.once('error', reject);
  });
}

describe('team workspace HTTP', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-http-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function bootCloud(
    name: string,
    extraEnv: Record<string, string> = {},
  ): Promise<CanvasServerHandle> {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, `${name}.db`),
      assetsDir: join(tempDir, `${name}-assets`),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
        ...extraEnv,
      },
    });
    handles.push(handle);
    return handle;
  }

  it('returns 404 for every workspace route in local mode', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(handle);
    const origin = `http://127.0.0.1:${handle.port}`;
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const paths: Array<[string, string, unknown?]> = [
      ['GET', '/api/workspaces'],
      ['POST', '/api/workspaces', { name: 'Studio' }],
      ['POST', '/api/workspaces/ws/switch', {}],
      ['PATCH', '/api/workspaces/ws', { name: 'Studio' }],
      ['DELETE', '/api/workspaces/ws'],
    ];
    for (const [method, path, body] of paths) {
      const res = await requestJson(handle.port, method, path, headers, body);
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(res.json.code).toBe('NOT_FOUND');
    }
  });

  it('returns role and workspace lists for members, and blocks Free users and guests', async () => {
    const handle = await bootCloud('auth');
    const alice = signIn(handle, 'gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'gh-bob', 'bob@example.com', 'Bob');

    const unauth = await requestJson(handle.port, 'GET', '/api/workspaces', {
      Host: HOST,
      Origin: ORIGIN,
    });
    expect(unauth.status).toBe(401);
    expect(unauth.json.code).toBe('UNAUTHORIZED');

    const aliceMe = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(alice));
    expect(aliceMe.status).toBe(200);
    expect(aliceMe.json.role).toBe('owner');
    expect(asRecord(aliceMe.json.workspace).plan).toBe('pro');
    expect(aliceMe.json.workspaces).toEqual([
      expect.objectContaining({
        id: alice.workspace.id,
        kind: 'personal',
        role: 'owner',
        plan: 'pro',
        memberCount: 1,
      }),
    ]);

    const bobCreate = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(bob), {
      name: 'Bob Team',
    });
    expect(bobCreate.status).toBe(403);
    expect(bobCreate.json.code).toBe('QUOTA_EXCEEDED');
    expect(bobCreate.json.error).toBe(
      'A Team plan is required to create a team workspace. Upgrade to Team for higher limits.',
    );

    const guest = await requestJson(handle.port, 'POST', '/api/auth/guest', {
      Host: HOST,
      Origin: ORIGIN,
      'Content-Type': 'application/json',
    });
    expect(guest.status).toBe(201);
    expect(guest.json.role).toBe('owner');
    const guestWorkspaces = guest.json.workspaces as Array<Record<string, unknown>>;
    expect(guestWorkspaces).toHaveLength(1);
    expect(guestWorkspaces[0]).toMatchObject({ kind: 'guest', role: 'owner', memberCount: 1 });
    const guestCookie = guest.setCookie.find((value) => value.startsWith('oc_session='));
    expect(guestCookie).toBeTruthy();
    const guestHeaders = {
      Host: HOST,
      Origin: ORIGIN,
      'Content-Type': 'application/json',
      Cookie: guestCookie!.split(';')[0]!,
    };
    const guestAgain = await requestJson(handle.port, 'POST', '/api/auth/guest', guestHeaders);
    expect(guestAgain.status).toBe(200);
    expect(guestAgain.json.role).toBe('owner');
    expect(guestAgain.json.workspaces).toHaveLength(1);

    const guestCreate = await requestJson(handle.port, 'POST', '/api/workspaces', guestHeaders, {
      name: 'Guest Team',
    });
    expect(guestCreate.status).toBe(403);
    expect(guestCreate.json.code).toBe('QUOTA_EXCEEDED');
    expect(guestCreate.json.error).toBe('A Team plan is required to create a team workspace.');

    const guestSwitch = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${asRecord(guest.json.workspace).id}/switch`,
      guestHeaders,
      {},
    );
    expect(guestSwitch.status).toBe(403);
    expect(guestSwitch.json.code).toBe('FORBIDDEN');
  });

  it('lets a Pro owner create, switch, and rename up to 5 teams, and hides them from non-members', async () => {
    const handle = await bootCloud('crud');
    const alice = signIn(handle, 'gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'gh-bob', 'bob@example.com', 'Bob');
    const carol = signIn(handle, 'gh-carol', 'carol@example.com', 'Carol');

    const missingName = await requestJson(
      handle.port,
      'POST',
      '/api/workspaces',
      cloudHeaders(alice),
      {},
    );
    expect(missingName.status).toBe(400);
    expect(missingName.json.code).toBe('VALIDATION_ERROR');

    const createdIds: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const created = await requestJson(
        handle.port,
        'POST',
        '/api/workspaces',
        cloudHeaders(alice),
        { name: `Team ${i}` },
      );
      expect(created.status, `team ${i}`).toBe(201);
      expect(asRecord(created.json.workspace).kind).toBe('team');
      expect(asRecord(created.json.workspace).plan).toBe('pro');
      expect(created.json.role).toBe('owner');
      createdIds.push(String(asRecord(created.json.workspace).id));
    }
    const capped = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Team 6',
    });
    expect(capped.status).toBe(403);
    expect(capped.json.code).toBe('QUOTA_EXCEEDED');

    const me = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(alice));
    expect(asRecord(me.json.workspace).id).toBe(createdIds[4]);
    expect(me.json.role).toBe('owner');
    expect((me.json.workspaces as unknown[]).length).toBe(6);

    const listed = await requestJson(handle.port, 'GET', '/api/workspaces', cloudHeaders(alice));
    expect(listed.json.activeWorkspaceId).toBe(createdIds[4]);

    handle.authStore
      .getDatabase()
      .prepare("UPDATE workspaces SET plan = 'free' WHERE id = ?")
      .run(alice.workspace.id);
    const blocked = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'While inside a team',
    });
    expect(blocked.status).toBe(403);
    expect(blocked.json.code).toBe('QUOTA_EXCEEDED');
    const stillThere = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(alice));
    expect(asRecord(stillThere.json.workspace).id).toBe(createdIds[4]);
    expect(asRecord(stillThere.json.workspace).plan).toBe('pro');
    handle.authStore.reconcileOwnerWorkspacePlans(
      alice.user.id,
      handle.runtimeConfig.plans.proEmails,
    );

    const firstId = createdIds[0]!;
    handle.authStore.addWorkspaceMember({
      workspaceId: firstId,
      userId: bob.user.id,
      role: 'editor',
    });

    const bobList = await requestJson(handle.port, 'GET', '/api/workspaces', cloudHeaders(bob));
    expect(
      (bobList.json.workspaces as Array<Record<string, unknown>>).find(
        (workspace) => workspace.id === firstId,
      ),
    ).toMatchObject({ role: 'editor', memberCount: 2 });

    const bobSwitch = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${firstId}/switch`,
      cloudHeaders(bob),
      {},
    );
    expect(bobSwitch.status).toBe(200);
    expect(bobSwitch.json.role).toBe('editor');
    expect(asRecord(bobSwitch.json.workspace).id).toBe(firstId);

    const bobRename = await requestJson(
      handle.port,
      'PATCH',
      `/api/workspaces/${firstId}`,
      cloudHeaders(bob),
      { name: 'Taken' },
    );
    expect(bobRename.status).toBe(403);
    expect(bobRename.json.code).toBe('FORBIDDEN');
    const bobDelete = await requestJson(
      handle.port,
      'DELETE',
      `/api/workspaces/${firstId}`,
      cloudHeaders(bob),
    );
    expect(bobDelete.status).toBe(403);
    expect(bobDelete.json.code).toBe('FORBIDDEN');

    const stranger = await requestJson(
      handle.port,
      'PATCH',
      `/api/workspaces/${firstId}`,
      cloudHeaders(carol),
      { name: 'Nope' },
    );
    expect(stranger.status).toBe(404);
    expect(stranger.json.code).toBe('NOT_FOUND');
    const strangerSwitch = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${firstId}/switch`,
      cloudHeaders(carol),
      {},
    );
    expect(strangerSwitch.status).toBe(404);

    const personalRename = await requestJson(
      handle.port,
      'PATCH',
      `/api/workspaces/${alice.workspace.id}`,
      cloudHeaders(alice),
      { name: 'Home' },
    );
    expect(personalRename.status).toBe(400);
    expect(personalRename.json.code).toBe('VALIDATION_ERROR');

    const renamed = await requestJson(
      handle.port,
      'PATCH',
      `/api/workspaces/${firstId}`,
      cloudHeaders(alice),
      { name: 'Studio' },
    );
    expect(renamed.status).toBe(200);
    expect(asRecord(renamed.json.workspace).name).toBe('Studio');

    const backHome = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${alice.workspace.id}/switch`,
      cloudHeaders(alice),
      {},
    );
    expect(backHome.status).toBe(200);
    expect(backHome.json.role).toBe('owner');
    expect(asRecord(backHome.json.workspace).kind).toBe('personal');
  });

  it('keeps an existing team after the owner loses Pro and refuses another create', async () => {
    const dbPath = join(tempDir, 'downgrade.db');
    const first = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(first);
    const alice = signIn(first, 'gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn(first, 'gh-bob', 'bob@example.com', 'Bob');
    const created = await requestJson(first.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Studio',
    });
    expect(created.status).toBe(201);
    const teamId = String(asRecord(created.json.workspace).id);
    first.authStore.addWorkspaceMember({
      workspaceId: teamId,
      userId: bob.user.id,
      role: 'editor',
    });
    await first.close();

    const second = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(second);

    const me = await requestJson(second.port, 'GET', '/api/auth/me', cloudHeaders(alice));
    expect(asRecord(me.json.workspace).id).toBe(teamId);
    expect(asRecord(me.json.workspace).plan).toBe('free');
    const teamSummary = (me.json.workspaces as Array<Record<string, unknown>>).find(
      (workspace) => workspace.id === teamId,
    );
    expect(teamSummary).toMatchObject({ plan: 'free', role: 'owner', memberCount: 2 });

    const bobList = await requestJson(second.port, 'GET', '/api/workspaces', cloudHeaders(bob));
    expect(
      (bobList.json.workspaces as Array<Record<string, unknown>>).find(
        (workspace) => workspace.id === teamId,
      ),
    ).toMatchObject({ role: 'editor', memberCount: 2 });

    const again = await requestJson(second.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Second',
    });
    expect(again.status).toBe(403);
    expect(again.json.code).toBe('QUOTA_EXCEEDED');

    const renamed = await requestJson(
      second.port,
      'PATCH',
      `/api/workspaces/${teamId}`,
      cloudHeaders(alice),
      { name: 'Studio Still Here' },
    );
    expect(renamed.status).toBe(200);
    expect(asRecord(renamed.json.workspace).name).toBe('Studio Still Here');
  });

  it('deletes a team with members and a just-uploaded asset, and closes only team sockets with 4409', async () => {
    const assetsDir = join(tempDir, 'delete-assets');
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'delete.db'),
      assetsDir,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);
    const alice = signIn(handle, 'gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'gh-bob', 'bob@example.com', 'Bob');
    const carol = signIn(handle, 'gh-carol', 'carol@example.com', 'Carol');

    const beforeCreate = await connectWs(handle.port, alice.cookieHeader);
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Studio',
    });
    expect(created.status).toBe(201);
    expect(await beforeCreate.closePromise).toBe(4409);
    const teamId = String(asRecord(created.json.workspace).id);
    const onTeam = await connectWs(handle.port, alice.cookieHeader);
    const backHome = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${alice.workspace.id}/switch`,
      cloudHeaders(alice),
      {},
    );
    expect(backHome.status).toBe(200);
    expect(await onTeam.closePromise).toBe(4409);
    const backToTeam = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/switch`,
      cloudHeaders(alice),
      {},
    );
    expect(backToTeam.status).toBe(200);
    handle.authStore.addWorkspaceMember({
      workspaceId: teamId,
      userId: bob.user.id,
      role: 'editor',
    });
    const bobSwitch = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/switch`,
      cloudHeaders(bob),
      {},
    );
    expect(bobSwitch.status).toBe(200);

    const bytes = Buffer.from('team-asset-just-uploaded');
    const assetKey = computeAssetKey(bytes, 'png');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, assetKey), bytes);
    handle.authStore.recordWorkspaceAsset(teamId, assetKey, bytes.byteLength);
    const board = await handle.store.createBoard({
      name: 'Team Board',
      workspaceId: teamId,
      tokensCss: `url(/oc-assets/${assetKey})`,
    });
    const pat = handle.authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: teamId,
      label: 'Team agent',
      maxTokens: 5,
    });
    const ts = handle.authStore.nowIso();
    handle.authStore
      .getDatabase()
      .prepare(
        `INSERT INTO workspace_invites (
           id, workspace_id, token, role, created_by_user_id, max_uses, uses_count, expires_at, created_at
         ) VALUES (?, ?, ?, 'editor', ?, NULL, 0, ?, ?)`,
      )
      .run('invite-1', teamId, 'invite-token', alice.user.id, ts, ts);

    const personalSession = handle.authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const teamSocket = await connectWs(handle.port, alice.cookieHeader);
    const bobSocket = await connectWs(handle.port, bob.cookieHeader);
    const personalSocket = await connectWs(
      handle.port,
      personalSession.token && `oc_session=${personalSession.token}`,
    );
    const strangerSocket = await connectWs(handle.port, carol.cookieHeader);

    const deleted = await requestJson(
      handle.port,
      'DELETE',
      `/api/workspaces/${teamId}`,
      cloudHeaders(alice),
    );
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ deleted: true, fallbackWorkspaceId: alice.workspace.id });
    expect(await teamSocket.closePromise).toBe(4409);
    expect(await bobSocket.closePromise).toBe(4409);
    expect(personalSocket.ws.readyState).toBe(WebSocket.OPEN);
    expect(strangerSocket.ws.readyState).toBe(WebSocket.OPEN);

    const me = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(alice));
    expect(asRecord(me.json.workspace).id).toBe(alice.workspace.id);
    expect(me.json.role).toBe('owner');
    expect(
      (me.json.workspaces as Array<Record<string, unknown>>).some(
        (workspace) => workspace.id === teamId,
      ),
    ).toBe(false);
    const bobMe = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(bob));
    expect(asRecord(bobMe.json.workspace).id).toBe(bob.workspace.id);

    expect(await handle.store.getBoard(board.id)).toBeNull();
    expect(handle.authStore.verifyPersonalAccessToken(pat.token)).toBeNull();
    expect(handle.authStore.listWorkspaceAssetKeys(teamId)).toEqual([]);
    expect(existsSync(join(assetsDir, assetKey))).toBe(false);
    const invites = handle.authStore
      .getDatabase()
      .prepare('SELECT COUNT(*) AS cnt FROM workspace_invites')
      .get() as { cnt: number };
    expect(invites.cnt).toBe(0);

    personalSocket.ws.close();
    strangerSocket.ws.close();
  });
});
