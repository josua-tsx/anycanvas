import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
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
): Promise<{
  status: number;
  json: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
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
            headers: res.headers,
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

function signIn(
  handle: CanvasServerHandle,
  providerUserId: string,
  email: string,
): CloudTestSession {
  const session = createCloudTestSession(handle.authStore, {
    providerUserId,
    email,
    name: providerUserId,
  });
  handle.authStore.reconcileOwnerWorkspacePlans(
    session.user.id,
    handle.runtimeConfig.plans.proEmails,
  );
  return session;
}

function connectWs(
  port: number,
  cookie: string,
): Promise<{
  ws: WebSocket;
  closePromise: Promise<number>;
  closeEventPromise: Promise<{ code: number; reason: string }>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Host: HOST, Origin: ORIGIN, Cookie: cookie },
    });
    const closeEventPromise = new Promise<{ code: number; reason: string }>((resolveClose) => {
      ws.on('close', (code, reason) => resolveClose({ code, reason: reason.toString('utf8') }));
    });
    const closePromise = closeEventPromise.then((event) => event.code);
    ws.once('open', () => resolve({ ws, closePromise, closeEventPromise }));
    ws.once('error', reject);
  });
}

function startResend(
  mode: 'ok' | 'limited' | 'hang',
): Promise<{ url: string; close: () => Promise<void>; bodies: Array<Record<string, unknown>> }> {
  const bodies: Array<Record<string, unknown>> = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      if (mode === 'hang') {
        return;
      }
      bodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      if (mode === 'limited') {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end('{"message":"slow down"}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"id":"email_1"}');
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}/emails`,
        bodies,
        close: () =>
          new Promise((done, fail) => {
            server.closeAllConnections?.();
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}

describe('team invites and membership HTTP', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];
  const closers: Array<() => Promise<void>> = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-invite-http-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    while (closers.length > 0) {
      await closers.pop()?.();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function boot(
    name: string,
    extra: Record<string, string> = {},
  ): Promise<CanvasServerHandle> {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, `${name}.db`),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
        ...extra,
      },
    });
    handles.push(handle);
    return handle;
  }

  it('returns 404 in local mode and rejects personal, guest, and non-member targets', async () => {
    const local = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(local);
    const origin = `http://127.0.0.1:${local.port}`;
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    for (const [method, path, body] of [
      ['GET', '/api/workspaces/ws/members'],
      ['POST', '/api/workspaces/ws/leave', {}],
      ['GET', '/api/invites/tok'],
      ['POST', '/api/invites/tok/accept', {}],
    ] as const) {
      const res = await requestJson(local.port, method, path, headers, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }

    const handle = await boot('acl');
    const alice = signIn(handle, 'alice', 'alice@example.com');
    const carol = signIn(handle, 'carol', 'carol@example.com');
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Studio',
    });
    const teamId = String(asRecord(created.json.workspace).id);
    handle.authStore.addWorkspaceMember({
      workspaceId: teamId,
      userId: signIn(handle, 'bob', 'bob@example.com').user.id,
      role: 'editor',
    });
    const bob = createCloudTestSession(handle.authStore, {
      providerUserId: 'bob',
      email: 'bob@example.com',
      name: 'bob',
    });

    const personal = await requestJson(
      handle.port,
      'GET',
      `/api/workspaces/${alice.workspace.id}/invites`,
      cloudHeaders(alice),
    );
    expect(personal.status).toBe(400);
    expect(personal.json.code).toBe('VALIDATION_ERROR');

    const stranger = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(carol),
      { role: 'editor' },
    );
    expect(stranger.status).toBe(404);

    const editorDenied = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(bob),
      { role: 'editor' },
    );
    expect(editorDenied.status).toBe(403);
    expect(editorDenied.json.code).toBe('FORBIDDEN');

    const members = await requestJson(
      handle.port,
      'GET',
      `/api/workspaces/${teamId}/members`,
      cloudHeaders(bob),
    );
    expect(members.status).toBe(200);
    expect(members.json.members).toHaveLength(2);

    const guest = await requestJson(handle.port, 'POST', '/api/auth/guest', {
      Host: HOST,
      Origin: ORIGIN,
      'Content-Type': 'application/json',
    });
    const guestCookie = (
      Array.isArray(guest.headers['set-cookie'])
        ? guest.headers['set-cookie']
        : [guest.headers['set-cookie'] ?? '']
    ).find((value) => String(value).startsWith('oc_session='));
    const guestLeave = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${asRecord(guest.json.workspace).id}/leave`,
      {
        Host: HOST,
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: String(guestCookie).split(';')[0],
      },
      {},
    );
    expect(guestLeave.status).toBe(400);
    expect(guestLeave.json.code).toBe('VALIDATION_ERROR');
  });

  it('creates a link invite, accepts it once, and keeps a retry from burning the seat', async () => {
    const handle = await boot('accept');
    const alice = signIn(handle, 'alice', 'alice@example.com');
    const bob = signIn(handle, 'bob', 'bob@example.com');
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Studio',
    });
    const teamId = String(asRecord(created.json.workspace).id);
    const inviteRes = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(alice),
      { role: 'editor' },
    );
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.json.emailDelivery).toBeUndefined();
    const token = String(asRecord(inviteRes.json.invite).token);
    expect(inviteRes.json.inviteUrl).toBe(`${ORIGIN}/invite/${token}`);

    const preview = await requestJson(handle.port, 'GET', `/api/invites/${token}`, {
      Host: HOST,
    });
    expect(preview.status).toBe(200);
    expect(preview.json).toMatchObject({
      workspaceName: 'Studio',
      role: 'editor',
      alreadyMember: false,
      viewerKind: 'anonymous',
    });
    const signedPreview = await requestJson(
      handle.port,
      'GET',
      `/api/invites/${token}`,
      cloudHeaders(bob),
    );
    expect(signedPreview.json.viewerKind).toBe('signed-in');
    expect(signedPreview.json.alreadyMember).toBe(false);

    const socket = await connectWs(handle.port, bob.cookieHeader);
    const accepted = await requestJson(
      handle.port,
      'POST',
      `/api/invites/${token}/accept`,
      cloudHeaders(bob),
      {},
    );
    expect(accepted.status).toBe(200);
    expect(accepted.json.alreadyMember).toBe(false);
    expect(accepted.json.role).toBe('editor');
    expect(await socket.closePromise).toBe(4409);
    const me = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(bob));
    expect(asRecord(me.json.workspace).id).toBe(teamId);

    const again = await requestJson(
      handle.port,
      'POST',
      `/api/invites/${token}/accept`,
      cloudHeaders(bob),
      {},
    );
    expect(again.status).toBe(200);
    expect(again.json.alreadyMember).toBe(true);
    expect(again.json.role).toBe('editor');
    const members = await requestJson(
      handle.port,
      'GET',
      `/api/workspaces/${teamId}/members`,
      cloudHeaders(alice),
    );
    expect(members.json.members).toHaveLength(2);

    const unauth = await requestJson(handle.port, 'POST', `/api/invites/${token}/accept`, {
      Host: HOST,
      Origin: ORIGIN,
      'Content-Type': 'application/json',
    });
    expect(unauth.status).toBe(401);
  });

  it('sends email invites through Resend, keeps the link when Resend fails, and enforces the hourly cap', async () => {
    const ok = await startResend('ok');
    closers.push(ok.close);
    const handle = await boot('email', {
      OPEN_CANVAS_RESEND_API_KEY: 're_test',
      OPEN_CANVAS_EMAIL_FROM: 'invites@example.com',
      OPEN_CANVAS_RESEND_API_URL: ok.url,
      OPEN_CANVAS_EMAIL_INVITES_PER_HOUR: '2',
    });
    const alice = signIn(handle, 'alice', 'alice@example.com');
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Studio',
    });
    const teamId = String(asRecord(created.json.workspace).id);
    const sent = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(alice),
      { role: 'viewer', email: 'ada@example.com' },
    );
    expect(sent.status).toBe(201);
    expect(sent.json.emailDelivery).toEqual({ attempted: true, sent: true });
    expect(ok.bodies[0]).toMatchObject({
      from: 'invites@example.com',
      to: 'ada@example.com',
    });
    expect(String(ok.bodies[0]?.text)).toContain(String(sent.json.inviteUrl));

    await handle.close();
    const limitedResend = await startResend('limited');
    closers.push(limitedResend.close);
    const limited = await boot('limited', {
      OPEN_CANVAS_RESEND_API_KEY: 're_test',
      OPEN_CANVAS_EMAIL_FROM: 'invites@example.com',
      OPEN_CANVAS_RESEND_API_URL: limitedResend.url,
    });
    const owner = signIn(limited, 'alice', 'alice@example.com');
    const team = await requestJson(limited.port, 'POST', '/api/workspaces', cloudHeaders(owner), {
      name: 'Studio',
    });
    const limitedTeamId = String(asRecord(team.json.workspace).id);
    const fallback = await requestJson(
      limited.port,
      'POST',
      `/api/workspaces/${limitedTeamId}/invites`,
      cloudHeaders(owner),
      { role: 'editor', email: 'ada@example.com' },
    );
    expect(fallback.status).toBe(201);
    expect(fallback.json.emailDelivery).toEqual({
      attempted: true,
      sent: false,
      reason: 'rate_limited',
    });
    const preview = await requestJson(
      limited.port,
      'GET',
      `/api/invites/${String(asRecord(fallback.json.invite).token)}`,
      { Host: HOST },
    );
    expect(preview.status).toBe(200);

    const hanging = await startResend('hang');
    closers.push(hanging.close);
    const slow = await boot('timeout', {
      OPEN_CANVAS_RESEND_API_KEY: 're_test',
      OPEN_CANVAS_EMAIL_FROM: 'invites@example.com',
      OPEN_CANVAS_RESEND_API_URL: hanging.url,
      OPEN_CANVAS_RESEND_TIMEOUT_MS: '200',
    });
    const slowOwner = signIn(slow, 'alice', 'alice@example.com');
    const slowTeam = await requestJson(
      slow.port,
      'POST',
      '/api/workspaces',
      cloudHeaders(slowOwner),
      {
        name: 'Studio',
      },
    );
    const timed = await requestJson(
      slow.port,
      'POST',
      `/api/workspaces/${String(asRecord(slowTeam.json.workspace).id)}/invites`,
      cloudHeaders(slowOwner),
      { role: 'viewer', email: 'ada@example.com' },
    );
    expect(timed.status).toBe(201);
    expect(timed.json.emailDelivery).toEqual({ attempted: true, sent: false, reason: 'timeout' });

    const capped = await boot('cap', {
      OPEN_CANVAS_RESEND_API_KEY: 're_test',
      OPEN_CANVAS_EMAIL_FROM: 'invites@example.com',
      OPEN_CANVAS_RESEND_API_URL: ok.url,
      OPEN_CANVAS_EMAIL_INVITES_PER_HOUR: '1',
    });
    const capOwner = signIn(capped, 'alice', 'alice@example.com');
    const capTeam = await requestJson(
      capped.port,
      'POST',
      '/api/workspaces',
      cloudHeaders(capOwner),
      {
        name: 'Studio',
      },
    );
    const capTeamId = String(asRecord(capTeam.json.workspace).id);
    const first = await requestJson(
      capped.port,
      'POST',
      `/api/workspaces/${capTeamId}/invites`,
      cloudHeaders(capOwner),
      { role: 'viewer', email: 'one@example.com' },
    );
    expect(first.status).toBe(201);
    const second = await requestJson(
      capped.port,
      'POST',
      `/api/workspaces/${capTeamId}/invites`,
      cloudHeaders(capOwner),
      { role: 'viewer', email: 'two@example.com' },
    );
    expect(second.status).toBe(429);
    expect(second.json.code).toBe('RATE_LIMITED');
    expect(Number(second.headers['retry-after'])).toBeGreaterThan(0);
    const listed = await requestJson(
      capped.port,
      'GET',
      `/api/workspaces/${capTeamId}/invites`,
      cloudHeaders(capOwner),
    );
    expect(listed.json.invites).toHaveLength(1);
  });

  it('applies the hourly email cap when Resend is unconfigured and reports not_configured', async () => {
    // No OPEN_CANVAS_RESEND_API_KEY / OPEN_CANVAS_EMAIL_FROM: delivery is off, but the cap
    // counts rows by `invited_email IS NOT NULL`, so skipping it here would let these invites
    // pre-exhaust the window the moment Resend is switched on.
    const handle = await boot('email-unconfigured', {
      OPEN_CANVAS_EMAIL_INVITES_PER_HOUR: '1',
    });
    const owner = signIn(handle, 'alice', 'alice@example.com');
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(owner), {
      name: 'Studio',
    });
    const teamId = String(asRecord(created.json.workspace).id);

    const runtime = await requestJson(handle.port, 'GET', '/api/runtime', cloudHeaders(owner));
    expect(asRecord(runtime.json.invites).emailEnabled).toBe(false);

    // The field is accepted rather than rejected, and the token is still single-use.
    const first = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(owner),
      { role: 'viewer', email: 'one@example.com' },
    );
    expect(first.status).toBe(201);
    expect(first.json.emailDelivery).toEqual({
      attempted: false,
      sent: false,
      reason: 'not_configured',
    });
    expect(String(first.json.inviteUrl)).toContain('/invite/');
    expect(asRecord(first.json.invite).maxUses).toBe(1);

    // Second emailed invite is capped exactly as it would be with Resend configured.
    const second = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(owner),
      { role: 'viewer', email: 'two@example.com' },
    );
    expect(second.status).toBe(429);
    expect(second.json.code).toBe('RATE_LIMITED');
    expect(Number(second.headers['retry-after'])).toBeGreaterThan(0);

    // Link invites carry no `invited_email`, so they stay outside the cap.
    const link = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(owner),
      { role: 'editor' },
    );
    expect(link.status).toBe(201);
    expect(link.json.emailDelivery).toBeUndefined();

    const listed = await requestJson(
      handle.port,
      'GET',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(owner),
    );
    expect(listed.json.invites).toHaveLength(2);
  });

  it('demotes, removes, and lets a member leave, closing team sockets with 4409', async () => {
    const handle = await boot('members');
    const alice = signIn(handle, 'alice', 'alice@example.com');
    const bob = signIn(handle, 'bob', 'bob@example.com');
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: 'Studio',
    });
    const teamId = String(asRecord(created.json.workspace).id);
    const inviteRes = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(alice),
      { role: 'editor' },
    );
    const token = String(asRecord(inviteRes.json.invite).token);
    await requestJson(handle.port, 'POST', `/api/invites/${token}/accept`, cloudHeaders(bob), {});
    const pat = handle.authStore.createPersonalAccessToken({
      userId: bob.user.id,
      workspaceId: teamId,
      label: 'Team',
      maxTokens: 5,
    });

    const demoteSocket = await connectWs(handle.port, bob.cookieHeader);
    const demoted = await requestJson(
      handle.port,
      'PATCH',
      `/api/workspaces/${teamId}/members/${bob.user.id}`,
      cloudHeaders(alice),
      { role: 'viewer' },
    );
    expect(demoted.status).toBe(200);
    expect(demoted.json.role).toBe('viewer');
    expect(await demoteSocket.closePromise).toBe(4409);
    expect(handle.authStore.verifyPersonalAccessToken(pat.token)).toBeNull();
    const stillThere = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(bob));
    expect(asRecord(stillThere.json.workspace).id).toBe(teamId);
    expect(stillThere.json.role).toBe('viewer');

    const promoted = await requestJson(
      handle.port,
      'PATCH',
      `/api/workspaces/${teamId}/members/${bob.user.id}`,
      cloudHeaders(alice),
      { role: 'editor' },
    );
    expect(promoted.status).toBe(200);

    const removeSocket = await connectWs(handle.port, bob.cookieHeader);
    const removed = await requestJson(
      handle.port,
      'DELETE',
      `/api/workspaces/${teamId}/members/${bob.user.id}`,
      cloudHeaders(alice),
    );
    expect(removed.status).toBe(200);
    expect(removed.json.removed).toBe(true);
    expect(await removeSocket.closeEventPromise).toEqual({
      code: 4403,
      reason: 'Membership revoked:Studio',
    });
    const home = await requestJson(handle.port, 'GET', '/api/auth/me', cloudHeaders(bob));
    expect(asRecord(home.json.workspace).id).toBe(bob.workspace.id);

    const rejoin = await requestJson(
      handle.port,
      'POST',
      `/api/invites/${token}/accept`,
      cloudHeaders(bob),
      {},
    );
    expect(rejoin.status).toBe(200);
    const leaveSocket = await connectWs(handle.port, bob.cookieHeader);
    const left = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/leave`,
      cloudHeaders(bob),
      {},
    );
    expect(left.status).toBe(200);
    expect(left.json.fallbackWorkspaceId).toBe(bob.workspace.id);
    expect(await leaveSocket.closePromise).toBe(4409);

    const ownerLeave = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/leave`,
      cloudHeaders(alice),
      {},
    );
    expect(ownerLeave.status).toBe(400);
    expect(ownerLeave.json.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 INVITE_INVALID and 410 INVITE_EXPIRED for invite previews and truncates long 4403 reasons safely (AC-10)', async () => {
    const handle = await boot('invite-errors');
    const alice = signIn(handle, 'alice', 'alice@example.com');
    const bob = signIn(handle, 'bob', 'bob@example.com');
    const longTeamName = `Studio ${'🚀チーム'.repeat(14)}`;
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', cloudHeaders(alice), {
      name: longTeamName,
    });
    expect(created.status).toBe(201);
    const teamId = String(asRecord(created.json.workspace).id);

    // Unknown token -> 404 INVITE_INVALID
    const unknown = await requestJson(handle.port, 'GET', '/api/invites/does-not-exist', {
      Host: HOST,
    });
    expect(unknown.status).toBe(404);
    expect(unknown.json.code).toBe('INVITE_INVALID');

    // Revoked invite -> 410 INVITE_EXPIRED with workspaceName and no board data
    const linkInvite = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(alice),
      { role: 'editor' },
    );
    const linkInviteObj = asRecord(linkInvite.json.invite);
    await requestJson(
      handle.port,
      'DELETE',
      `/api/workspaces/${teamId}/invites/${String(linkInviteObj.id)}`,
      cloudHeaders(alice),
    );
    const revokedPreview = await requestJson(
      handle.port,
      'GET',
      `/api/invites/${String(linkInviteObj.token)}`,
      { Host: HOST },
    );
    expect(revokedPreview.status).toBe(410);
    expect(revokedPreview.json).toMatchObject({
      code: 'INVITE_EXPIRED',
      workspaceName: longTeamName,
    });
    expect(revokedPreview.json.boards).toBeUndefined();
    expect(revokedPreview.json.artboards).toBeUndefined();

    // Exhausted single-use invite -> 410 INVITE_EXPIRED
    const singleInvite = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(alice),
      { role: 'editor', email: 'bob@example.com' },
    );
    const singleToken = String(asRecord(singleInvite.json.invite).token);
    const accepted = await requestJson(
      handle.port,
      'POST',
      `/api/invites/${singleToken}/accept`,
      cloudHeaders(bob),
      {},
    );
    expect(accepted.status).toBe(200);
    const exhaustedPreview = await requestJson(handle.port, 'GET', `/api/invites/${singleToken}`, {
      Host: HOST,
    });
    expect(exhaustedPreview.status).toBe(410);
    expect(exhaustedPreview.json).toMatchObject({
      code: 'INVITE_EXPIRED',
      workspaceName: longTeamName,
    });

    // Expired invite -> 410 INVITE_EXPIRED
    const expiringInvite = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${teamId}/invites`,
      cloudHeaders(alice),
      { role: 'viewer' },
    );
    const expiringId = String(asRecord(expiringInvite.json.invite).id);
    const expiringToken = String(asRecord(expiringInvite.json.invite).token);
    handle.authStore
      .getDatabase()
      .prepare('UPDATE workspace_invites SET expires_at = ? WHERE id = ?')
      .run('2020-01-01T00:00:00.000Z', expiringId);
    const expiredPreview = await requestJson(handle.port, 'GET', `/api/invites/${expiringToken}`, {
      Host: HOST,
    });
    expect(expiredPreview.status).toBe(410);
    expect(expiredPreview.json).toMatchObject({
      code: 'INVITE_EXPIRED',
      workspaceName: longTeamName,
    });

    // Removing member from team with long multi-byte name truncates WS 4403 reason <= 123 bytes
    const bobWs = await connectWs(handle.port, bob.cookieHeader);
    const removed = await requestJson(
      handle.port,
      'DELETE',
      `/api/workspaces/${teamId}/members/${bob.user.id}`,
      cloudHeaders(alice),
    );
    expect(removed.status).toBe(200);
    const closeEv = await bobWs.closeEventPromise;
    expect(closeEv.code).toBe(4403);
    expect(closeEv.reason.startsWith('Membership revoked:')).toBe(true);
    expect(Buffer.byteLength(closeEv.reason, 'utf8')).toBeLessThanOrEqual(123);
    expect(closeEv.reason.includes('\uFFFD')).toBe(false);
  });
});
