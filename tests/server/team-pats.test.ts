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
            ? { 'Content-Length': String(Buffer.byteLength(payload)) }
            : {}),
        },
      },
      (res) => {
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
  return { ...session.headers, Host: HOST, Origin: ORIGIN, 'Content-Type': 'application/json' };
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

interface TokenSummary {
  id: string;
  label: string;
  createdByUserId?: string;
  createdByName?: string;
}

describe('team personal access token routes', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-pat-http-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()?.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('lets the owner manage every team token and keeps a viewer out', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'pats.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
        OPEN_CANVAS_PRO_MAX_PATS: '2',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const alice = signIn(handle, 'alice', 'alice@example.com', 'Alice');
    const bob = signIn(handle, 'bob', 'bob@example.com', 'Bob');
    const carol = signIn(handle, 'carol', 'carol@example.com', 'Carol');
    const created = await requestJson(handle.port, 'POST', '/api/workspaces', headers(alice), {
      name: 'Studio',
    });
    expect(created.status).toBe(201);
    const teamId = String((created.json.workspace as { id: string }).id);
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

    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      const denied = await requestJson(
        handle.port,
        method,
        method === 'DELETE' ? '/api/auth/tokens/missing' : '/api/auth/tokens',
        headers(carol),
        method === 'POST' ? { label: 'Nope' } : undefined,
      );
      expect(denied.status).toBe(403);
      expect(denied.json.code).toBe('FORBIDDEN');
    }

    const ownerToken = await requestJson(handle.port, 'POST', '/api/auth/tokens', headers(alice), {
      label: 'Owner Agent',
    });
    expect(ownerToken.status).toBe(201);
    const editorToken = await requestJson(handle.port, 'POST', '/api/auth/tokens', headers(bob), {
      label: 'Editor Agent',
    });
    expect(editorToken.status).toBe(201);
    const overCap = await requestJson(handle.port, 'POST', '/api/auth/tokens', headers(bob), {
      label: 'One more',
    });
    expect(overCap.status).toBe(403);
    expect(overCap.json.code).toBe('QUOTA_EXCEEDED');

    const editorList = await requestJson(handle.port, 'GET', '/api/auth/tokens', headers(bob));
    const editorTokens = editorList.json.tokens as TokenSummary[];
    expect(editorTokens.map((token) => token.label)).toEqual(['Editor Agent']);

    const ownerList = await requestJson(handle.port, 'GET', '/api/auth/tokens', headers(alice));
    const ownerTokens = ownerList.json.tokens as TokenSummary[];
    expect(ownerTokens.map((token) => token.label).sort()).toEqual(['Editor Agent', 'Owner Agent']);
    expect(ownerTokens.find((token) => token.label === 'Owner Agent')).toMatchObject({
      createdByUserId: alice.user.id,
      createdByName: 'Alice',
    });
    expect(ownerTokens.find((token) => token.label === 'Editor Agent')).toMatchObject({
      createdByUserId: bob.user.id,
      createdByName: 'Bob',
    });

    const ownerSummary = ownerToken.json.summary as TokenSummary;
    const editorSummary = editorToken.json.summary as TokenSummary;
    const editorRevoke = await requestJson(
      handle.port,
      'DELETE',
      `/api/auth/tokens/${ownerSummary.id}`,
      headers(bob),
    );
    expect(editorRevoke.status).toBe(404);
    const ownerRevoke = await requestJson(
      handle.port,
      'DELETE',
      `/api/auth/tokens/${editorSummary.id}`,
      headers(alice),
    );
    expect(ownerRevoke.status).toBe(200);
    expect(ownerRevoke.json.revoked).toBe(true);

    const backHome = await requestJson(
      handle.port,
      'POST',
      `/api/workspaces/${bob.workspace.id}/switch`,
      headers(bob),
      {},
    );
    expect(backHome.status).toBe(200);
    const personalToken = await requestJson(handle.port, 'POST', '/api/auth/tokens', headers(bob), {
      label: 'Personal Agent',
    });
    expect(personalToken.status).toBe(201);
    const teamAfter = await requestJson(handle.port, 'GET', '/api/auth/tokens', headers(alice));
    expect((teamAfter.json.tokens as TokenSummary[]).map((token) => token.label)).toEqual([
      'Owner Agent',
    ]);
  });
});
