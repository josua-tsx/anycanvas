import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isVerifiedAdminUser } from '../../src/server/admin-auth.js';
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

    // Unauthenticated -> 401
    expect((await rawReq(baseUrl, 'GET', '/api/admin/feedback', {})).status).toBe(401);
    expect(
      (await rawReq(baseUrl, 'GET', `/api/admin/feedback/${r1.id}/screenshot`, {})).status,
    ).toBe(401);
    expect(
      (await rawReq(baseUrl, 'PATCH', `/api/admin/feedback/${r1.id}`, {}, { status: 'resolved' }))
        .status,
    ).toBe(401);

    // Non-admin signed-in -> 403
    expect((await rawReq(baseUrl, 'GET', '/api/admin/feedback', member.headers)).status).toBe(403);
    expect(
      (await rawReq(baseUrl, 'GET', `/api/admin/feedback/${r1.id}/screenshot`, member.headers))
        .status,
    ).toBe(403);
    expect(
      (
        await rawReq(baseUrl, 'PATCH', `/api/admin/feedback/${r1.id}`, member.headers, {
          status: 'resolved',
        })
      ).status,
    ).toBe(403);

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
