import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isVerifiedAdminUser } from '../../src/server/admin-auth.js';
import { SlidingWindowRateLimiter } from '../../src/server/rate-limit.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import {
  getSupportFeedbackScreenshot,
  insertSupportFeedbackReport,
  listSupportFeedbackReports,
  updateSupportFeedbackStatus,
} from '../../src/server/support-feedback-store.js';
import type { AuthMeResponse, SupportFeedbackSummary } from '../../src/shared/types.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

async function rawReq(
  baseUrl: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
  opts?: { host?: string; origin?: string },
): Promise<RawResponse> {
  const target = new URL(baseUrl);
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: target.hostname,
        port: Number(target.port),
        path,
        method,
        headers: {
          Host: opts?.host ?? HOST,
          ...(opts?.origin !== undefined ? { Origin: opts.origin } : { Origin: ORIGIN }),
          ...headers,
          ...(payload !== undefined
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(payload)),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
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

function parseJson<T>(res: RawResponse): T {
  return JSON.parse(res.body.toString('utf8')) as T;
}

describe('support feedback store, admin auth & /api/admin/feedback* (AC-6)', () => {
  let tempDir: string;
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-support-feedback-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('checks verified emails across users and oauth_accounts for isVerifiedAdminUser', async () => {
    const dbPath = join(tempDir, 'admin-auth.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_ADMIN_EMAILS: 'admin@anycanvas.cloud,linked@anycanvas.cloud',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(server);

    const admin = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-admin',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });
    const { user: unverifiedUser } = server.authStore.upsertOAuthUser({
      provider: 'github',
      providerUserId: 'gh-unverified',
      email: 'admin@anycanvas.cloud',
      emailVerified: false,
      name: 'Unverified',
      avatarUrl: null,
    });
    const noreply = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-noreply',
      email: '12345+admin@users.noreply.github.com',
      name: 'NoReply',
    });
    const linked = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-linked',
      email: 'primary@example.com',
      name: 'Linked',
    });
    // Add a verified secondary oauth_account matching admin allowlist
    server.authStore
      .getDatabase()
      .prepare(
        `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, email, email_verified, created_at)
         VALUES (?, ?, 'google', 'g-linked', 'linked@anycanvas.cloud', 1, ?)`,
      )
      .run('oa-linked', linked.user.id, new Date().toISOString());

    const admins = server.runtimeConfig.adminEmails;
    expect(isVerifiedAdminUser(server.authStore, admin.user.id, admins)).toBe(true);
    expect(isVerifiedAdminUser(server.authStore, linked.user.id, admins)).toBe(true);
    expect(isVerifiedAdminUser(server.authStore, unverifiedUser.id, admins)).toBe(false);
    expect(isVerifiedAdminUser(server.authStore, noreply.user.id, admins)).toBe(false);
    expect(isVerifiedAdminUser(server.authStore, 'missing-user', admins)).toBe(false);
    expect(isVerifiedAdminUser(server.authStore, admin.user.id, new Set())).toBe(false);
  });

  it('persists, paginates, filters, updates, and streams private screenshots without writing /oc-assets/*', async () => {
    const dbPath = join(tempDir, 'cloud-admin.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_SUPPORT_EMAIL: 'support@anycanvas.cloud',
        OPEN_CANVAS_ADMIN_EMAILS: 'admin@anycanvas.cloud',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(server);

    const db = server.authStore.getDatabase();
    const indexRow = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_support_feedback_status_created'",
      )
      .get() as { name: string } | undefined;
    expect(indexRow?.name).toBe('idx_support_feedback_status_created');

    const admin = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-admin',
      email: 'admin@anycanvas.cloud',
      name: 'Admin',
    });
    const member = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-member',
      email: 'member@example.com',
      name: 'Member',
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;

    // AuthMeResponse.isAdmin
    const adminMe = parseJson<AuthMeResponse>(
      await rawReq(baseUrl, 'GET', '/api/auth/me', admin.headers),
    );
    expect(adminMe.isAdmin).toBe(true);

    const memberMe = parseJson<AuthMeResponse>(
      await rawReq(baseUrl, 'GET', '/api/auth/me', member.headers),
    );
    expect(memberMe.isAdmin).toBe(false);

    const guestRes = await rawReq(baseUrl, 'POST', '/api/auth/guest', {});
    expect(guestRes.status).toBe(201);
    const guestMe = parseJson<AuthMeResponse>(guestRes);
    expect(guestMe.isAdmin).toBe(false);

    // Seed reports directly via store helper with identical timestamps to verify rowid DESC tie-breaking
    const ts = '2026-12-20T09:00:00.000Z';
    const r1 = insertSupportFeedbackReport(db, {
      userId: member.user.id,
      userEmail: member.user.email,
      workspaceId: member.workspace.id,
      workspaceKind: 'personal',
      workspaceRole: 'owner',
      boardId: 'board-1',
      category: 'bug',
      message: 'First report',
      pageUrl: 'https://app.example.com/boards/board-1',
      userAgent: 'TestAgent/1.0',
      screenshotMime: 'image/png',
      screenshotBytes: PNG_BYTES,
      createdAt: ts,
    });
    const r2 = insertSupportFeedbackReport(db, {
      userId: null,
      userEmail: null,
      workspaceId: null,
      workspaceKind: null,
      workspaceRole: null,
      boardId: null,
      category: 'feature',
      message: 'Second report',
      pageUrl: null,
      userAgent: null,
      screenshotMime: null,
      screenshotBytes: null,
      createdAt: ts,
    });

    // Store helper assertions
    const directList = listSupportFeedbackReports(db, { status: 'all', limit: 200, offset: 0 });
    expect(directList.total).toBe(2);
    expect(directList.reports.map((r) => r.id)).toEqual([r2.id, r1.id]);
    expect(getSupportFeedbackScreenshot(db, r1.id)).toEqual({
      mimeType: 'image/png',
      bytes: PNG_BYTES,
    });
    expect(getSupportFeedbackScreenshot(db, r2.id)).toBeNull();
    expect(updateSupportFeedbackStatus(db, r1.id, 'resolved')?.status).toBe('resolved');
    expect(updateSupportFeedbackStatus(db, 'missing', 'open')).toBeNull();
    // Reset r1 back to open for HTTP assertions
    updateSupportFeedbackStatus(db, r1.id, 'open');

    // Zero /oc-assets/* rows written
    const assetCount = db.prepare('SELECT COUNT(*) AS cnt FROM workspace_assets').get() as {
      cnt: number;
    };
    expect(assetCount.cnt).toBe(0);

    // Unauthenticated -> 401 UNAUTHORIZED (matches unknown /api/* routes, zero existence oracle)
    const unauthUnknown = await rawReq(baseUrl, 'GET', '/api/does-not-exist', {});
    expect(unauthUnknown.status).toBe(401);
    const unauthFeedback = await rawReq(baseUrl, 'GET', '/api/admin/feedback', {});
    expect(unauthFeedback.status).toBe(401);
    expect(unauthFeedback.body.toString('utf8')).toBe(unauthUnknown.body.toString('utf8'));
    expect(
      (await rawReq(baseUrl, 'GET', `/api/admin/feedback/${r1.id}/screenshot`, {})).status,
    ).toBe(401);
    expect(
      (await rawReq(baseUrl, 'PATCH', `/api/admin/feedback/${r1.id}`, {}, { status: 'resolved' }))
        .status,
    ).toBe(401);

    // Non-admin signed-in -> stealth Hono default 404 Not Found (text/plain parity)
    const memberUnknown = await rawReq(baseUrl, 'GET', '/api/does-not-exist', member.headers);
    expect(memberUnknown.status).toBe(404);
    expect(memberUnknown.headers['content-type']).toBe('text/plain; charset=UTF-8');
    expect(memberUnknown.body.toString('utf8')).toBe('404 Not Found');

    const memberFeedback = await rawReq(baseUrl, 'GET', '/api/admin/feedback', member.headers);
    expect(memberFeedback.status).toBe(404);
    expect(memberFeedback.headers['content-type']).toBe('text/plain; charset=UTF-8');
    expect(memberFeedback.body.toString('utf8')).toBe('404 Not Found');

    const memberShot = await rawReq(
      baseUrl,
      'GET',
      `/api/admin/feedback/${r1.id}/screenshot`,
      member.headers,
    );
    expect(memberShot.status).toBe(404);
    expect(memberShot.headers['content-type']).toBe('text/plain; charset=UTF-8');
    expect(memberShot.body.toString('utf8')).toBe('404 Not Found');

    const memberPatch = await rawReq(
      baseUrl,
      'PATCH',
      `/api/admin/feedback/${r1.id}`,
      member.headers,
      {
        status: 'resolved',
      },
    );
    expect(memberPatch.status).toBe(404);
    expect(memberPatch.headers['content-type']).toBe('text/plain; charset=UTF-8');
    expect(memberPatch.body.toString('utf8')).toBe('404 Not Found');

    // Admin list -> 200 with bounded pagination
    const listRes = await rawReq(
      baseUrl,
      'GET',
      '/api/admin/feedback?status=open&limit=1&offset=0',
      admin.headers,
    );
    expect(listRes.status).toBe(200);
    const listJson = parseJson<{ reports: SupportFeedbackSummary[]; total: number }>(listRes);
    expect(listJson.total).toBe(2);
    expect(listJson.reports).toHaveLength(1);
    expect(listJson.reports[0]?.id).toBe(r2.id);
    expect(listJson.reports[0]?.hasScreenshot).toBe(false);

    // Admin screenshot -> 200 with private cache headers
    const shotRes = await rawReq(
      baseUrl,
      'GET',
      `/api/admin/feedback/${r1.id}/screenshot`,
      admin.headers,
    );
    expect(shotRes.status).toBe(200);
    expect(shotRes.headers['content-type']).toBe('image/png');
    expect(shotRes.headers['cache-control']).toBe('private, no-store');
    expect(shotRes.headers['x-content-type-options']).toBe('nosniff');
    expect(shotRes.body.equals(PNG_BYTES)).toBe(true);

    // Missing report or no screenshot -> 404
    expect(
      (await rawReq(baseUrl, 'GET', `/api/admin/feedback/${r2.id}/screenshot`, admin.headers))
        .status,
    ).toBe(404);
    expect(
      (await rawReq(baseUrl, 'GET', '/api/admin/feedback/nonexistent/screenshot', admin.headers))
        .status,
    ).toBe(404);

    // Admin PATCH invalid status -> 400
    expect(
      (
        await rawReq(baseUrl, 'PATCH', `/api/admin/feedback/${r1.id}`, admin.headers, {
          status: 'archived',
        })
      ).status,
    ).toBe(400);

    // Admin PATCH unknown id -> 404
    expect(
      (
        await rawReq(baseUrl, 'PATCH', '/api/admin/feedback/nonexistent', admin.headers, {
          status: 'resolved',
        })
      ).status,
    ).toBe(404);

    // Admin PATCH valid -> 200 and filtered list updates
    const patchRes = await rawReq(baseUrl, 'PATCH', `/api/admin/feedback/${r1.id}`, admin.headers, {
      status: 'resolved',
    });
    expect(patchRes.status).toBe(200);
    const patchJson = parseJson<{ report: SupportFeedbackSummary }>(patchRes);
    expect(patchJson.report.status).toBe('resolved');

    const resolvedList = parseJson<{ reports: SupportFeedbackSummary[]; total: number }>(
      await rawReq(baseUrl, 'GET', '/api/admin/feedback?status=resolved', admin.headers),
    );
    expect(resolvedList.total).toBe(1);
    expect(resolvedList.reports[0]?.id).toBe(r1.id);
  });

  it('returns 404 for /api/admin/feedback* in local mode', async () => {
    const dbPath = join(tempDir, 'local.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'local',
      },
    });
    handles.push(server);

    const localUrl = `http://127.0.0.1:${server.port}`;
    const opts = { host: `127.0.0.1:${server.port}`, origin: localUrl };
    expect((await rawReq(localUrl, 'GET', '/api/admin/feedback', {}, undefined, opts)).status).toBe(
      404,
    );
    expect(
      (await rawReq(localUrl, 'GET', '/api/admin/feedback/abc/screenshot', {}, undefined, opts))
        .status,
    ).toBe(404);
    expect(
      (await rawReq(localUrl, 'PATCH', '/api/admin/feedback/abc', {}, { status: 'resolved' }, opts))
        .status,
    ).toBe(404);
  });
});

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const WEBP_BYTES = Buffer.from('RIFF\x10\x00\x00\x00WEBP\x00\x00\x00\x00', 'binary');
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary');
const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', 'utf8');

