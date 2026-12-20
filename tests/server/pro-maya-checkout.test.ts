import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteAuthStore } from '../../src/server/auth-store.js';
import { SESSION_COOKIE_NAME } from '../../src/server/oauth.js';
import { SlidingWindowRateLimiter } from '../../src/server/rate-limit.js';
import { parseRuntimeConfig } from '../../src/server/runtime-config.js';
import { createCanvasApp } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { StoreError } from '../../src/shared/types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const DAY_MS = 24 * 60 * 60 * 1000;

function createUser(
  authStore: SqliteAuthStore,
  opts: { providerUserId: string; email: string; name: string },
) {
  const upserted = authStore.upsertOAuthUser({
    provider: 'github',
    providerUserId: opts.providerUserId,
    email: opts.email,
    emailVerified: true,
    name: opts.name,
    avatarUrl: null,
  });
  const session = authStore.createSession({
    userId: upserted.user.id,
    workspaceId: upserted.workspace.id,
  });
  return { ...upserted, session };
}

function setUserProExpiry(
  authStore: SqliteAuthStore,
  userId: string,
  expiresAt: string | null,
  source: 'manual_payment' | 'admin_grant' | null = 'manual_payment',
) {
  authStore
    .getDatabase()
    .prepare('UPDATE users SET pro_expires_at = ?, pro_source = ? WHERE id = ?')
    .run(expiresAt, source, userId);
}

function getWorkspacePlan(authStore: SqliteAuthStore, workspaceId: string): string {
  const row = authStore
    .getDatabase()
    .prepare('SELECT plan FROM workspaces WHERE id = ?')
    .get(workspaceId) as { plan: string } | undefined;
  return row?.plan ?? 'missing';
}

