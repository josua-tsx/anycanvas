import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { SESSION_COOKIE_NAME } from '../../src/server/oauth.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import { createCanvasApp } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import type { AdminTeamUser } from '../../src/shared/types.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOUD_ORIGIN = 'https://app.anycanvas.cloud';

function cookieHeader(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function makeCloudConfig(overrides: Record<string, string> = {}) {
  return parseRuntimeConfig({
    OPEN_CANVAS_MODE: 'cloud',
    OPEN_CANVAS_PUBLIC_URL: CLOUD_ORIGIN,
    OPEN_CANVAS_GITHUB_CLIENT_ID: 'gh-test-id',
    OPEN_CANVAS_GITHUB_CLIENT_SECRET: 'gh-test-secret',
    OPEN_CANVAS_ADMIN_EMAILS: 'admin@anycanvas.cloud',
    OPEN_CANVAS_PRO_EMAILS: 'envpro@anycanvas.cloud,unregistered@anycanvas.cloud',
    ...overrides,
  });
}

function createUser(
  authStore: SqliteAuthStore,
  opts: {
    providerUserId: string;
    email: string | null;
    emailVerified?: boolean;
    name: string;
    provider?: 'github' | 'google';
  },
) {
  const upserted = authStore.upsertOAuthUser({
    provider: opts.provider ?? 'github',
    providerUserId: opts.providerUserId,
    email: opts.email,
    emailVerified: opts.emailVerified ?? Boolean(opts.email),
    name: opts.name,
    avatarUrl: null,
  });
  const session = authStore.createSession({
    userId: upserted.user.id,
    workspaceId: upserted.workspace.id,
  });
  return { ...upserted, session };
}

function getWorkspacePlan(authStore: SqliteAuthStore, workspaceId: string): string {
  const row = authStore
    .getDatabase()
    .prepare('SELECT plan FROM workspaces WHERE id = ?')
    .get(workspaceId) as { plan: string } | undefined;
  return row?.plan ?? 'missing';
}

describe('Admin Team Access API & stealth gating (Slice 2)', () => {
  let tempDir: string;
  let clientDir: string;
  let nowMs: number;
  let store: SqliteCanvasStore;
  let authStore: SqliteAuthStore;
  let app: ReturnType<typeof createCanvasApp>;
  let runtimeConfig: ReturnType<typeof makeCloudConfig>;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-team-admin-'));
    clientDir = join(tempDir, 'client');
    mkdirSync(clientDir, { recursive: true });
    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>SPA</body></html>');
    const dbPath = join(tempDir, 'canvas.db');
    nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    store = new SqliteCanvasStore(dbPath);
    authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    runtimeConfig = makeCloudConfig();
    app = createCanvasApp({
      store,
      authStore,
      runtimeConfig,
      clientDir,
    });
  });

  afterEach(() => {
    authStore.close();
    store.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function req(
    path: string,
    opts: {
      method?: string;
      token?: string;
      bodyJson?: unknown;
    } = {},
  ) {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = {
      host: new URL(CLOUD_ORIGIN).host,
    };
    if (opts.token) {
      headers.cookie = cookieHeader(opts.token);
    }
    if (method !== 'GET' && method !== 'HEAD') {
      headers.origin = CLOUD_ORIGIN;
    }
    let body: string | undefined;
    if (opts.bodyJson !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(opts.bodyJson);
    }
    return app.request(`${CLOUD_ORIGIN}${path}`, { method, headers, body });
  }

  it('enforces stealth 404/401 gating across /admin, /api/admin/users/*, and removed /api/admin/payments*', async () => {
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });
    const regular = createUser(authStore, {
      providerUserId: 'gh-regular',
      email: 'regular@example.com',
      name: 'Regular',
    });
    const guest = authStore.createGuestWorkspace({ ttlHours: null });
    const pat = authStore.createPersonalAccessToken({
      userId: admin.user.id,
      workspaceId: admin.workspace.id,
      label: 'pat-admin',
      maxTokens: 20,
    });

    const snapshot = async (res: Response) => ({
      status: res.status,
      contentType: res.headers.get('content-type'),
      body: await res.text(),
    });

    // Unauthenticated & PAT -> identical 401
    const unauthUnknown = await snapshot(await req('/api/does-not-exist'));
    expect(unauthUnknown.status).toBe(401);
    expect(await snapshot(await req('/api/admin/users/team'))).toEqual(unauthUnknown);
    expect(
      await snapshot(await req('/api/admin/users/plan', { method: 'POST', bodyJson: {} })),
    ).toEqual(unauthUnknown);

    const patHeaders = {
      host: new URL(CLOUD_ORIGIN).host,
      authorization: `Bearer ${pat.token}`,
    };
    const patUnknown = await snapshot(
      await app.request(`${CLOUD_ORIGIN}/api/does-not-exist`, { headers: patHeaders }),
    );
    expect(patUnknown.status).toBe(401);
    expect(
      await snapshot(
        await app.request(`${CLOUD_ORIGIN}/api/admin/users/team`, { headers: patHeaders }),
      ),
    ).toEqual(patUnknown);

    // Guest & regular user -> byte-for-byte Hono 404 parity
    const guestUnknown = await snapshot(
      await req('/api/does-not-exist', { token: guest.sessionToken }),
    );
    expect(guestUnknown).toEqual({
      status: 404,
      contentType: 'text/plain; charset=UTF-8',
      body: '404 Not Found',
    });
    expect(
      await snapshot(await req('/api/admin/users/team', { token: guest.sessionToken })),
    ).toEqual(guestUnknown);
    expect(
      await snapshot(await req('/api/admin/users/team', { token: regular.session.token })),
    ).toEqual(guestUnknown);
    expect(
      await snapshot(
        await req('/api/admin/users/plan', {
          method: 'POST',
          token: regular.session.token,
          bodyJson: { email: 'regular@example.com', action: 'grant' },
        }),
      ),
    ).toEqual(guestUnknown);

    // Removed /api/admin/payments* return 404 even for verified admins
    expect(
      await snapshot(await req('/api/admin/payments', { token: admin.session.token })),
    ).toEqual(guestUnknown);
    expect(
      await snapshot(
        await req('/api/admin/payments/abc/approve', {
          method: 'POST',
          token: admin.session.token,
        }),
      ),
    ).toEqual(guestUnknown);
    expect(
      await snapshot(
        await req('/api/admin/payments/abc/reject', {
          method: 'POST',
          token: admin.session.token,
          bodyJson: { reason: 'removed' },
        }),
      ),
    ).toEqual(guestUnknown);

    // Removed /api/billing/* return 401 unauthenticated and 404 authenticated (AC-3)
    expect(await snapshot(await req('/api/billing/status'))).toEqual(unauthUnknown);
    expect(
      await snapshot(await req('/api/billing/status', { token: regular.session.token })),
    ).toEqual(guestUnknown);
    expect(
      await snapshot(
        await req('/api/billing/submissions', {
          method: 'POST',
          token: regular.session.token,
          bodyJson: {},
        }),
      ),
    ).toEqual(guestUnknown);
    expect(
      await snapshot(
        await req('/api/billing/submissions/abc/receipt', { token: admin.session.token }),
      ),
    ).toEqual(guestUnknown);

    // /api/auth/me omits latestPaymentSubmission and exposes reconciled personalPlan (AC-2, AC-3)
    const meRes = await req('/api/auth/me', { token: regular.session.token });
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as Record<string, unknown>;
    expect('latestPaymentSubmission' in meJson).toBe(false);
    expect(meJson.personalPlan).toBe('free');

    // Free user switched into teammate's Team workspace still sees personalPlan='free'
    const envOwner = createUser(authStore, {
      providerUserId: 'gh-team-owner-me',
      email: 'envpro@anycanvas.cloud',
      name: 'Env Owner',
    });
    authStore.reconcileOwnerWorkspacePlans(envOwner.user.id, runtimeConfig.plans.proEmails);
    const teamWs = authStore.createTeamWorkspace({
      userId: envOwner.user.id,
      sessionId: envOwner.session.session.id,
      name: 'Env Team',
      maxTeams: 5,
    });
    authStore.addWorkspaceMember({
      workspaceId: teamWs.workspace.id,
      userId: regular.user.id,
      role: 'editor',
    });
    authStore.switchSessionWorkspace({
      sessionId: regular.session.session.id,
      userId: regular.user.id,
      workspaceId: teamWs.workspace.id,
    });
    const teamMeRes = await req('/api/auth/me', { token: regular.session.token });
    expect(teamMeRes.status).toBe(200);
    const teamMeJson = (await teamMeRes.json()) as {
      workspace: { kind: string; plan: string };
      personalPlan: string;
    };
    expect(teamMeJson.workspace.kind).toBe('team');
    expect(teamMeJson.workspace.plan).toBe('pro');
    expect(teamMeJson.personalPlan).toBe('free');

    // /api/runtime omits Maya QR URLs and PHP prices (AC-3)
    const runtimeRes = await req('/api/runtime');
    expect(runtimeRes.status).toBe(200);
    const runtimeText = await runtimeRes.text();
    expect(runtimeText).not.toMatch(/mayaQrUrl|maya-qr|499|pricePhp/i);

    // /admin HTML stealth gating
    for (const path of ['/admin', '/does-not-exist', '/index.html/', '/INDEX.HTML']) {
      expect((await req(path)).status).toBe(404);
      expect((await req(path, { token: guest.sessionToken })).status).toBe(404);
      expect((await req(path, { token: regular.session.token })).status).toBe(404);
    }
    const adminHtml = await req('/admin', { token: admin.session.token });
    expect(adminHtml.status).toBe(200);
    expect(adminHtml.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive');
    expect(adminHtml.headers.get('cache-control')).toBe('private, no-store');

    // Local mode -> 404 on all admin routes
    const localOrigin = 'http://127.0.0.1:4321';
    const localApp = createCanvasApp({
      store,
      runtimeConfig: parseRuntimeConfig({ OPEN_CANVAS_MODE: 'local' }),
      clientDir,
    });
    const localUnknown = await snapshot(
      await localApp.request(`${localOrigin}/api/does-not-exist`, {
        headers: { host: '127.0.0.1:4321' },
      }),
    );
    expect(
      await snapshot(
        await localApp.request(`${localOrigin}/api/admin/users/team`, {
          headers: { host: '127.0.0.1:4321' },
        }),
      ),
    ).toEqual(localUnknown);
    expect(
      await snapshot(
        await localApp.request(`${localOrigin}/api/admin/users/plan`, {
          method: 'POST',
          headers: { host: '127.0.0.1:4321', origin: localOrigin },
        }),
      ),
    ).toEqual(localUnknown);
  });

  it('lists active Team users deduplicated with precedence env_allowlist > admin_grant > legacy_timed, multi-email matching, and unregistered env emails', async () => {
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin-list',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });

    // User A: env allowlisted via secondary linked oauth_accounts email, ALSO has admin_grant and legacy expiry -> env_allowlist wins
    const envViaOauth = createUser(authStore, {
      providerUserId: 'gh-env-multi',
      email: 'primary@studio.dev',
      name: 'Env Multi',
    });
    authStore
      .getDatabase()
      .prepare(
        `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, email, email_verified, created_at)
         VALUES ('oa-env-multi-g', ?, 'google', 'g-env-multi', 'envpro@anycanvas.cloud', 1, ?)`,
      )
      .run(envViaOauth.user.id, new Date(nowMs).toISOString());
    authStore
      .getDatabase()
      .prepare('UPDATE users SET pro_source = ?, pro_expires_at = NULL WHERE id = ?')
      .run('admin_grant', envViaOauth.user.id);

    // User B: permanent admin_grant
    const permanent = createUser(authStore, {
      providerUserId: 'gh-perm',
      email: 'perm@studio.dev',
      name: 'Permanent User',
    });
    authStore
      .getDatabase()
      .prepare('UPDATE users SET pro_source = ?, pro_expires_at = NULL WHERE id = ?')
      .run('admin_grant', permanent.user.id);

    // User C: legacy timed active (future pro_expires_at)
    const legacyActive = createUser(authStore, {
      providerUserId: 'gh-legacy-active',
      email: 'legacy@studio.dev',
      name: 'Legacy Active',
    });
    const legacyExpiry = new Date(nowMs + 15 * DAY_MS).toISOString();
    authStore
      .getDatabase()
      .prepare('UPDATE users SET pro_source = ?, pro_expires_at = ? WHERE id = ?')
      .run('manual_payment', legacyExpiry, legacyActive.user.id);

    // User D: legacy timed expired (past pro_expires_at) -> MUST be excluded
    const legacyExpired = createUser(authStore, {
      providerUserId: 'gh-legacy-expired',
      email: 'expired@studio.dev',
      name: 'Legacy Expired',
    });
    authStore
      .getDatabase()
      .prepare('UPDATE users SET pro_source = ?, pro_expires_at = ? WHERE id = ?')
      .run('manual_payment', new Date(nowMs - 1000).toISOString(), legacyExpired.user.id);

    // User E: legacy timed active with NO verified linkable email -> email falls back to users.email ?? ''
    const noEmail = createUser(authStore, {
      providerUserId: 'gh-no-email',
      email: null,
      emailVerified: false,
      name: 'No Email Legacy',
    });
    authStore
      .getDatabase()
      .prepare('UPDATE users SET pro_source = ?, pro_expires_at = ? WHERE id = ?')
      .run('manual_payment', legacyExpiry, noEmail.user.id);

    const res = await req('/api/admin/users/team', { token: admin.session.token });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { users: AdminTeamUser[] };

    // Expect: envViaOauth (deduped, env_allowlist), unregistered@anycanvas.cloud (userId: null, env_allowlist), permanent, legacyActive, noEmail
    expect(body.users.find((u) => u.userId === legacyExpired.user.id)).toBeUndefined();

    const envMultiRow = body.users.find((u) => u.userId === envViaOauth.user.id);
    expect(envMultiRow).toEqual({
      userId: envViaOauth.user.id,
      name: 'Env Multi',
      email: 'envpro@anycanvas.cloud',
      source: 'env_allowlist',
      expiresAt: null,
    });
    expect(body.users.filter((u) => u.userId === envViaOauth.user.id)).toHaveLength(1);

    const unregisteredRow = body.users.find((u) => u.email === 'unregistered@anycanvas.cloud');
    expect(unregisteredRow).toEqual({
      userId: null,
      name: 'unregistered@anycanvas.cloud',
      email: 'unregistered@anycanvas.cloud',
      source: 'env_allowlist',
      expiresAt: null,
    });

    const permRow = body.users.find((u) => u.userId === permanent.user.id);
    expect(permRow).toEqual({
      userId: permanent.user.id,
      name: 'Permanent User',
      email: 'perm@studio.dev',
      source: 'admin_grant',
      expiresAt: null,
    });

    const legacyRow = body.users.find((u) => u.userId === legacyActive.user.id);
    expect(legacyRow).toEqual({
      userId: legacyActive.user.id,
      name: 'Legacy Active',
      email: 'legacy@studio.dev',
      source: 'legacy_timed',
      expiresAt: legacyExpiry,
    });

    const noEmailRow = body.users.find((u) => u.userId === noEmail.user.id);
    expect(noEmailRow).toEqual({
      userId: noEmail.user.id,
      name: 'No Email Legacy',
      email: '',
      source: 'legacy_timed',
      expiresAt: legacyExpiry,
    });
  });

  it('handles grant, idempotent re-grant, env-allowlist grant no-op, revoke, env-locked 409, and 404 for unknown/unverified emails', async () => {
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin-plan',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });
    const bob = createUser(authStore, {
      providerUserId: 'gh-bob-plan',
      email: 'bob@example.com',
      name: 'Bob',
    });
    createUser(authStore, {
      providerUserId: 'gh-unverified',
      email: 'unverified@example.com',
      emailVerified: false,
      name: 'Unverified',
    });
    const envPro = createUser(authStore, {
      providerUserId: 'gh-envpro-plan',
      email: 'envpro@anycanvas.cloud',
      name: 'EnvPro',
    });

    // Validation errors
    expect(
      (
        await req('/api/admin/users/plan', {
          method: 'POST',
          token: admin.session.token,
          bodyJson: { email: 'bob@example.com', action: 'grant_30d' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req('/api/admin/users/plan', {
          method: 'POST',
          token: admin.session.token,
          bodyJson: { action: 'grant' },
        })
      ).status,
    ).toBe(400);

    // Unknown & unverified -> 404
    expect(
      (
        await req('/api/admin/users/plan', {
          method: 'POST',
          token: admin.session.token,
          bodyJson: { email: 'missing@example.com', action: 'grant' },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req('/api/admin/users/plan', {
          method: 'POST',
          token: admin.session.token,
          bodyJson: { email: 'unverified@example.com', action: 'grant' },
        })
      ).status,
    ).toBe(404);

    // Grant permanent Team
    const grant1 = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'BOB@EXAMPLE.COM', action: 'grant' },
    });
    expect(grant1.status).toBe(200);
    expect(await grant1.json()).toEqual({
      userId: bob.user.id,
      email: 'bob@example.com',
      plan: 'pro',
      source: 'admin_grant',
    });
    expect(getWorkspacePlan(authStore, bob.workspace.id)).toBe('pro');

    const bobDb = authStore
      .getDatabase()
      .prepare('SELECT pro_source, pro_expires_at FROM users WHERE id = ?')
      .get(bob.user.id) as { pro_source: string | null; pro_expires_at: string | null };
    expect(bobDb).toEqual({ pro_source: 'admin_grant', pro_expires_at: null });

    // Create owned team workspace -> automatically upgraded as well on grant
    const team = authStore.createTeamWorkspace({
      userId: bob.user.id,
      sessionId: bob.session.session.id,
      name: 'Bob Team',
      maxTeams: 5,
      proEmails: runtimeConfig.plans.proEmails,
    });
    expect(team.workspace.plan).toBe('pro');

    // Idempotent re-grant
    const grant2 = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'bob@example.com', action: 'grant' },
    });
    expect(grant2.status).toBe(200);
    expect(await grant2.json()).toEqual({
      userId: bob.user.id,
      email: 'bob@example.com',
      plan: 'pro',
      source: 'admin_grant',
    });

    // Env-allowlisted grant is a no-op returning source: 'env_allowlist' without mutating pro_source
    const envGrant = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'envpro@anycanvas.cloud', action: 'grant' },
    });
    expect(envGrant.status).toBe(200);
    expect(await envGrant.json()).toEqual({
      userId: envPro.user.id,
      email: 'envpro@anycanvas.cloud',
      plan: 'pro',
      source: 'env_allowlist',
    });
    const envDb = authStore
      .getDatabase()
      .prepare('SELECT pro_source, pro_expires_at FROM users WHERE id = ?')
      .get(envPro.user.id) as { pro_source: string | null; pro_expires_at: string | null };
    expect(envDb.pro_source).toBeNull();

    // Env-allowlisted revoke -> 409 ENV_PRO_LOCKED
    const locked = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'envpro@anycanvas.cloud', action: 'revoke' },
    });
    expect(locked.status).toBe(409);
    expect(((await locked.json()) as { code: string }).code).toBe('ENV_PRO_LOCKED');

    // Revoke Bob -> non-destructive downgrade of personal + owned team workspaces
    const revoke = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'bob@example.com', action: 'revoke' },
    });
    expect(revoke.status).toBe(200);
    expect(await revoke.json()).toEqual({
      userId: bob.user.id,
      email: 'bob@example.com',
      plan: 'free',
      source: null,
    });
    expect(getWorkspacePlan(authStore, bob.workspace.id)).toBe('free');
    expect(getWorkspacePlan(authStore, team.workspace.id)).toBe('free');

    // Idempotent second revoke
    const revoke2 = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'bob@example.com', action: 'revoke' },
    });
    expect(revoke2.status).toBe(200);
    expect(await revoke2.json()).toEqual({
      userId: bob.user.id,
      email: 'bob@example.com',
      plan: 'free',
      source: null,
    });
  });
});