function toDataUrl(mime: string, bytes: Buffer): string {
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

function getCookieHeader(res: RawResponse): string {
  const setCookie = res.headers['set-cookie'];
  if (!setCookie) return '';
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describe('POST /api/support-feedback (AC-3, AC-4, AC-5, AC-7)', () => {
  let tempDir: string;
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-support-feedback-post-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('persists valid reports from signed-in users and guests with private SQLite BLOBs (AC-3)', async () => {
    const dbPath = join(tempDir, 'cloud-post.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_SUPPORT_EMAIL: 'support@anycanvas.cloud',
        OPEN_CANVAS_ADMIN_EMAILS: 'admin@anycanvas.cloud',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(server);

    const member = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-member',
      email: 'member@example.com',
      name: 'Member',
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;

    // Signed-in user with PNG screenshot
    const memberRes = await rawReq(
      baseUrl,
      'POST',
      '/api/support-feedback',
      {
        ...member.headers,
        'User-Agent': 'AnyCanvasTest/1.0',
      },
      {
        category: 'bug',
        message: '  Frame offset bug when cloning  ',
        boardId: 'board-abc',
        pageUrl: 'https://app.example.com/boards/board-abc',
        screenshotDataUrl: toDataUrl('image/png', PNG_BYTES),
      },
    );
    expect(memberRes.status).toBe(201);
    const memberJson = parseJson<{
      report: {
        id: string;
        category: string;
        status: string;
        hasScreenshot: boolean;
        createdAt: string;
      };
    }>(memberRes);
    expect(memberJson.report.category).toBe('bug');
    expect(memberJson.report.status).toBe('open');
    expect(memberJson.report.hasScreenshot).toBe(true);
    expect(typeof memberJson.report.createdAt).toBe('string');

    // Guest user with JPEG screenshot
    const guestInit = await rawReq(baseUrl, 'POST', '/api/auth/guest', {});
    expect(guestInit.status).toBe(201);
    const guestCookie = getCookieHeader(guestInit);
    const guestRes = await rawReq(
      baseUrl,
      'POST',
      '/api/support-feedback',
      { Cookie: guestCookie },
      {
        category: 'feature',
        message: 'Please add keyboard shortcuts cheat sheet',
        screenshotDataUrl: toDataUrl('image/jpeg', JPEG_BYTES),
      },
    );
    expect(guestRes.status).toBe(201);
    const guestJson = parseJson<{
      report: { id: string; category: string; status: string; hasScreenshot: boolean };
    }>(guestRes);
    expect(guestJson.report.category).toBe('feature');
    expect(guestJson.report.hasScreenshot).toBe(true);

    // WebP screenshot without boardId/pageUrl
    const webpRes = await rawReq(baseUrl, 'POST', '/api/support-feedback', member.headers, {
      category: 'support',
      message: 'Need help connecting Codex',
      screenshotDataUrl: toDataUrl('image/webp', WEBP_BYTES),
    });
    expect(webpRes.status).toBe(201);

    // Inspect DB rows directly
    const db = server.authStore.getDatabase();
    const rows = listSupportFeedbackReports(db, { status: 'all', limit: 10, offset: 0 });
    expect(rows.total).toBe(3);

    const memberRow = rows.reports.find((r) => r.id === memberJson.report.id)!;
    expect(memberRow.userId).toBe(member.user.id);
    expect(memberRow.userEmail).toBe('member@example.com');
    expect(memberRow.workspaceId).toBe(member.workspace.id);
    expect(memberRow.workspaceKind).toBe('personal');
    expect(memberRow.workspaceRole).toBe('owner');
    expect(memberRow.boardId).toBe('board-abc');
    expect(memberRow.pageUrl).toBe('https://app.example.com/boards/board-abc');
    expect(memberRow.userAgent).toBe('AnyCanvasTest/1.0');
    expect(memberRow.message).toBe('Frame offset bug when cloning');
    expect(getSupportFeedbackScreenshot(db, memberRow.id)).toEqual({
      mimeType: 'image/png',
      bytes: PNG_BYTES,
    });

    const guestRow = rows.reports.find((r) => r.id === guestJson.report.id)!;
    expect(guestRow.userEmail).toBeNull();
    expect(guestRow.workspaceKind).toBe('guest');
    expect(getSupportFeedbackScreenshot(db, guestRow.id)?.mimeType).toBe('image/jpeg');

    // Never writes to workspace_assets (/oc-assets/*)
    const assetCount = db.prepare('SELECT COUNT(*) AS cnt FROM workspace_assets').get() as {
      cnt: number;
    };
    expect(assetCount.cnt).toBe(0);
  });

  it('rejects invalid payloads with 400/413 and persists nothing (AC-4)', async () => {
    const dbPath = join(tempDir, 'cloud-invalid.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(server);

    const baseUrl = `http://127.0.0.1:${server.port}`;

    const cases: Array<{ name: string; body: Record<string, unknown>; expectedStatus: number }> = [
      { name: 'empty message', body: { category: 'bug', message: '' }, expectedStatus: 400 },
      {
        name: 'whitespace message',
        body: { category: 'bug', message: '   \n\t  ' },
        expectedStatus: 400,
      },
      {
        name: 'message > 4000 chars',
        body: { category: 'bug', message: 'a'.repeat(4001) },
        expectedStatus: 400,
      },
      {
        name: 'invalid category',
        body: { category: 'billing', message: 'Valid text' },
        expectedStatus: 400,
      },
      {
        name: 'GIF rejected',
        body: {
          category: 'bug',
          message: 'GIF test',
          screenshotDataUrl: toDataUrl('image/gif', GIF_BYTES),
        },
        expectedStatus: 400,
      },
      {
        name: 'SVG rejected',
        body: {
          category: 'bug',
          message: 'SVG test',
          screenshotDataUrl: toDataUrl('image/svg+xml', SVG_BYTES),
        },
        expectedStatus: 400,
      },
      {
        name: 'non-image MIME rejected',
        body: {
          category: 'bug',
          message: 'PDF test',
          screenshotDataUrl: toDataUrl('application/pdf', Buffer.from('%PDF-1.4')),
        },
        expectedStatus: 400,
      },
      {
        name: 'corrupt magic bytes rejected',
        body: {
          category: 'bug',
          message: 'Corrupt PNG',
          screenshotDataUrl: toDataUrl('image/png', Buffer.from('not-a-real-png')),
        },
        expectedStatus: 400,
      },
      {
        name: 'screenshot > 5 MiB rejected',
        body: {
          category: 'bug',
          message: 'Too big',
          screenshotDataUrl: toDataUrl(
            'image/png',
            Buffer.concat([PNG_BYTES, Buffer.alloc(5 * 1024 * 1024 + 1)]),
          ),
        },
        expectedStatus: 413,
      },
    ];

    for (const [idx, tc] of cases.entries()) {
      const session = createCloudTestSession(server.authStore, {
        providerUserId: `gh-val-${idx}`,
        email: `val-${idx}@example.com`,
        name: `Val ${idx}`,
      });
      const res = await rawReq(
        baseUrl,
        'POST',
        '/api/support-feedback',
        { ...session.headers, 'X-Forwarded-For': `198.51.100.${idx + 1}` },
        tc.body,
      );
      expect(res.status, tc.name).toBe(tc.expectedStatus);
      const errJson = parseJson<{ error?: string; code?: string }>(res);
      expect(errJson.code, `${tc.name} code`).toBeTruthy();
      expect(errJson.error, `${tc.name} error`).toBeTruthy();
    }

    const db = server.authStore.getDatabase();
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM support_feedback_reports').get() as {
      cnt: number;
    };
    expect(countRow.cnt).toBe(0);
  });

  it('enforces dual IP + user rate limit (5 / 15m) with Retry-After and window recovery (AC-5)', async () => {
    let nowMs = 1_700_000_000_000;
    const feedbackRateLimiter = new SlidingWindowRateLimiter({
      windowMs: 15 * 60_000,
      now: () => nowMs,
    });
    const dbPath = join(tempDir, 'cloud-rl.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      feedbackRateLimiter,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(server);

    const userA = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-rla',
      email: 'a@example.com',
      name: 'User A',
    });
    const userB = createCloudTestSession(server.authStore, {
      providerUserId: 'gh-rlb',
      email: 'b@example.com',
      name: 'User B',
    });
    const baseUrl = `http://127.0.0.1:${server.port}`;

    // Send 5 allowed requests from userA at IP 203.0.113.10
    for (let i = 0; i < 5; i++) {
      const res = await rawReq(
        baseUrl,
        'POST',
        '/api/support-feedback',
        { ...userA.headers, 'X-Forwarded-For': '203.0.113.10' },
        { category: 'bug', message: `Report ${i + 1}` },
      );
      expect(res.status).toBe(201);
    }

    // 6th request from userA on a DIFFERENT IP hits user bucket -> 429
    const userLimited = await rawReq(
      baseUrl,
      'POST',
      '/api/support-feedback',
      { ...userA.headers, 'X-Forwarded-For': '203.0.113.20' },
      { category: 'bug', message: 'User bucket exceeded' },
    );
    expect(userLimited.status).toBe(429);
    expect(Number(userLimited.headers['retry-after'])).toBeGreaterThan(0);

    // Request from userB on the SAME IP (203.0.113.10) hits IP bucket -> 429
    const ipLimited = await rawReq(
      baseUrl,
      'POST',
      '/api/support-feedback',
      { ...userB.headers, 'X-Forwarded-For': '203.0.113.10' },
      { category: 'bug', message: 'IP bucket exceeded' },
    );
    expect(ipLimited.status).toBe(429);
    expect(Number(ipLimited.headers['retry-after'])).toBeGreaterThan(0);

    // Nothing extra persisted
    const db = server.authStore.getDatabase();
    const beforeExpiry = db
      .prepare('SELECT COUNT(*) AS cnt FROM support_feedback_reports')
      .get() as { cnt: number };
    expect(beforeExpiry.cnt).toBe(5);

    // Advance past 15-minute window -> both buckets recover
    nowMs += 15 * 60_000 + 1000;
    const recovered = await rawReq(
      baseUrl,
      'POST',
      '/api/support-feedback',
      { ...userA.headers, 'X-Forwarded-For': '203.0.113.10' },
      { category: 'support', message: 'After cooldown' },
    );
    expect(recovered.status).toBe(201);
  });

  it('allows unauthenticated feedback submission in local mode with NULL user_email (AC-7)', async () => {
    const dbPath = join(tempDir, 'local-post.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'local',
        OPEN_CANVAS_SUPPORT_EMAIL: 'help@anycanvas.cloud',
      },
    });
    handles.push(server);

    const localUrl = `http://127.0.0.1:${server.port}`;
    const opts = { host: `127.0.0.1:${server.port}`, origin: localUrl };

    const runtimeRes = await rawReq(localUrl, 'GET', '/api/runtime', {}, undefined, opts);
    expect(runtimeRes.status).toBe(200);
    expect(parseJson<{ supportEmail: string | null }>(runtimeRes).supportEmail).toBe(
      'help@anycanvas.cloud',
    );

    const res = await rawReq(
      localUrl,
      'POST',
      '/api/support-feedback',
      {},
      {
        category: 'bug',
        message: 'Local mode feedback report',
        boardId: 'local-board-1',
        pageUrl: `${localUrl}/boards/local-board-1`,
        screenshotDataUrl: toDataUrl('image/png', PNG_BYTES),
      },
      opts,
    );
    expect(res.status).toBe(201);
    const json = parseJson<{
      report: { id: string; category: string; status: string; hasScreenshot: boolean };
    }>(res);
    expect(json.report.category).toBe('bug');
    expect(json.report.hasScreenshot).toBe(true);

    const db = server.authStore.getDatabase();
    const list = listSupportFeedbackReports(db);
    expect(list.total).toBe(1);
    expect(list.reports[0]?.userEmail).toBeNull();
    expect(list.reports[0]?.boardId).toBe('local-board-1');
    expect(getSupportFeedbackScreenshot(db, json.report.id)?.mimeType).toBe('image/png');
  });

  it('acknowledges guest feedback with 201 without persisting in OPEN_CANVAS_GUEST_MODE=open, while signed-in reports still persist', async () => {
    const dbPath = join(tempDir, 'cloud-open-guest-feedback.db');
    const server = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_GUEST_MODE: 'open',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(server);
    const baseUrl = `http://127.0.0.1:${server.port}`;

    const guestInit = await rawReq(baseUrl, 'POST', '/api/auth/guest', {});
    expect(guestInit.status).toBe(201);
    const guestCookie = getCookieHeader(guestInit);

    const guestRes = await rawReq(
      baseUrl,
      'POST',
      '/api/support-feedback',
      { Cookie: guestCookie },
      {
        category: 'bug',
        message: 'Guest open-mode feedback should not hit SQLite',
        screenshotDataUrl: toDataUrl('image/png', PNG_BYTES),
      },
    );
    expect(guestRes.status).toBe(201);
    const guestJson = parseJson<{
      report: {
        id: string;
        category: string;
        status: string;
        hasScreenshot: boolean;
        createdAt: string;
      };
    }>(guestRes);
    expect(guestJson.report.id).toBeTruthy();
    expect(guestJson.report.category).toBe('bug');
    expect(guestJson.report.status).toBe('open');
    expect(guestJson.report.hasScreenshot).toBe(true);
    expect(typeof guestJson.report.createdAt).toBe('string');

    const db = server.authStore.getDatabase();
    expect(listSupportFeedbackReports(db).total).toBe(0);
    expect(getSupportFeedbackScreenshot(db, guestJson.report.id)).toBeNull();

    // Signed-in users in open mode still persist normally
    const member = createCloudTestSession(server.authStore, {
      email: 'signed-in@example.com',
      name: 'Signed In User',
      providerUserId: 'signed-in-open-feedback',
    });
    const memberRes = await rawReq(baseUrl, 'POST', '/api/support-feedback', member.headers, {
      category: 'feature',
      message: 'Signed-in open-mode feedback persists',
      screenshotDataUrl: toDataUrl('image/jpeg', JPEG_BYTES),
    });
    expect(memberRes.status).toBe(201);
    const memberJson = parseJson<{ report: { id: string } }>(memberRes);

    const persisted = listSupportFeedbackReports(db);
    expect(persisted.total).toBe(1);
    expect(persisted.reports[0]?.id).toBe(memberJson.report.id);
    expect(persisted.reports[0]?.userEmail).toBe('signed-in@example.com');
    expect(getSupportFeedbackScreenshot(db, memberJson.report.id)?.mimeType).toBe('image/jpeg');
  });
});