describe('AC-8: DB-backed Pro expiry, reconciliation, team ownership, and readOnly checks', () => {
  let tempDir: string;
  let nowMs: number;
  let authStore: SqliteAuthStore;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-pro-expiry-'));
    nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    authStore = new SqliteAuthStore(join(tempDir, 'canvas.db'), { now: () => new Date(nowMs) });
  });

  afterEach(() => {
    authStore.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('migrates legacy users table by adding pro_expires_at and pro_source columns', () => {
    const legacyPath = join(tempDir, 'legacy.db');
    const raw = new DatabaseSync(legacyPath);
    raw.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT,
        email_verified INTEGER NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        name_customized INTEGER NOT NULL DEFAULT 0,
        avatar_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    raw.close();

    const migrated = new SqliteAuthStore(legacyPath);
    const cols = migrated.getDatabase().prepare('PRAGMA table_info(users)').all() as Array<{
      name: string;
    }>;
    expect(cols.some((c) => c.name === 'pro_expires_at')).toBe(true);
    expect(cols.some((c) => c.name === 'pro_source')).toBe(true);
    migrated.close();
  });

  it('preserves active DB-backed Pro across restart and re-login even when proEmails is empty, then reverts at expiry', () => {
    const alice = createUser(authStore, {
      providerUserId: 'gh-alice',
      email: 'alice@example.com',
      name: 'Alice',
    });
    const expiresAt = new Date(nowMs + 30 * DAY_MS).toISOString();
    setUserProExpiry(authStore, alice.user.id, expiresAt, 'manual_payment');

    // Empty OPEN_CANVAS_PRO_EMAILS
    const emptyProEmails = new Set<string>();

    // Simulate server restart reconciliation
    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('pro');

    // Simulate re-login reconciliation
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('pro');

    // Verify session and PAT stay pro at day 29
    const pat = authStore.createPersonalAccessToken({
      userId: alice.user.id,
      workspaceId: alice.workspace.id,
      label: 'Agent',
      maxTokens: 20,
    });
    nowMs += 29 * DAY_MS;
    expect(
      authStore.verifySession(alice.session.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('pro');
    expect(
      authStore.verifyPersonalAccessToken(pat.token, { proEmails: emptyProEmails })?.workspacePlan,
    ).toBe('pro');

    // Advance exactly to expiry (day 30) -> reverts to free on read-write reconcile
    nowMs += 1 * DAY_MS;
    authStore.reconcileAllWorkspacePlans(emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('free');
    expect(
      authStore.verifySession(alice.session.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('free');
    expect(
      authStore.verifyPersonalAccessToken(pat.token, { proEmails: emptyProEmails })?.workspacePlan,
    ).toBe('free');
  });

  it('preserves env-allowlisted OPEN_CANVAS_PRO_EMAILS users even when pro_expires_at is in the past', () => {
    const founder = createUser(authStore, {
      providerUserId: 'gh-founder',
      email: 'founder@example.com',
      name: 'Founder',
    });
    const pastExpiry = new Date(nowMs - 5 * DAY_MS).toISOString();
    setUserProExpiry(authStore, founder.user.id, pastExpiry, 'manual_payment');

    const proEmails = new Set(['founder@example.com']);
    authStore.reconcileAllWorkspacePlans(proEmails);
    expect(getWorkspacePlan(authStore, founder.workspace.id)).toBe('pro');

    authStore.reconcileOwnerWorkspacePlans(founder.user.id, proEmails);
    expect(getWorkspacePlan(authStore, founder.workspace.id)).toBe('pro');

    expect(authStore.verifySession(founder.session.token, { proEmails })?.workspace.plan).toBe(
      'pro',
    );
  });

  it('resolves team member session and PAT expiry strictly against workspace.owner_user_id', () => {
    const owner = createUser(authStore, {
      providerUserId: 'gh-owner',
      email: 'owner@example.com',
      name: 'Owner',
    });
    const member = createUser(authStore, {
      providerUserId: 'gh-member',
      email: 'member@example.com',
      name: 'Member',
    });

    const emptyProEmails = new Set<string>();
    const ownerExpiry = new Date(nowMs + 10 * DAY_MS).toISOString();
    setUserProExpiry(authStore, owner.user.id, ownerExpiry, 'manual_payment');
    authStore.reconcileOwnerWorkspacePlans(owner.user.id, emptyProEmails);

    const team = authStore.createTeamWorkspace({
      userId: owner.user.id,
      sessionId: owner.session.session.id,
      name: 'Design Team',
      maxTeams: 5,
      proEmails: emptyProEmails,
    });
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: member.user.id,
      role: 'editor',
    });
    const memberSession = authStore.createSession({
      userId: member.user.id,
      workspaceId: team.workspace.id,
    });
    const memberPat = authStore.createPersonalAccessToken({
      userId: member.user.id,
      workspaceId: team.workspace.id,
      label: 'Member Agent',
      maxTokens: 20,
    });

    // Member is NOT Pro personally, yet team stays Pro while owner is active
    expect(
      authStore.verifySession(memberSession.token, { proEmails: emptyProEmails })?.workspace.plan,
    ).toBe('pro');
    expect(
      authStore.verifyPersonalAccessToken(memberPat.token, { proEmails: emptyProEmails })
        ?.workspacePlan,
    ).toBe('pro');

    // Now give MEMBER a long Pro expiry while OWNER expires -> team MUST revert to free!
    setUserProExpiry(
      authStore,
      member.user.id,
      new Date(nowMs + 90 * DAY_MS).toISOString(),
      'manual_payment',
    );
    nowMs += 11 * DAY_MS;

    // readOnly check returns effective 'free' WITHOUT mutating DB row
    const roSession = authStore.verifySession(memberSession.token, {
      readOnly: true,
      proEmails: emptyProEmails,
    });
    expect(roSession?.workspace.plan).toBe('free');
    expect(getWorkspacePlan(authStore, team.workspace.id)).toBe('pro');

    const roPat = authStore.verifyPersonalAccessToken(memberPat.token, {
      readOnly: true,
      proEmails: emptyProEmails,
    });
    expect(roPat?.workspacePlan).toBe('free');
    expect(getWorkspacePlan(authStore, team.workspace.id)).toBe('pro');

    // Non-readOnly check persists downgrade to SQLite
    const rwPat = authStore.verifyPersonalAccessToken(memberPat.token, {
      proEmails: emptyProEmails,
    });
    expect(rwPat?.workspacePlan).toBe('free');
    expect(getWorkspacePlan(authStore, team.workspace.id)).toBe('free');
  });

  it('reconciles personal workspace before createTeamWorkspace and rejects expired Pro', () => {
    const alice = createUser(authStore, {
      providerUserId: 'gh-alice-team',
      email: 'alice-team@example.com',
      name: 'Alice',
    });
    const emptyProEmails = new Set<string>();
    setUserProExpiry(
      authStore,
      alice.user.id,
      new Date(nowMs + 30 * DAY_MS).toISOString(),
      'manual_payment',
    );
    authStore.reconcileOwnerWorkspacePlans(alice.user.id, emptyProEmails);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('pro');

    // Advance past expiry WITHOUT calling verifySession/reconcile first
    nowMs += 31 * DAY_MS;
    expect(() =>
      authStore.createTeamWorkspace({
        userId: alice.user.id,
        sessionId: alice.session.session.id,
        name: 'Expired Team',
        maxTeams: 5,
        proEmails: emptyProEmails,
      }),
    ).toThrowError(StoreError);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('free');
  });
});

// Minimal valid image headers/bytes matching validateBinaryMagicBytes
const PNG_1X1_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const PNG_DATA_URL = `data:image/png;base64,${PNG_1X1_BYTES.toString('base64')}`;
const GIF_DATA_URL = `data:image/gif;base64,${Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;', 'binary').toString('base64')}`;
const SVG_DATA_URL = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')}`;
const CORRUPT_PNG_DATA_URL = `data:image/png;base64,${Buffer.from('not-actually-a-png').toString('base64')}`;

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
    OPEN_CANVAS_PRO_EMAILS: 'envpro@anycanvas.cloud',
    OPEN_CANVAS_MAYA_QR_URL: '/brand/maya-qr.png',
    ...overrides,
  });
}

