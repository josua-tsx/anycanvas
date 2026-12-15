import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV } from '../helpers/cloud-auth.js';

const HOST = 'app.example.com';

function getUnusedPort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        rejectPort(new Error('Could not determine ephemeral port'));
        return;
      }
      const port = addr.port;
      srv.close((err) => {
        if (err) rejectPort(err);
        else resolvePort(port);
      });
    });
  });
}

function parseToolJson<T>(result: Awaited<ReturnType<Client['callTool']>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content.find((item) => item.type === 'text')?.text;
  if (!text) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(text) as T;
}

function mcpPost(port: number, token: string): Promise<number> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path: '/mcp',
        method: 'POST',
        headers: {
          Host: HOST,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Content-Length': String(Buffer.byteLength(body)),
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function connect(port: number, token: string): Promise<Client> {
  const client = new Client({ name: 'team-pat-mcp', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: {
      headers: {
        Host: HOST,
        Authorization: `Bearer ${token}`,
        Connection: 'close',
      },
    },
  });
  await client.connect(transport);
  return client;
}

describe('team PAT MCP auth', () => {
  const handles: CanvasServerHandle[] = [];
  const clients: Client[] = [];
  let tempDir = '';

  afterEach(async () => {
    while (clients.length > 0) {
      await clients
        .pop()
        ?.close()
        .catch(() => {});
    }
    while (handles.length > 0) {
      await handles.pop()?.close();
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('uses the team plan, then rejects MCP after demotion, removal, or team deletion', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-pat-mcp-'));
    const port = await getUnusedPort();
    const handle = await startCanvasServer({
      port,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'canvas.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: `https://${HOST}`,
        OPEN_CANVAS_TRUSTED_ORIGINS: `http://127.0.0.1:${port}`,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const alice = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'alice',
      email: 'alice@example.com',
      emailVerified: true,
      name: 'Alice',
      avatarUrl: null,
    });
    const bob = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'bob',
      email: 'bob@example.com',
      emailVerified: true,
      name: 'Bob',
      avatarUrl: null,
    });
    const carol = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'carol',
      email: 'carol@example.com',
      emailVerified: true,
      name: 'Carol',
      avatarUrl: null,
    });
    handle.authStore.reconcileOwnerWorkspacePlans(
      alice.user.id,
      handle.runtimeConfig.plans.proEmails,
    );
    const session = handle.authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const team = handle.authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: session.session.id,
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
      role: 'editor',
    });

    const bobPat = handle.authStore.createPersonalAccessToken({
      userId: bob.user.id,
      workspaceId: team.workspace.id,
      label: 'Bob',
      maxTokens: 20,
    });
    const carolPat = handle.authStore.createPersonalAccessToken({
      userId: carol.user.id,
      workspaceId: team.workspace.id,
      label: 'Carol',
      maxTokens: 20,
    });
    const alicePat = handle.authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: team.workspace.id,
      label: 'Alice',
      maxTokens: 20,
    });

    const bobClient = await connect(handle.port, bobPat.token);
    clients.push(bobClient);
    for (let index = 1; index <= 4; index += 1) {
      const created = parseToolJson<{ board: { id: string } }>(
        await bobClient.callTool({
          name: 'boards',
          arguments: { action: 'create', name: `Board ${index}` },
        }),
      );
      expect(created.board.id).toBeTruthy();
    }

    handle.authStore.reconcileOwnerWorkspacePlans(alice.user.id, new Set());
    const overFree = await bobClient.callTool({
      name: 'boards',
      arguments: { action: 'create', name: 'Over the free cap' },
    });
    expect(overFree.isError).toBe(true);
    expect(parseToolJson<{ code: string }>(overFree).code).toBe('QUOTA_EXCEEDED');

    handle.authStore.updateWorkspaceMemberRole({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
      targetUserId: bob.user.id,
      role: 'viewer',
    });
    expect(await mcpPost(handle.port, bobPat.token)).toBe(401);

    const carolClient = await connect(handle.port, carolPat.token);
    clients.push(carolClient);
    await carolClient.close();
    handle.authStore.removeWorkspaceMember({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
      targetUserId: carol.user.id,
    });
    expect(await mcpPost(handle.port, carolPat.token)).toBe(401);

    const aliceClient = await connect(handle.port, alicePat.token);
    clients.push(aliceClient);
    await aliceClient.close();
    handle.authStore.deleteTeamWorkspace({
      workspaceId: team.workspace.id,
      actorUserId: alice.user.id,
    });
    expect(await mcpPost(handle.port, alicePat.token)).toBe(401);
  });
});
