import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import type { BoardPresenceUser, WsServerMessage } from '../../src/shared/types.js';
import {
  CLOUD_TEST_OAUTH_ENV,
  type CloudTestSession,
  createCloudTestSession,
} from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';
const PRESENCE_TIMEOUT_MS = 45_000;

interface PresenceState {
  type: 'presence:state';
  boardId: string;
  users: BoardPresenceUser[];
}

function requestJson(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const json =
          text.startsWith('{') || text.startsWith('[')
            ? (JSON.parse(text) as Record<string, unknown>)
            : {};
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function connectWs(
  port: number,
  cookie: string,
): Promise<{ ws: WebSocket; messages: WsServerMessage[]; closePromise: Promise<number> }> {
  const messages: WsServerMessage[] = [];
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      headers: { Host: HOST, Origin: ORIGIN, Cookie: cookie },
    });
    const closePromise = new Promise<number>((resolveClose) => {
      ws.on('close', (code) => resolveClose(code));
    });
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as WsServerMessage);
    });
    ws.once('open', () => resolve({ ws, messages, closePromise }));
    ws.once('error', reject);
  });
}

function sendPresence(
  ws: WebSocket,
  boardId: string | null,
  editingArtboardId: string | null,
): void {
  ws.send(JSON.stringify({ type: 'presence:update', boardId, editingArtboardId }));
}

function latestPresence(messages: WsServerMessage[], boardId: string): PresenceState | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.type === 'presence:state' && message.boardId === boardId) {
      return message;
    }
  }
  return undefined;
}

async function waitForPresence(
  messages: WsServerMessage[],
  boardId: string,
  predicate: (message: PresenceState) => boolean,
): Promise<PresenceState> {
  const start = Date.now();
  while (Date.now() - start < 1500) {
    const found = latestPresence(messages, boardId);
    if (found && predicate(found)) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(
    `Timed out waiting for presence on ${boardId}: ${JSON.stringify(
      messages.filter((message) => message.type === 'presence:state'),
    )}`,
  );
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 120));
}