function createNoEmailUser(
  authStore: SqliteAuthStore,
  opts: { providerUserId: string; name: string },
) {
  const upserted = authStore.upsertOAuthUser({
    provider: 'github',
    providerUserId: opts.providerUserId,
    email: null,
    emailVerified: false,
    name: opts.name,
    avatarUrl: null,
  });
  const session = authStore.createSession({
    userId: upserted.user.id,
    workspaceId: upserted.workspace.id,
  });
  return { ...upserted, session };
}

describe('Slice 2: Billing submissions, private receipts, admin review queue, and manual grants', () => {
  let tempDir: string;
  let clientDir: string;
  let nowMs: number;
  let store: SqliteCanvasStore;
  let authStore: SqliteAuthStore;
  let billingRateLimiter: SlidingWindowRateLimiter;
  let app: ReturnType<typeof createCanvasApp>;
  let runtimeConfig: ReturnType<typeof makeCloudConfig>;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-pro-billing-'));
    clientDir = join(tempDir, 'client');
    mkdirSync(clientDir, { recursive: true });
    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>SPA</body></html>');
    const dbPath = join(tempDir, 'canvas.db');
    nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    store = new SqliteCanvasStore(dbPath);
    authStore = new SqliteAuthStore(dbPath, { now: () => new Date(nowMs) });
    billingRateLimiter = new SlidingWindowRateLimiter({
      windowMs: 3_600_000,
      now: () => nowMs,
    });
    runtimeConfig = makeCloudConfig();
    app = createCanvasApp({
      store,
      authStore,
      runtimeConfig,
      billingRateLimiter,
      assetsDir: join(tempDir, 'assets'),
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
    init: RequestInit & { token?: string; bodyJson?: unknown } = {},
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('host', new URL(CLOUD_ORIGIN).host);
    if (init.token) {
      headers.set('cookie', cookieHeader(init.token));
    }
    const method = (init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      headers.set('origin', CLOUD_ORIGIN);
    }
    let body = init.body;
    if (init.bodyJson !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(init.bodyJson);
    }
    return app.request(`${CLOUD_ORIGIN}${path}`, { ...init, method, headers, body });
  }

  it('AC-3: allows valid submission (including user.email === null), protects private receipt, and reflects pending state', async () => {
    const user = createNoEmailUser(authStore, {
      providerUserId: 'gh-no-email',
      name: 'NoEmail Dev',
    });
    const otherUser = createUser(authStore, {
      providerUserId: 'gh-other',
      email: 'other@example.com',
      name: 'Other User',
    });
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin',
      email: 'admin@anycanvas.cloud',
      name: 'Admin User',
    });

    const submitRes = await req('/api/billing/submissions', {
      method: 'POST',
      token: user.session.token,
      bodyJson: {
        senderName: 'Juan Dela Cruz',
        paymentChannel: 'maya',
        referenceNumber: 'my-1234 5678',
        receiptDataUrl: PNG_DATA_URL,
        note: 'Paid via Maya QR Ph',
      },
    });
    expect(submitRes.status).toBe(201);
    const created = (await submitRes.json()) as {
      submission: {
        id: string;
        status: string;
        referenceNumber: string;
        referenceNumberNorm: string;
        userEmail: string | null;
        planCode: string;
        amountPhp: number;
      };
    };
    expect(created.submission.status).toBe('pending');
    expect(created.submission.referenceNumber).toBe('my-1234 5678');
    expect(created.submission.referenceNumberNorm).toBe('MY12345678');
    expect(created.submission.userEmail).toBeNull();
    expect(created.submission.planCode).toBe('pro_monthly_php');
    expect(created.submission.amountPhp).toBe(499);

    // Submitting user can fetch receipt with strict headers
    const ownerReceipt = await req(`/api/billing/submissions/${created.submission.id}/receipt`, {
      token: user.session.token,
    });
    expect(ownerReceipt.status).toBe(200);
    expect(ownerReceipt.headers.get('cache-control')).toBe('private, no-store');
    expect(ownerReceipt.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ownerReceipt.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await ownerReceipt.arrayBuffer())).toEqual(PNG_1X1_BYTES);

    // Admin can fetch receipt
    const adminReceipt = await req(`/api/billing/submissions/${created.submission.id}/receipt`, {
      token: admin.session.token,
    });
    expect(adminReceipt.status).toBe(200);

    // Other signed-in user is blocked
    const otherReceipt = await req(`/api/billing/submissions/${created.submission.id}/receipt`, {
      token: otherUser.session.token,
    });
    expect(otherReceipt.status).toBe(403);

    // /api/auth/me reflects latestPaymentSubmission pending
    const meRes = await req('/api/auth/me', { token: user.session.token });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as {
      proExpiresAt: string | null;
      latestPaymentSubmission: {
        id: string;
        status: string;
        rejectionReason: string | null;
        createdAt: string;
      } | null;
    };
    expect(me.proExpiresAt).toBeNull();
    expect(me.latestPaymentSubmission?.id).toBe(created.submission.id);
    expect(me.latestPaymentSubmission?.status).toBe('pending');
    expect(me.latestPaymentSubmission?.rejectionReason).toBeNull();

    // /api/billing/status reflects user's own personal workspace plan & QR URL
    const statusRes = await req('/api/billing/status', { token: user.session.token });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      plan: string;
      proExpiresAt: string | null;
      mayaQrUrl: string;
      priceLabel: string;
      submissions: Array<{ id: string; status: string }>;
    };
    expect(statusJson.plan).toBe('free');
    expect(statusJson.proExpiresAt).toBeNull();
    expect(statusJson.mayaQrUrl).toBe('/brand/maya-qr.png');
    expect(statusJson.priceLabel).toBe('₱499/mo');
    expect(statusJson.submissions[0]?.id).toBe(created.submission.id);
  });

  it('AC-4: rejects invalid fields, disallowed/corrupt/oversized receipts, duplicate pending/ref, and rate limits', async () => {
    const alice = createUser(authStore, {
      providerUserId: 'gh-alice-ac4',
      email: 'alice-ac4@example.com',
      name: 'Alice',
    });
    const bob = createUser(authStore, {
      providerUserId: 'gh-bob-ac4',
      email: 'bob-ac4@example.com',
      name: 'Bob',
    });

    const basePayload = {
      senderName: 'Alice Sender',
      paymentChannel: 'gcash',
      referenceNumber: 'REF-0001',
      receiptDataUrl: PNG_DATA_URL,
    };

    // Missing/too-long fields
    expect(
      (
        await req('/api/billing/submissions', {
          method: 'POST',
          token: alice.session.token,
          bodyJson: { ...basePayload, senderName: 'a'.repeat(121) },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req('/api/billing/submissions', {
          method: 'POST',
          token: alice.session.token,
          bodyJson: { ...basePayload, paymentChannel: 'paypal' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req('/api/billing/submissions', {
          method: 'POST',
          token: alice.session.token,
          bodyJson: { ...basePayload, referenceNumber: 'r'.repeat(81) },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req('/api/billing/submissions', {
          method: 'POST',
          token: alice.session.token,
          bodyJson: { ...basePayload, note: 'n'.repeat(501) },
        })
      ).status,
    ).toBe(400);

    // Advance past the 1-hour rate limit window before testing bad receipts and valid submit
    nowMs += 3_600_001;

    // GIF, SVG, corrupt PNG
    for (const badUrl of [GIF_DATA_URL, SVG_DATA_URL, CORRUPT_PNG_DATA_URL]) {
      const res = await req('/api/billing/submissions', {
        method: 'POST',
        token: alice.session.token,
        bodyJson: { ...basePayload, receiptDataUrl: badUrl },
      });
      expect(res.status).toBe(400);
    }

    // Oversized > 5 MiB receipt
    const oversizedBytes = Buffer.alloc(5 * 1024 * 1024 + 16, 0);
    PNG_1X1_BYTES.copy(oversizedBytes, 0);
    const oversizedRes = await req('/api/billing/submissions', {
      method: 'POST',
      token: alice.session.token,
      bodyJson: {
        ...basePayload,
        receiptDataUrl: `data:image/png;base64,${oversizedBytes.toString('base64')}`,
      },
    });
    expect([400, 413]).toContain(oversizedRes.status);

    // Advance past the 1-hour rate limit window before testing duplicate pending / ref
    nowMs += 3_600_001;

    // First valid submission succeeds
    const first = await req('/api/billing/submissions', {
      method: 'POST',
      token: alice.session.token,
      bodyJson: basePayload,
    });
    expect(first.status).toBe(201);

    // Duplicate pending submission for same user -> 409 PENDING_SUBMISSION_EXISTS
    const dupPending = await req('/api/billing/submissions', {
      method: 'POST',
      token: alice.session.token,
      bodyJson: { ...basePayload, referenceNumber: 'REF-0002' },
    });
    expect(dupPending.status).toBe(409);
    expect(((await dupPending.json()) as { code: string }).code).toBe('PENDING_SUBMISSION_EXISTS');

    // Duplicate normalized reference across another user -> 409 DUPLICATE_REFERENCE
    const dupRef = await req('/api/billing/submissions', {
      method: 'POST',
      token: bob.session.token,
      bodyJson: { ...basePayload, referenceNumber: ' ref - 0001 ' },
    });
    expect(dupRef.status).toBe(409);
    expect(((await dupRef.json()) as { code: string }).code).toBe('DUPLICATE_REFERENCE');

    // Rate limit: 5 requests / hour per userId -> 6th returns 429 with Retry-After
    const charlie = createUser(authStore, {
      providerUserId: 'gh-charlie-rl',
      email: 'charlie-rl@example.com',
      name: 'Charlie',
    });
    for (let i = 0; i < 5; i++) {
      await req('/api/billing/submissions', {
        method: 'POST',
        token: charlie.session.token,
        bodyJson: { ...basePayload, senderName: '' },
      });
    }
    const rateLimited = await req('/api/billing/submissions', {
      method: 'POST',
      token: charlie.session.token,
      bodyJson: basePayload,
    });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.headers.get('retry-after')).toBeTruthy();
  });

  it('AC-5: enforces stealth 404 admin RBAC on API and HTML routes in cloud and local modes', async () => {
    const regular = createUser(authStore, {
      providerUserId: 'gh-reg',
      email: 'regular@example.com',
      name: 'Regular',
    });
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin-ac5',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });
    const guest = authStore.createGuestWorkspace({ ttlHours: 24 });
    const pat = authStore.createPersonalAccessToken({
      userId: regular.user.id,
      workspaceId: regular.workspace.id,
      label: 'pat-ac5',
      maxTokens: 3,
    });

    const snapshot = async (res: Response) => ({
      status: res.status,
      contentType: res.headers.get('content-type'),
      body: await res.text(),
    });

    // Unauthenticated & PAT (not valid session cookie) -> identical 401 UNAUTHORIZED across all /api/*
    expect((await req('/api/billing/status')).status).toBe(401);
    const unauthUnknown = await snapshot(await req('/api/does-not-exist'));
    expect(unauthUnknown.status).toBe(401);
    expect(await snapshot(await req('/api/admin/does-not-exist'))).toEqual(unauthUnknown);
    expect(await snapshot(await req('/api/admin/payments'))).toEqual(unauthUnknown);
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
        await app.request(`${CLOUD_ORIGIN}/api/admin/does-not-exist`, { headers: patHeaders }),
      ),
    ).toEqual(patUnknown);
    expect(
      await snapshot(
        await app.request(`${CLOUD_ORIGIN}/api/admin/payments`, { headers: patHeaders }),
      ),
    ).toEqual(patUnknown);

    // Guest -> 403 on billing, byte-for-byte Hono 404 parity on /api/admin/*
    expect((await req('/api/billing/status', { token: guest.sessionToken })).status).toBe(403);
    const guestUnknown = await snapshot(
      await req('/api/does-not-exist', { token: guest.sessionToken }),
    );
    expect(guestUnknown).toEqual({
      status: 404,
      contentType: 'text/plain; charset=UTF-8',
      body: '404 Not Found',
    });
    expect(
      await snapshot(await req('/api/admin/does-not-exist', { token: guest.sessionToken })),
    ).toEqual(guestUnknown);
    expect(await snapshot(await req('/api/admin/payments', { token: guest.sessionToken }))).toEqual(
      guestUnknown,
    );

    // Non-admin -> byte-for-byte Hono 404 parity on /api/admin/*
    const regularUnknown = await snapshot(
      await req('/api/does-not-exist', { token: regular.session.token }),
    );
    expect(regularUnknown).toEqual(guestUnknown);
    expect(
      await snapshot(await req('/api/admin/does-not-exist', { token: regular.session.token })),
    ).toEqual(regularUnknown);
    expect(
      await snapshot(await req('/api/admin/payments', { token: regular.session.token })),
    ).toEqual(regularUnknown);
    expect(
      await snapshot(
        await req('/api/admin/users/plan', {
          method: 'POST',
          token: regular.session.token,
          bodyJson: { email: 'regular@example.com', action: 'grant_30d' },
        }),
      ),
    ).toEqual(regularUnknown);

    // HTML routes: /admin, /does-not-exist, /index.html/, and /INDEX.HTML return identical stealth 404
    for (const path of ['/admin', '/does-not-exist', '/index.html/', '/INDEX.HTML']) {
      const unauthHtml = await req(path);
      expect(unauthHtml.status).toBe(404);
      expect(unauthHtml.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(unauthHtml.headers.get('cache-control')).toBe('private, no-store');

      const guestHtml = await req(path, { token: guest.sessionToken });
      expect(guestHtml.status).toBe(404);
      expect(guestHtml.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(guestHtml.headers.get('cache-control')).toBe('private, no-store');

      const regularHtml = await req(path, { token: regular.session.token });
      expect(regularHtml.status).toBe(404);
      expect(regularHtml.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(regularHtml.headers.get('cache-control')).toBe('private, no-store');
    }

    // Verified admin gets 200 OK with noindex, nofollow, noarchive on /admin
    const adminHtml = await req('/admin', { token: admin.session.token });
    expect(adminHtml.status).toBe(200);
    expect(adminHtml.headers.get('x-robots-tag')).toBe('noindex, nofollow, noarchive');
    expect(adminHtml.headers.get('cache-control')).toBe('private, no-store');

    // Local mode -> 404 on /api/billing/*, byte-for-byte Hono 404 on /api/admin/*, 404 on /upgrade, /admin, /index.html/, /INDEX.HTML
    const localOrigin = 'http://127.0.0.1:4321';
    const localApp = createCanvasApp({
      store,
      runtimeConfig: parseRuntimeConfig({ OPEN_CANVAS_MODE: 'local' }),
      clientDir,
    });
    const localReq = (path: string, method = 'GET') => {
      const headers: Record<string, string> = { host: '127.0.0.1:4321' };
      if (method !== 'GET' && method !== 'HEAD') {
        headers.origin = localOrigin;
      }
      return localApp.request(`${localOrigin}${path}`, { method, headers });
    };
    const localUnknown = await snapshot(await localReq('/api/does-not-exist'));
    expect(localUnknown).toEqual({
      status: 404,
      contentType: 'text/plain; charset=UTF-8',
      body: '404 Not Found',
    });
    expect((await localReq('/api/billing/status')).status).toBe(404);
    expect((await localReq('/api/billing/submissions', 'POST')).status).toBe(404);
    expect((await localReq('/api/billing/submissions/abc/receipt')).status).toBe(404);
    expect(await snapshot(await localReq('/api/admin/does-not-exist'))).toEqual(localUnknown);
    expect(await snapshot(await localReq('/api/admin/payments'))).toEqual(localUnknown);
    expect(await snapshot(await localReq('/api/admin/payments/abc/approve', 'POST'))).toEqual(
      localUnknown,
    );
    expect(await snapshot(await localReq('/api/admin/payments/abc/reject', 'POST'))).toEqual(
      localUnknown,
    );
    expect(await snapshot(await localReq('/api/admin/users/plan', 'POST'))).toEqual(localUnknown);

    expect((await localReq('/upgrade')).status).toBe(404);
    expect((await localReq('/admin')).status).toBe(404);
    expect((await localReq('/does-not-exist')).status).toBe(404);
    expect((await localReq('/index.html/')).status).toBe(404);
    expect((await localReq('/INDEX.HTML')).status).toBe(404);
    expect((await localReq('/')).status).toBe(200);
  });

  it('AC-6 & AC-10: atomically approves submissions, stacks early renewals, hides env-Pro expiry, and guards concurrent reviews', async () => {
    const alice = createUser(authStore, {
      providerUserId: 'gh-alice-ac6',
      email: 'alice-ac6@example.com',
      name: 'Alice',
    });
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin-ac6',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });
    const envPro = createUser(authStore, {
      providerUserId: 'gh-envpro',
      email: 'envpro@anycanvas.cloud',
      name: 'EnvPro',
    });

    // Env-allowlisted Pro user always has proExpiresAt === null on /api/auth/me
    authStore.reconcileOwnerWorkspacePlans(envPro.user.id, runtimeConfig.plans.proEmails);
    const envMe = (await (await req('/api/auth/me', { token: envPro.session.token })).json()) as {
      proExpiresAt: string | null;
      workspace: { plan: string };
    };
    expect(envMe.workspace.plan).toBe('pro');
    expect(envMe.proExpiresAt).toBeNull();

    // Alice submits first payment
    const sub1Res = await req('/api/billing/submissions', {
      method: 'POST',
      token: alice.session.token,
      bodyJson: {
        senderName: 'Alice',
        paymentChannel: 'bank_qrph',
        referenceNumber: 'BANK-1001',
        receiptDataUrl: PNG_DATA_URL,
      },
    });
    const sub1Id = ((await sub1Res.json()) as { submission: { id: string } }).submission.id;

    // Concurrent/replayed approve + reject -> exactly one 200 and one 409 ALREADY_REVIEWED
    const [approve1, approve2] = await Promise.all([
      req(`/api/admin/payments/${sub1Id}/approve`, { method: 'POST', token: admin.session.token }),
      req(`/api/admin/payments/${sub1Id}/approve`, { method: 'POST', token: admin.session.token }),
    ]);
    const statuses = [approve1.status, approve2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const rejectAfterApprove = await req(`/api/admin/payments/${sub1Id}/reject`, {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { reason: 'Too late' },
    });
    expect(rejectAfterApprove.status).toBe(409);
    expect(((await rejectAfterApprove.json()) as { code: string }).code).toBe('ALREADY_REVIEWED');

    const expectedFirstExpiry = new Date(nowMs + 30 * DAY_MS).toISOString();
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('pro');

    const meAfterApprove = (await (
      await req('/api/auth/me', { token: alice.session.token })
    ).json()) as {
      proExpiresAt: string | null;
      latestPaymentSubmission: unknown;
    };
    expect(meAfterApprove.proExpiresAt).toBe(expectedFirstExpiry);
    expect(meAfterApprove.latestPaymentSubmission).toBeNull();

    // Create owned team workspace -> verify it is Pro too
    const team = authStore.createTeamWorkspace({
      userId: alice.user.id,
      sessionId: alice.session.session.id,
      name: 'Alice Team',
      maxTeams: 5,
      proEmails: runtimeConfig.plans.proEmails,
    });
    expect(team.workspace.plan).toBe('pro');

    // Non-owner team member calling /api/billing/status sees THEIR OWN personal workspace plan ('free')
    const member = createUser(authStore, {
      providerUserId: 'gh-mem-ac6',
      email: 'mem-ac6@example.com',
      name: 'Member',
    });
    authStore.addWorkspaceMember({
      workspaceId: team.workspace.id,
      userId: member.user.id,
      role: 'editor',
    });
    const memberTeamSession = authStore.createSession({
      userId: member.user.id,
      workspaceId: team.workspace.id,
    });
    const memberBilling = (await (
      await req('/api/billing/status', { token: memberTeamSession.token })
    ).json()) as { plan: string; proExpiresAt: string | null };
    expect(memberBilling.plan).toBe('free');
    expect(memberBilling.proExpiresAt).toBeNull();

    // Early renewal at day 10 stacks onto day 30 -> day 60
    nowMs += 10 * DAY_MS;
    const sub2Res = await req('/api/billing/submissions', {
      method: 'POST',
      token: alice.session.token,
      bodyJson: {
        senderName: 'Alice',
        paymentChannel: 'maya',
        referenceNumber: 'MAYA-1002',
        receiptDataUrl: PNG_DATA_URL,
      },
    });
    const sub2Id = ((await sub2Res.json()) as { submission: { id: string } }).submission.id;
    const approveSub2 = await req(`/api/admin/payments/${sub2Id}/approve`, {
      method: 'POST',
      token: admin.session.token,
    });
    expect(approveSub2.status).toBe(200);
    const approveSub2Body = (await approveSub2.json()) as {
      submission: { grantedUntil: string };
    };
    expect(approveSub2Body.submission.grantedUntil).toBe(
      new Date(Date.parse(expectedFirstExpiry) + 30 * DAY_MS).toISOString(),
    );
  });

  it('AC-7: rejects pending submission with required reason and immediately unlocks resubmission', async () => {
    const alice = createUser(authStore, {
      providerUserId: 'gh-alice-ac7',
      email: 'alice-ac7@example.com',
      name: 'Alice',
    });
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin-ac7',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });

    const subRes = await req('/api/billing/submissions', {
      method: 'POST',
      token: alice.session.token,
      bodyJson: {
        senderName: 'Alice',
        paymentChannel: 'maya',
        referenceNumber: 'MAYA-REJ-1',
        receiptDataUrl: PNG_DATA_URL,
      },
    });
    const subId = ((await subRes.json()) as { submission: { id: string } }).submission.id;

    // Missing/empty/overlong reason -> 400
    expect(
      (
        await req(`/api/admin/payments/${subId}/reject`, {
          method: 'POST',
          token: admin.session.token,
          bodyJson: { reason: '   ' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req(`/api/admin/payments/${subId}/reject`, {
          method: 'POST',
          token: admin.session.token,
          bodyJson: { reason: 'x'.repeat(501) },
        })
      ).status,
    ).toBe(400);

    // Valid reject
    const rejRes = await req(`/api/admin/payments/${subId}/reject`, {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { reason: 'Reference number could not be matched.' },
    });
    expect(rejRes.status).toBe(200);
    expect(getWorkspacePlan(authStore, alice.workspace.id)).toBe('free');

    // /api/auth/me exposes rejection reason
    const me = (await (await req('/api/auth/me', { token: alice.session.token })).json()) as {
      latestPaymentSubmission: { status: string; rejectionReason: string | null } | null;
    };
    expect(me.latestPaymentSubmission?.status).toBe('rejected');
    expect(me.latestPaymentSubmission?.rejectionReason).toBe(
      'Reference number could not be matched.',
    );

    // Resubmission with same reference number is allowed after rejection
    const resubRes = await req('/api/billing/submissions', {
      method: 'POST',
      token: alice.session.token,
      bodyJson: {
        senderName: 'Alice',
        paymentChannel: 'maya',
        referenceNumber: 'MAYA-REJ-1',
        receiptDataUrl: PNG_DATA_URL,
      },
    });
    expect(resubRes.status).toBe(201);
  });

  it('AC-9: manual grant_30d and revoke by verified email handle stacking, env-Pro lock, and 404 not found', async () => {
    const admin = createUser(authStore, {
      providerUserId: 'gh-admin-ac9',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });
    const bob = createUser(authStore, {
      providerUserId: 'gh-bob-ac9',
      email: 'bob-ac9@example.com',
      name: 'Bob',
    });
    createUser(authStore, {
      providerUserId: 'gh-envpro-ac9',
      email: 'envpro@anycanvas.cloud',
      name: 'EnvPro',
    });

    // Not found -> 404
    const notFound = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'missing@example.com', action: 'grant_30d' },
    });
    expect(notFound.status).toBe(404);

    // Grant 30d
    const grant1 = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'BOB-AC9@EXAMPLE.COM', action: 'grant_30d' },
    });
    expect(grant1.status).toBe(200);
    const grant1Json = (await grant1.json()) as {
      plan: string;
      proExpiresAt: string;
      proSource: string;
    };
    expect(grant1Json.plan).toBe('pro');
    expect(grant1Json.proSource).toBe('admin_grant');
    expect(grant1Json.proExpiresAt).toBe(new Date(nowMs + 30 * DAY_MS).toISOString());
    expect(getWorkspacePlan(authStore, bob.workspace.id)).toBe('pro');

    // Second grant stacks to 60d
    const grant2 = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'bob-ac9@example.com', action: 'grant_30d' },
    });
    expect(grant2.status).toBe(200);
    expect(((await grant2.json()) as { proExpiresAt: string }).proExpiresAt).toBe(
      new Date(nowMs + 60 * DAY_MS).toISOString(),
    );

    // Revoke DB-backed Pro
    const revoke = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'bob-ac9@example.com', action: 'revoke' },
    });
    expect(revoke.status).toBe(200);
    expect(((await revoke.json()) as { plan: string }).plan).toBe('free');
    expect(getWorkspacePlan(authStore, bob.workspace.id)).toBe('free');

    // Revoke env-allowlisted Pro -> 409 ENV_PRO_LOCKED
    const locked = await req('/api/admin/users/plan', {
      method: 'POST',
      token: admin.session.token,
      bodyJson: { email: 'envpro@anycanvas.cloud', action: 'revoke' },
    });
    expect(locked.status).toBe(409);
    expect(((await locked.json()) as { code: string }).code).toBe('ENV_PRO_LOCKED');

    // Admin list returns submissions ordered by created_at DESC, rowid DESC with user display name
    const listRes = await req('/api/admin/payments?status=all', { token: admin.session.token });
    expect(listRes.status).toBe(200);
  });
});
