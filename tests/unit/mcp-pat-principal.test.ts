import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authenticateMcpRequest } from '../../src/server/auth-middleware.js';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import type { WorkspaceRole } from '../../src/shared/types.js';

const CLOUD_ENV = {
  OPEN_CANVAS_MODE: 'cloud',
  OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
  OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-id',
  OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-secret',
  OPEN_CANVAS_PRO_EMAILS: 'alice@example.com',
} as const;

let tempDir = '';
let authStore: SqliteAuthStore;

function signIn(providerUserId: string, email: string, name: string) {
  return authStore.upsertOAuthUser({
    provider: 'github',
    providerUserId,
    email,
    emailVerified: true,
    name,
    avatarUrl: null,
  });
}

function patRequest(token: string): Request {
  return new Request('https://app.example.com/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'oc-mcp-pat-principal-'));
  authStore = new SqliteAuthStore(join(tempDir, 'canvas.db'));
});

afterEach(() => {
  authStore.close();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('MCP PAT principal role', () => {
  it('sources workspaceRole from live team membership instead of hardcoding owner', () => {
    const runtimeConfig = parseRuntimeConfig(CLOUD_ENV);
    const alice = signIn('gh-alice', 'alice@example.com', 'Alice');
    const bob = signIn('gh-bob', 'bob@example.com', 'Bob');
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, runtimeConfig.plans.proEmails);
    const aliceSession = authStore.createSession({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
    });
    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: aliceSession.session.id,
      name: 'Studio',
      maxTeams: 5,
    });
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: bob.user.id,
      role: 'editor',
    });

    const roleFor = (token: string): WorkspaceRole | undefined => {
      const result = authenticateMcpRequest(patRequest(token), runtimeConfig, authStore);
      expect(result.ok).toBe(true);
      return result.ok ? result.principal.workspaceRole : undefined;
    };

    // A PAT minted by an `editor` must never present as `owner`.
    const bobPat = authStore.createPersonalAccessToken({
      userId: bob.user.id,
      workspaceId: team.workspace.id,
      label: 'bob-agent',
      maxTokens: 20,
    });
    expect(roleFor(bobPat.token)).toBe('editor');

    const alicePat = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: team.workspace.id,
      label: 'alice-agent',
      maxTokens: 20,
    });
    expect(roleFor(alicePat.token)).toBe('owner');

    // Personal workspaces have no membership rows; their PATs stay `owner`.
    const personalPat = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
      label: 'personal-agent',
      maxTokens: 20,
    });
    expect(roleFor(personalPat.token)).toBe('owner');
  });
});