function signIn(handle: CanvasServerHandle, id: string, email: string, name: string) {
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

function setAvatar(handle: CanvasServerHandle, userId: string, avatarUrl: string): void {
  handle.authStore
    .getDatabase()
    .prepare('UPDATE users SET avatar_url = ? WHERE id = ?')
    .run(avatarUrl, userId);
}

describe('team board presence', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];
  let nowMs = Date.parse('2026-12-12T00:00:00.000Z');

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()?.close();
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  async function boot(name: string): Promise<CanvasServerHandle> {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-presence-'));
    nowMs = Date.parse('2026-12-12T00:00:00.000Z');
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, `${name}.db`),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com,frank@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
      presenceTiming: {
        now: () => nowMs,
        sweepMs: 20,
        timeoutMs: PRESENCE_TIMEOUT_MS,
      },
    });
    handles.push(handle);
    return handle;
  }

  it('broadcasts team presence for join, edit, switch, clear, and removal only', async () => {
    const handle = await boot('presence');
    const alice = signIn(handle, 'alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'bob', 'bob@example.com', 'Bob');
    const carol = signIn(handle, 'carol', 'carol@example.com', 'Carol');
    const dave = signIn(handle, 'dave', 'dave@example.com', 'Dave');
    const frank = signIn(handle, 'frank', 'frank@example.com', 'Frank');
    setAvatar(handle, alice.user.id, 'https://cdn.example/alice.png');
    setAvatar(handle, bob.user.id, 'https://cdn.example/bob.png');

    const team = handle.authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: alice.sessionId,
      name: 'Studio',
      maxTeams: 5,
    });
    handle.authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });
    handle.authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: carol.user.id,
      role: 'viewer',
    });
    handle.authStore.switchSessionWorkspace({
      sessionId: bob.sessionId,
      userId: bob.user.id,
      workspaceId: team.workspace.id,
    });
    handle.authStore.switchSessionWorkspace({
      sessionId: carol.sessionId,
      userId: carol.user.id,
      workspaceId: team.workspace.id,
    });
    const frankTeam = handle.authStore.createTeamWorkspace({
      userId: frank.user.id,
      sessionId: frank.sessionId,
      name: 'Other',
      maxTeams: 5,
    });
    const boardA = await handle.store.createBoard({
      name: 'Home',
      workspaceId: team.workspace.id,
    });
    const boardB = await handle.store.createBoard({
      name: 'Settings',
      workspaceId: team.workspace.id,
    });
    const personalBoard = await handle.store.createBoard({
      name: 'Private',
      workspaceId: alice.workspace.id,
    });
    const frankBoard = await handle.store.createBoard({
      name: 'Elsewhere',
      workspaceId: frankTeam.workspace.id,
    });
    const guest = handle.authStore.createGuestWorkspace();

    const aliceSock = await connectWs(handle.port, alice.cookieHeader);
    const bobSock = await connectWs(handle.port, bob.cookieHeader);
    const bobOtherTab = await connectWs(handle.port, bob.cookieHeader);
    const carolSock = await connectWs(handle.port, carol.cookieHeader);
    const daveSock = await connectWs(handle.port, dave.cookieHeader);
    const frankSock = await connectWs(handle.port, frank.cookieHeader);
    const guestSock = await connectWs(handle.port, `oc_session=${guest.sessionToken}`);

    sendPresence(aliceSock.ws, boardA.id, null);
    const joined = await waitForPresence(aliceSock.messages, boardA.id, (message) =>
      message.users.some((user) => user.userId === alice.user.id),
    );
    expect(joined.users).toEqual([
      {
        userId: alice.user.id,
        name: 'Alice',
        avatarUrl: 'https://cdn.example/alice.png',
        role: 'owner',
        editingArtboardId: null,
      },
    ]);
    expect(bobSock.messages.some((message) => message.type === 'presence:state')).toBe(false);

    sendPresence(bobSock.ws, boardA.id, 'art-1');
    const both = await waitForPresence(
      aliceSock.messages,
      boardA.id,
      (message) => message.users.length === 2,
    );
    expect(both.users).toEqual(
      expect.arrayContaining([
        {
          userId: alice.user.id,
          name: 'Alice',
          avatarUrl: 'https://cdn.example/alice.png',
          role: 'owner',
          editingArtboardId: null,
        },
        {
          userId: bob.user.id,
          name: 'Bob',
          avatarUrl: 'https://cdn.example/bob.png',
          role: 'editor',
          editingArtboardId: 'art-1',
        },
      ]),
    );
    expect(latestPresence(daveSock.messages, boardA.id)).toBeUndefined();
    expect(latestPresence(guestSock.messages, boardA.id)).toBeUndefined();
    expect(latestPresence(frankSock.messages, boardA.id)).toBeUndefined();

    sendPresence(carolSock.ws, boardA.id, 'art-secret');
    const withViewer = await waitForPresence(bobSock.messages, boardA.id, (message) =>
      message.users.some((user) => user.userId === carol.user.id),
    );
    expect(withViewer.users.find((user) => user.userId === carol.user.id)).toEqual({
      userId: carol.user.id,
      name: 'Carol',
      avatarUrl: null,
      role: 'viewer',
      editingArtboardId: null,
    });

    nowMs += 1000;
    sendPresence(bobOtherTab.ws, boardA.id, null);
    await settle();
    expect(
      latestPresence(aliceSock.messages, boardA.id)?.users.find(
        (user) => user.userId === bob.user.id,
      )?.editingArtboardId,
    ).toBe('art-1');

    nowMs += 1000;
    sendPresence(bobOtherTab.ws, boardA.id, 'art-2');
    const merged = await waitForPresence(
      aliceSock.messages,
      boardA.id,
      (message) =>
        message.users.find((user) => user.userId === bob.user.id)?.editingArtboardId === 'art-2',
    );
    expect(merged.users.filter((user) => user.userId === bob.user.id)).toHaveLength(1);

    const beforeHeartbeat = aliceSock.messages.length;
    nowMs += 1000;
    sendPresence(bobOtherTab.ws, boardA.id, 'art-2');
    await settle();
    expect(aliceSock.messages.length).toBe(beforeHeartbeat);

    nowMs += 1000;
    sendPresence(bobSock.ws, boardA.id, 'art-1');
    await waitForPresence(
      aliceSock.messages,
      boardA.id,
      (message) =>
        message.users.find((user) => user.userId === bob.user.id)?.editingArtboardId === 'art-1',
    );

    sendPresence(frankSock.ws, frankBoard.id, null);
    const frankState = await waitForPresence(frankSock.messages, frankBoard.id, (message) =>
      message.users.some((user) => user.userId === frank.user.id),
    );
    expect(frankState.users.map((user) => user.userId)).toEqual([frank.user.id]);
    expect(latestPresence(aliceSock.messages, frankBoard.id)).toBeUndefined();

    sendPresence(daveSock.ws, personalBoard.id, 'art-1');
    sendPresence(guestSock.ws, boardA.id, 'art-1');
    const fat = JSON.stringify({
      type: 'presence:update',
      boardId: boardA.id,
      editingArtboardId: 'x'.repeat(1100),
    });
    expect(Buffer.byteLength(fat)).toBeGreaterThan(1024);
    bobSock.ws.send(fat);
    sendPresence(bobSock.ws, personalBoard.id, 'art-1');
    await settle();
    expect(daveSock.messages.some((message) => message.type === 'presence:state')).toBe(false);
    expect(guestSock.messages.some((message) => message.type === 'presence:state')).toBe(false);
    expect(
      latestPresence(aliceSock.messages, boardA.id)?.users.find(
        (user) => user.userId === bob.user.id,
      )?.editingArtboardId,
    ).toBe('art-1');

    const removed = await requestJson(
      handle.port,
      'DELETE',
      `/api/workspaces/${team.workspace.id}/members/${carol.user.id}`,
      { ...aliceHeaders(alice), Host: HOST, Origin: ORIGIN },
    );
    expect(removed.status).toBe(200);
    expect(await carolSock.closePromise).toBe(4403);
    const afterRemoval = await waitForPresence(
      aliceSock.messages,
      boardA.id,
      (message) => !message.users.some((user) => user.userId === carol.user.id),
    );
    expect(afterRemoval.users.map((user) => user.userId)).toContain(alice.user.id);
    expect(afterRemoval.users.map((user) => user.userId)).not.toContain(carol.user.id);

    sendPresence(bobSock.ws, boardB.id, null);
    sendPresence(bobOtherTab.ws, boardB.id, null);
    const leftHome = await waitForPresence(
      aliceSock.messages,
      boardA.id,
      (message) => !message.users.some((user) => user.userId === bob.user.id),
    );
    expect(leftHome.users.map((user) => user.userId)).toEqual([alice.user.id]);
    const onSettings = await waitForPresence(bobSock.messages, boardB.id, (message) =>
      message.users.some((user) => user.userId === bob.user.id),
    );
    expect(onSettings.users.map((user) => user.userId)).toEqual([bob.user.id]);

    sendPresence(aliceSock.ws, boardB.id, null);
    await waitForPresence(aliceSock.messages, boardB.id, (message) =>
      message.users.some((user) => user.userId === alice.user.id),
    );
    sendPresence(bobSock.ws, null, null);
    sendPresence(bobOtherTab.ws, null, null);
    const cleared = await waitForPresence(
      aliceSock.messages,
      boardB.id,
      (message) => !message.users.some((user) => user.userId === bob.user.id),
    );
    expect(cleared.users.map((user) => user.userId)).toEqual([alice.user.id]);

    bobOtherTab.ws.close();
    sendPresence(bobSock.ws, boardB.id, null);
    await waitForPresence(aliceSock.messages, boardB.id, (message) =>
      message.users.some((user) => user.userId === bob.user.id),
    );
    bobSock.ws.close();
    const afterDisconnect = await waitForPresence(
      aliceSock.messages,
      boardB.id,
      (message) => !message.users.some((user) => user.userId === bob.user.id),
    );
    expect(afterDisconnect.users.map((user) => user.userId)).toEqual([alice.user.id]);

    guestSock.ws.close();
    daveSock.ws.close();
    frankSock.ws.close();
    aliceSock.ws.close();
  });

  it('drops silent teammates after 45s and broadcasts again when they heartbeat', async () => {
    const handle = await boot('timeout');
    const alice = signIn(handle, 'alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'bob', 'bob@example.com', 'Bob');
    const team = handle.authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: alice.sessionId,
      name: 'Studio',
      maxTeams: 5,
    });
    handle.authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });
    handle.authStore.switchSessionWorkspace({
      sessionId: bob.sessionId,
      userId: bob.user.id,
      workspaceId: team.workspace.id,
    });
    const board = await handle.store.createBoard({
      name: 'Home',
      workspaceId: team.workspace.id,
    });
    const aliceSock = await connectWs(handle.port, alice.cookieHeader);
    const bobSock = await connectWs(handle.port, bob.cookieHeader);
    sendPresence(aliceSock.ws, board.id, null);
    sendPresence(bobSock.ws, board.id, 'art-1');
    await waitForPresence(aliceSock.messages, board.id, (message) => message.users.length === 2);

    nowMs += PRESENCE_TIMEOUT_MS;
    const expired = await waitForPresence(
      aliceSock.messages,
      board.id,
      (message) => message.users.length === 0,
    );
    expect(expired.users).toEqual([]);

    sendPresence(bobSock.ws, board.id, 'art-1');
    const recovered = await waitForPresence(aliceSock.messages, board.id, (message) =>
      message.users.some((user) => user.userId === bob.user.id),
    );
    expect(recovered.users).toEqual([
      {
        userId: bob.user.id,
        name: 'Bob',
        avatarUrl: null,
        role: 'editor',
        editingArtboardId: 'art-1',
      },
    ]);
    aliceSock.ws.close();
    bobSock.ws.close();
  });

  it('rate-limits inbound presence per socket and drops bursts instead of queueing them', async () => {
    const handle = await boot('rate-limit');
    const alice = signIn(handle, 'alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'bob', 'bob@example.com', 'Bob');
    const team = handle.authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: alice.sessionId,
      name: 'Studio',
      maxTeams: 5,
    });
    handle.authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });
    handle.authStore.switchSessionWorkspace({
      sessionId: bob.sessionId,
      userId: bob.user.id,
      workspaceId: team.workspace.id,
    });
    const board = await handle.store.createBoard({
      name: 'Home',
      workspaceId: team.workspace.id,
    });
    const aliceSock = await connectWs(handle.port, alice.cookieHeader);
    const bobSock = await connectWs(handle.port, bob.cookieHeader);
    sendPresence(aliceSock.ws, board.id, null);
    sendPresence(bobSock.ws, board.id, 'art-0');
    await waitForPresence(aliceSock.messages, board.id, (message) => message.users.length === 2);

    // A single-tick burst is dropped, not queued: without the in-flight cap every frame would
    // eventually land its own broadcast.
    const burstBefore = aliceSock.messages.filter(
      (message) => message.type === 'presence:state',
    ).length;
    for (let index = 0; index < 30; index += 1) {
      sendPresence(bobSock.ws, board.id, `burst-${index}`);
    }
    await settle();
    const burstBroadcasts =
      aliceSock.messages.filter((message) => message.type === 'presence:state').length -
      burstBefore;
    expect(burstBroadcasts).toBeLessThan(30);

    // Exhaust the per-socket budget with sequential frames, each one allowed to complete.
    for (let index = 0; index < 90; index += 1) {
      sendPresence(bobSock.ws, board.id, `art-${index % 2}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await settle();

    // Over budget: a state-changing frame is dropped silently, with no close and no error frame.
    sendPresence(bobSock.ws, board.id, 'blocked-art');
    await settle();
    expect(bobSock.ws.readyState).toBe(WebSocket.OPEN);
    expect(
      latestPresence(aliceSock.messages, board.id)?.users.find(
        (user) => user.userId === bob.user.id,
      )?.editingArtboardId,
    ).not.toBe('blocked-art');

    // Only the window rolling over restores the budget, which is what proves the limiter --
    // and not any other guard -- dropped the frame above.
    nowMs += 60_000;
    sendPresence(bobSock.ws, board.id, 'allowed-art');
    const recovered = await waitForPresence(aliceSock.messages, board.id, (message) =>
      message.users.some(
        (user) => user.userId === bob.user.id && user.editingArtboardId === 'allowed-art',
      ),
    );
    expect(recovered.users.find((user) => user.userId === bob.user.id)?.editingArtboardId).toBe(
      'allowed-art',
    );

    aliceSock.ws.close();
    bobSock.ws.close();
  });

  it('ignores presence updates outside cloud team workspaces', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-presence-local-'));
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(handle);
    const board = await handle.store.createBoard({ name: 'Local' });
    const sock = await new Promise<{ ws: WebSocket; messages: WsServerMessage[] }>(
      (resolve, reject) => {
        const messages: WsServerMessage[] = [];
        const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/ws`, {
          headers: { Origin: `http://127.0.0.1:${handle.port}` },
        });
        ws.on('message', (data) => {
          messages.push(JSON.parse(data.toString()) as WsServerMessage);
        });
        ws.once('open', () => resolve({ ws, messages }));
        ws.once('error', reject);
      },
    );
    sendPresence(sock.ws, board.id, 'art-1');
    await settle();
    expect(sock.messages.some((message) => message.type === 'presence:state')).toBe(false);
    sock.ws.close();
  });

  it('silently drops 1025..16384 byte frames and closes > 16384 byte frames with 1009 (AC-8)', async () => {
    const handle = await boot('payload-cap');
    const alice = signIn(handle, 'alice', 'alice@example.com', 'Alice');
    const team = handle.authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: alice.sessionId,
      name: 'Studio',
      maxTeams: 5,
    });
    const board = await handle.store.createBoard({
      name: 'Home',
      workspaceId: team.workspace.id,
    });

    const aliceSock = await connectWs(handle.port, alice.cookieHeader);
    sendPresence(aliceSock.ws, board.id, 'art-ok');
    await waitForPresence(
      aliceSock.messages,
      board.id,
      (message) =>
        message.users.find((user) => user.userId === alice.user.id)?.editingArtboardId === 'art-ok',
    );

    const midFrame = JSON.stringify({
      type: 'presence:update',
      boardId: board.id,
      editingArtboardId: 'x'.repeat(1100),
    });
    const midBytes = Buffer.byteLength(midFrame);
    expect(midBytes).toBeGreaterThan(1024);
    expect(midBytes).toBeLessThanOrEqual(16 * 1024);
    aliceSock.ws.send(midFrame);
    await settle();
    expect(aliceSock.ws.readyState).toBe(WebSocket.OPEN);
    expect(
      latestPresence(aliceSock.messages, board.id)?.users.find(
        (user) => user.userId === alice.user.id,
      )?.editingArtboardId,
    ).toBe('art-ok');

    const oversizedFrame = JSON.stringify({
      type: 'presence:update',
      boardId: board.id,
      editingArtboardId: 'x'.repeat(20 * 1024),
    });
    expect(Buffer.byteLength(oversizedFrame)).toBeGreaterThan(16 * 1024);
    aliceSock.ws.send(oversizedFrame);
    expect(await aliceSock.closePromise).toBe(1009);
  });
});

function aliceHeaders(session: CloudTestSession): Record<string, string> {
  return { ...session.headers, 'Content-Type': 'application/json' };
}
