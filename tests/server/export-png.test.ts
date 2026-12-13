import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  RenderCaptureInput,
  RenderCaptureResult,
  ScreenshotRenderer,
} from '../../src/server/screenshot-renderer.js';
import { type CanvasServerHandle, startCanvasServer } from '../../src/server/server.js';
import {
  CLOUD_TEST_OAUTH_ENV,
  type CloudTestSession,
  createCloudTestSession,
} from '../helpers/cloud-auth.js';

const ORIGIN = 'https://app.example.com';
const HOST = 'app.example.com';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function requestBinary(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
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

function createMockRenderer(
  handler: (input: RenderCaptureInput) => Promise<RenderCaptureResult>,
): ScreenshotRenderer & { calls: RenderCaptureInput[] } {
  const calls: RenderCaptureInput[] = [];
  return {
    calls,
    isAvailable: async () => true,
    captureHtml: async (input) => {
      calls.push(input);
      return handler(input);
    },
    renderPdfPages: async () => [],
    close: async () => {},
  };
}

function cloudHeaders(session: CloudTestSession): Record<string, string> {
  return { ...session.headers, Host: HOST, Origin: ORIGIN };
}

describe('GET /api/artboards/:artboardId/export.png (AC-9)', () => {
  let tempDir = '';
  const handles: CanvasServerHandle[] = [];

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-export-png-'));
  });

  afterEach(async () => {
    while (handles.length > 0) {
      await handles.pop()!.close();
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('exports PNG attachment with board tokens and fonts in local mode, and returns 503 when Chromium is unavailable', async () => {
    let mode: 'ok' | 'unavailable' = 'ok';
    const renderer = createMockRenderer(async () => {
      if (mode === 'unavailable') {
        return { mode: 'static_fallback', fallbackReason: 'Chromium missing' };
      }
      return {
        mode: 'chromium',
        imageBytes: TINY_PNG,
        mimeType: 'image/png',
        pngBytes: TINY_PNG,
      };
    });

    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'local.db'),
      screenshotRenderer: renderer,
    });
    handles.push(handle);
    const localOrigin = `http://127.0.0.1:${handle.port}`;
    const headers = { Origin: localOrigin };

    const board = await handle.store.createBoard({
      name: 'Brand Board',
      tokensCss: ':root { --brand-ink: #123456; }',
    });
    await handle.store.createBoardFont({
      boardId: board.id,
      family: 'CustomDisplay',
      format: 'woff2',
      weight: '700',
      style: 'normal',
      assetKey: 'font-1.woff2',
      bytes: 128,
    });
    const artboard = await handle.store.createArtboard({
      boardId: board.id,
      title: 'Hero & Pricing',
      html: '<main style="color: var(--brand-ink)">Hi</main>',
      width: 390,
      height: 844,
      viewportPreset: 'mobile',
    });

    const res = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${artboard.id}/export.png`,
      headers,
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-disposition']).toBe('attachment; filename="hero-pricing.png"');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body.equals(TINY_PNG)).toBe(true);

    expect(renderer.calls).toHaveLength(1);
    expect(renderer.calls[0]).toMatchObject({
      width: 390,
      height: 844,
      fullPage: false,
      format: 'png',
      includeScreenshot: true,
      domAudit: false,
    });
    expect(renderer.calls[0]?.html).toContain('--brand-ink: #123456');
    expect(renderer.calls[0]?.html).toContain('CustomDisplay');

    const missing = await requestBinary(
      handle.port,
      'GET',
      '/api/artboards/missing-id/export.png',
      headers,
    );
    expect(missing.status).toBe(404);

    mode = 'unavailable';
    const unavailable = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${artboard.id}/export.png`,
      headers,
    );
    expect(unavailable.status).toBe(503);
    expect(JSON.parse(unavailable.body.toString('utf8')).code).toBe('VISION_UNAVAILABLE');
  });

  it('enforces cloud tenancy, Pro plan, vision-disabled, inline assets, rate limits, and Chromium failure', async () => {
    // 1. Cloud mode with vision disabled -> 503 VISION_DISABLED
    const disabledHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud-disabled.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'pro@example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(disabledHandle);
    const proDisabled = createCloudTestSession(disabledHandle.authStore, {
      providerUserId: 'pro-disabled',
      email: 'pro@example.com',
      name: 'Pro',
    });
    disabledHandle.authStore.reconcileOwnerWorkspacePlans(
      proDisabled.user.id,
      disabledHandle.runtimeConfig.plans.proEmails,
    );
    const disabledBoard = await disabledHandle.store.createBoard({
      name: 'Disabled Board',
      workspaceId: proDisabled.workspace.id,
    });
    const disabledArtboard = await disabledHandle.store.createArtboard({
      boardId: disabledBoard.id,
      title: 'Screen',
      html: '<div>hi</div>',
    });
    const disabledRes = await requestBinary(
      disabledHandle.port,
      'GET',
      `/api/artboards/${disabledArtboard.id}/export.png`,
      cloudHeaders(proDisabled),
    );
    expect(disabledRes.status).toBe(503);
    expect(JSON.parse(disabledRes.body.toString('utf8')).code).toBe('VISION_DISABLED');

    // 2. Cloud mode with vision enabled
    let cloudRendererMode: 'ok' | 'throw' = 'ok';
    const cloudRenderer = createMockRenderer(async () => {
      if (cloudRendererMode === 'throw') {
        throw new Error('Sidecar crashed');
      }
      return {
        mode: 'chromium',
        imageBytes: TINY_PNG,
        mimeType: 'image/png',
        pngBytes: TINY_PNG,
      };
    });
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud-enabled.db'),
      screenshotRenderer: cloudRenderer,
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: ORIGIN,
        OPEN_CANVAS_PRO_EMAILS: 'pro@example.com,pro2@example.com',
        OPEN_CANVAS_VISION_URL: 'http://127.0.0.1:4322',
        OPEN_CANVAS_VISION_TOKEN: 'test-token',
        OPEN_CANVAS_VISION_RATE_LIMIT_PER_MIN: '1',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(handle);

    const proUser = createCloudTestSession(handle.authStore, {
      providerUserId: 'pro-user',
      email: 'pro@example.com',
      name: 'Pro User',
    });
    const proUser2 = createCloudTestSession(handle.authStore, {
      providerUserId: 'pro-user-2',
      email: 'pro2@example.com',
      name: 'Pro User 2',
    });
    const freeUser = createCloudTestSession(handle.authStore, {
      providerUserId: 'free-user',
      email: 'free@example.com',
      name: 'Free User',
    });
    handle.authStore.reconcileAllWorkspacePlans(handle.runtimeConfig.plans.proEmails);

    // Upload a binary asset to proUser's workspace
    const uploadRes = await requestBinary(
      handle.port,
      'POST',
      '/api/assets',
      cloudHeaders(proUser),
      {
        dataUrl: `data:image/png;base64,${TINY_PNG.toString('base64')}`,
      },
    );
    expect(uploadRes.status).toBe(201);
    const assetFilename = String(
      (JSON.parse(uploadRes.body.toString('utf8')) as { asset: { filename: string } }).asset
        .filename,
    );

    const proBoard = await handle.store.createBoard({
      name: 'Pro Board',
      workspaceId: proUser.workspace.id,
    });
    const proArtboard = await handle.store.createArtboard({
      boardId: proBoard.id,
      title: 'Pro Screen',
      html: `<img src="/oc-assets/${assetFilename}" alt="hero" />`,
    });

    // Foreign user -> 404
    const foreignRes = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${proArtboard.id}/export.png`,
      cloudHeaders(freeUser),
    );
    expect(foreignRes.status).toBe(404);

    // Free user on own artboard -> 403 PLAN_REQUIRED
    const freeBoard = await handle.store.createBoard({
      name: 'Free Board',
      workspaceId: freeUser.workspace.id,
    });
    const freeArtboard = await handle.store.createArtboard({
      boardId: freeBoard.id,
      title: 'Free Screen',
      html: '<div>free</div>',
    });
    const freeRes = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${freeArtboard.id}/export.png`,
      cloudHeaders(freeUser),
    );
    expect(freeRes.status).toBe(403);
    expect(JSON.parse(freeRes.body.toString('utf8')).code).toBe('PLAN_REQUIRED');

    // Guest user -> 403 PLAN_REQUIRED
    const guestRes = await requestBinary(handle.port, 'POST', '/api/auth/guest', {
      Host: HOST,
      Origin: ORIGIN,
    });
    expect(guestRes.status).toBe(201);
    const guestWorkspaceId = String(
      (JSON.parse(guestRes.body.toString('utf8')) as { workspace: { id: string } }).workspace.id,
    );
    const guestCookie = (
      Array.isArray(guestRes.headers['set-cookie'])
        ? guestRes.headers['set-cookie']
        : [guestRes.headers['set-cookie'] ?? '']
    )
      .find((v) => String(v).startsWith('oc_session='))
      ?.split(';')[0];
    const guestBoard = await handle.store.createBoard({
      name: 'Guest Board',
      workspaceId: guestWorkspaceId,
    });
    const guestArtboard = await handle.store.createArtboard({
      boardId: guestBoard.id,
      title: 'Guest Screen',
      html: '<div>guest</div>',
    });
    const guestExport = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${guestArtboard.id}/export.png`,
      { Host: HOST, Origin: ORIGIN, Cookie: guestCookie ?? '' },
    );
    expect(guestExport.status).toBe(403);
    expect(JSON.parse(guestExport.body.toString('utf8')).code).toBe('PLAN_REQUIRED');

    // Pro user 1st export -> 200 with inline asset bundled
    const proOk = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${proArtboard.id}/export.png`,
      cloudHeaders(proUser),
    );
    expect(proOk.status).toBe(200);
    expect(cloudRenderer.calls[0]?.assets?.[assetFilename]).toBeDefined();

    // Pro user 2nd export within window -> 429 RATE_LIMITED + Retry-After
    const proLimited = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${proArtboard.id}/export.png`,
      cloudHeaders(proUser),
    );
    expect(proLimited.status).toBe(429);
    expect(JSON.parse(proLimited.body.toString('utf8')).code).toBe('RATE_LIMITED');
    expect(Number(proLimited.headers['retry-after'])).toBeGreaterThan(0);

    // Fresh Pro workspace when renderer throws -> 503 VISION_UNAVAILABLE
    cloudRendererMode = 'throw';
    const pro2Board = await handle.store.createBoard({
      name: 'Pro2 Board',
      workspaceId: proUser2.workspace.id,
    });
    const pro2Artboard = await handle.store.createArtboard({
      boardId: pro2Board.id,
      title: 'Pro2 Screen',
      html: '<div>fail</div>',
    });
    const pro2Fail = await requestBinary(
      handle.port,
      'GET',
      `/api/artboards/${pro2Artboard.id}/export.png`,
      cloudHeaders(proUser2),
    );
    expect(pro2Fail.status).toBe(503);
    expect(JSON.parse(pro2Fail.body.toString('utf8')).code).toBe('VISION_UNAVAILABLE');
  });
});
