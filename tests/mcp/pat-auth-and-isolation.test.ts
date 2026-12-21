import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveBridgeToken } from '../../src/mcp/stdio-bridge.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import { CLOUD_TEST_OAUTH_ENV } from '../helpers/cloud-auth.js';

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

async function getUnusedPort(): Promise<number> {
  return await new Promise((resolvePort, rejectPort) => {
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
  const firstText = content.find((c) => c.type === 'text')?.text;
  if (!firstText) {
    throw new Error(`Expected text tool content, got: ${JSON.stringify(result)}`);
  }
  return JSON.parse(firstText) as T;
}

async function createAuthedMcpClient(
  port: number,
  hostHeader: string,
  patToken: string,
): Promise<Client> {
  const client = new Client({ name: 'pat-test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: {
      headers: {
        Host: hostHeader,
        Authorization: `Bearer ${patToken}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

let tempDir = '';
const handles: CanvasServerHandle[] = [];
const clients: Client[] = [];
const bridgeScript = resolve(process.cwd(), 'src/mcp/stdio-bridge.ts');

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-pat-mcp-'));
});

afterEach(async () => {
  while (clients.length > 0) {
    const c = clients.pop();
    if (c) {
      await c.close().catch(() => {});
    }
  }
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) {
      await h.close();
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe('PAT Lifecycle, Authenticated /mcp & Cross-Tenant MCP Isolation (AC-5)', () => {
  it('returns 404 on /api/auth/tokens in local mode', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(handle);
    const host = `127.0.0.1:${handle.port}`;
    const origin = `http://${host}`;

    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/api/auth/tokens',
          headers: { Host: host },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'POST',
          path: '/api/auth/tokens',
          headers: { Host: host, Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: 'Local' }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'DELETE',
          path: '/api/auth/tokens/tok-1',
          headers: { Host: host, Origin: origin },
        })
      ).status,
    ).toBe(404);
  });

  it('manages PATs over REST, enforces Bearer auth on POST /mcp, and isolates all 12 tools & prompts', async () => {
    const port = await getUnusedPort();
    const handle = await startCanvasServer({
      port,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_TRUSTED_ORIGINS: `http://127.0.0.1:${port}`,
        ...CLOUD_TEST_OAUTH_ENV,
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

    // Unauthenticated /api/auth/tokens -> 401
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/api/auth/tokens',
          headers: baseHeaders,
        })
      ).status,
    ).toBe(401);

    // User A creates PAT
    const createPatA = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: headersA,
      body: JSON.stringify({ label: 'Antigravity' }),
    });
    expect(createPatA.status).toBe(201);
    const patAJson = JSON.parse(createPatA.body) as {
      token: string;
      summary: { id: string; label: string; prefix: string; lastUsedAt: string | null };
    };
    expect(patAJson.token.startsWith('oc_pat_')).toBe(true);
    expect(patAJson.summary.label).toBe('Antigravity');
    expect(patAJson.summary.lastUsedAt).toBeNull();

    // User A lists PATs (no plaintext secret)
    const listPatA = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/tokens',
      headers: headersA,
    });
    expect(listPatA.status).toBe(200);
    expect(listPatA.body).not.toContain(patAJson.token);
    expect(JSON.parse(listPatA.body).tokens).toHaveLength(1);

    // User B cannot use PAT on /api/auth/tokens, nor revoke User A's PAT
    expect(
      (
        await rawRequest(handle.port, {
          method: 'GET',
          path: '/api/auth/tokens',
          headers: { ...baseHeaders, Authorization: `Bearer ${patAJson.token}` },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await rawRequest(handle.port, {
          method: 'DELETE',
          path: `/api/auth/tokens/${patAJson.summary.id}`,
          headers: headersB,
        })
      ).status,
    ).toBe(404);

    // User B creates own PAT
    const createPatB = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/auth/tokens',
      headers: headersB,
      body: JSON.stringify({ label: 'Cursor B' }),
    });
    expect(createPatB.status).toBe(201);
    const patBToken = JSON.parse(createPatB.body).token as string;

    // POST /mcp rejects missing, invalid, and cookie-only requests with 401
    for (const badHeaders of [
      { ...baseHeaders, 'Content-Type': 'application/json' },
      {
        ...baseHeaders,
        Authorization: 'Bearer oc_pat_invalid',
        'Content-Type': 'application/json',
      },
      {
        ...baseHeaders,
        Cookie: `oc_session=${sessionA.token}`,
        'Content-Type': 'application/json',
      },
    ]) {
      const res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/mcp',
        headers: badHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      expect(res.status).toBe(401);
    }

    // Populate User A's board graph
    const boardA = await handle.store.createBoard({
      name: 'Board A',
      workspaceId: userA.workspace.id,
    });
    const [pageA1] = await handle.store.listBoardPages(boardA.id);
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
      body: 'Fix A',
    });
    const flowA = await handle.store.createFlow({
      boardId: boardA.id,
      fromArtboardId: artA1.id,
      toArtboardId: artA2.id,
      label: 'Flow A',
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

    // Populate User B's board + open comment to test atomic resolve_feedback isolation
    const boardB = await handle.store.createBoard({
      name: 'Board B',
      workspaceId: userB.workspace.id,
    });
    const artB = await handle.store.createArtboard({
      boardId: boardB.id,
      title: 'Art B',
      html: '<main>B</main>',
    });
    const commentB = await handle.store.createComment({
      artboardId: artB.id,
      selector: 'main',
      elementSnippet: 'B',
      xPct: 10,
      yPct: 10,
      body: 'Fix B',
    });

    const clientA = await createAuthedMcpClient(handle.port, 'app.example.com', patAJson.token);
    clients.push(clientA);
    const clientB = await createAuthedMcpClient(handle.port, 'app.example.com', patBToken);
    clients.push(clientB);

    // list_boards is scoped to each PAT's workspace
    const listARes = parseToolJson<{ boards: Array<{ id: string }> }>(
      await clientA.callTool({ name: 'boards', arguments: { action: 'list' } }),
    );
    expect(listARes.boards.map((b) => b.id)).toEqual([boardA.id]);

    // lastUsedAt updated on PAT A
    const listPatAAfter = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/auth/tokens',
      headers: headersA,
    });
    expect(JSON.parse(listPatAAfter.body).tokens[0].lastUsedAt).not.toBeNull();

    // User B targeting User A's primary & secondary IDs via MCP tools -> all NOT_FOUND
    const crossCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [
      { name: 'boards', arguments: { action: 'update', boardId: boardA.id, name: 'Hijack' } },
      {
        name: 'boards',
        arguments: { action: 'update', boardId: boardB.id, decidedArtboardId: artA1.id },
      },
      { name: 'design_system', arguments: { action: 'get', boardId: boardA.id } },
      { name: 'boards', arguments: { action: 'get', boardId: boardA.id } },
      { name: 'get_artboard', arguments: { artboardId: artA1.id } },
      {
        name: 'create_artboards',
        arguments: { boardId: boardA.id, screens: [{ title: 'Hijack', html: '<p>X</p>' }] },
      },
      {
        name: 'create_artboards',
        arguments: {
          boardId: boardB.id,
          screens: [{ title: 'CloneLeak', cloneFromArtboardId: artA1.id }],
        },
      },
      { name: 'update_artboard', arguments: { artboardId: artA1.id, title: 'Hijack' } },
      { name: 'delete_artboard', arguments: { artboardId: artA1.id } },
      {
        name: 'inspect_artboard',
        arguments: { artboardId: artA1.id, includeScreenshot: false, domAudit: false },
      },
      { name: 'board_feedback', arguments: { action: 'get', boardId: boardA.id } },
      {
        name: 'board_feedback',
        arguments: { action: 'get', boardId: boardB.id, artboardId: artA1.id },
      },
      {
        name: 'board_feedback',
        arguments: {
          action: 'resolve',
          boardId: boardB.id,
          commentIds: [commentB.id, commentA.id],
        },
      },
      {
        name: 'board_feedback',
        arguments: { action: 'resolve', boardId: boardA.id, commentIds: [commentB.id] },
      },
      { name: 'board_references', arguments: { action: 'list', boardId: boardA.id } },
      { name: 'board_references', arguments: { action: 'get', referenceId: refA.id } },
      { name: 'export_handoff', arguments: { boardId: boardA.id } },
      {
        name: 'export_handoff',
        arguments: { boardId: boardB.id, artboardIds: [artA1.id] },
      },
      { name: 'manage_flows', arguments: { action: 'list', boardId: boardA.id } },
      {
        name: 'manage_flows',
        arguments: {
          action: 'create',
          boardId: boardB.id,
          fromArtboardId: artB.id,
          toArtboardId: artA1.id,
        },
      },
      {
        name: 'manage_flows',
        arguments: { action: 'update', flowId: flowA.id, label: 'Hijack' },
      },
      { name: 'manage_flows', arguments: { action: 'delete', flowId: flowA.id } },
      {
        name: 'organize_board',
        arguments: { action: 'create_page', boardId: boardA.id, name: 'Hijack' },
      },
      {
        name: 'organize_board',
        arguments: { action: 'update_page', boardId: boardB.id, pageId: pageA1!.id, name: 'Leak' },
      },
      {
        name: 'organize_board',
        arguments: {
          action: 'organize',
          boardId: boardB.id,
          sections: [{ title: 'Leak', artboardIds: [artA1.id] }],
        },
      },
    ];

    for (const call of crossCalls) {
      const res = await clientB.callTool(call);
      expect(res.isError, `${call.name} should fail`).toBe(true);
      expect(parseToolJson<{ code: string }>(res).code, `${call.name} code`).toBe('NOT_FOUND');
    }

    // Verify commentB was NOT resolved by the atomic mixed resolve_feedback call
    const commentsB = await handle.store.listComments(boardB.id);
    expect(commentsB.find((c) => c.id === commentB.id)?.status).toBe('open');

    // Cross-workspace prompt calls fail
    await expect(
      clientB.getPrompt({ name: 'design_brief', arguments: { boardId: boardA.id } }),
    ).rejects.toThrow();
    await expect(
      clientB.getPrompt({ name: 'review_artboard', arguments: { artboardId: artA1.id } }),
    ).rejects.toThrow();

    // Revoking PAT A immediately blocks /mcp
    const revokeA = await rawRequest(handle.port, {
      method: 'DELETE',
      path: `/api/auth/tokens/${patAJson.summary.id}`,
      headers: headersA,
    });
    expect(revokeA.status).toBe(200);

    const afterRevokeRes = await rawRequest(handle.port, {
      method: 'POST',
      path: '/mcp',
      headers: {
        ...baseHeaders,
        Authorization: `Bearer ${patAJson.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(afterRevokeRes.status).toBe(401);
  });

  it('forwards --token and OPEN_CANVAS_TOKEN from stdio-bridge.ts to cloud /mcp', async () => {
    expect(resolveBridgeToken(['--token', 'oc_pat_cli'], { OPEN_CANVAS_TOKEN: 'oc_pat_env' })).toBe(
      'oc_pat_cli',
    );
    expect(resolveBridgeToken(['--token=oc_pat_eq'], {})).toBe('oc_pat_eq');
    expect(resolveBridgeToken([], { OPEN_CANVAS_TOKEN: 'oc_pat_env' })).toBe('oc_pat_env');
    expect(resolveBridgeToken([], {})).toBeUndefined();

    const port = await getUnusedPort();
    const handle = await startCanvasServer({
      port,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'bridge-cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: `http://127.0.0.1:${port}`,
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const user = handle.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-bridge',
      email: 'bridge@example.com',
      emailVerified: true,
      name: 'Bridge User',
      avatarUrl: null,
    });
    const pat = handle.authStore.createPersonalAccessToken({
      userId: user.user.id,
      workspaceId: user.workspace.id,
      label: 'Bridge PAT',
      maxTokens: 20,
    });
    const board = await handle.store.createBoard({
      name: 'Bridge Cloud Board',
      workspaceId: user.workspace.id,
    });

    const bridgeClient = new Client({ name: 'stdio-pat-test', version: '1.0.0' });
    clients.push(bridgeClient);
    const transport = new StdioClientTransport({
      command: 'node',
      args: [
        '--import',
        'tsx',
        bridgeScript,
        '--url',
        `http://127.0.0.1:${port}/mcp`,
        '--token',
        pat.token,
      ],
    });
    await bridgeClient.connect(transport);
    const listRes = parseToolJson<{ boards: Array<{ id: string }> }>(
      await bridgeClient.callTool({ name: 'boards', arguments: { action: 'list' } }),
    );
    expect(listRes.boards.map((b) => b.id)).toEqual([board.id]);
  });
});
