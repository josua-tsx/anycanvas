import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ConfigError, parseRuntimeConfig } from '../../src/server/runtime-config.js';
import {
  type CanvasServerHandle,
  createCanvasApp,
  startCanvasServer,
} from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';
import { CLOUD_TEST_OAUTH_ENV, createCloudTestSession } from '../helpers/cloud-auth.js';

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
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
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function attemptWsConnect(
  url: string,
  headers: Record<string, string>,
): Promise<{ connected: true; ws: WebSocket } | { connected: false; statusCode?: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    let settled = false;
    ws.once('open', () => {
      if (!settled) {
        settled = true;
        resolve({ connected: true, ws });
      }
    });
    ws.once('unexpected-response', (_req, res) => {
      if (!settled) {
        settled = true;
        res.resume();
        resolve({ connected: false, statusCode: res.statusCode });
      }
    });
    ws.once('error', () => {
      if (!settled) {
        settled = true;
        resolve({ connected: false });
      }
    });
  });
}

let tempDir = '';
const handles: CanvasServerHandle[] = [];

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'open-canvas-cloud-sec-'));
});

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) {
      await h.close();
    }
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Cloud runtime config, healthcheck, and mode-aware security (AC-1, AC-7)', () => {
  it('fails fast with ConfigError on invalid cloud/mode startup configuration', async () => {
    await expect(
      startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath: join(tempDir, 'fail1.db'),
        env: { OPEN_CANVAS_MODE: 'cloud' },
      }),
    ).rejects.toBeInstanceOf(ConfigError);

    await expect(
      startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath: join(tempDir, 'fail2.db'),
        env: { OPEN_CANVAS_MODE: 'invalid' },
      }),
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it('exposes /api/runtime and DB-backed /api/health in local mode', async () => {
    const handle = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'local.db'),
    });
    handles.push(handle);

    const runtimeRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/runtime',
      headers: { Host: `127.0.0.1:${handle.port}` },
    });
    expect(runtimeRes.status).toBe(200);
    expect(JSON.parse(runtimeRes.body)).toEqual({
      mode: 'local',
      assetBaseUrl: null,
      capabilities: {
        localFs: true,
        chromiumVision: true,
        liveLocalhostSnapshot: true,
        cloudCsp: false,
      },
      auth: {
        required: false,
        providers: [],
        guestEnabled: false,
        guestMode: 'standard',
      },
      plans: {
        proUpgradeUrl: null,
      },
      invites: {
        emailEnabled: false,
      },
      supportEmail: null,
      teams: {
        maxTeamsPerOwner: 5,
      },
    });

    const healthOk = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/health',
      headers: { Host: `127.0.0.1:${handle.port}` },
    });
    expect(healthOk.status).toBe(200);
    expect(JSON.parse(healthOk.body)).toMatchObject({
      status: 'ok',
      mode: 'local',
      port: handle.port,
    });

    handle.store.close();
    const healthDown = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/health',
      headers: { Host: `127.0.0.1:${handle.port}` },
    });
    expect(healthDown.status).toBe(503);
    expect(JSON.parse(healthDown.body)).toEqual({
      status: 'error',
      code: 'DATABASE_UNAVAILABLE',
      mode: 'local',
    });
  });

  it('enforces cloud Host/Origin allowlists across REST, /vendor/*, /mcp, /ws, and health loopback exemption', async () => {
    const handle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_TRUSTED_ORIGINS: 'https://preview.example.com',
        OPEN_CANVAS_ASSET_PUBLIC_URL: 'https://assets.example.com',
        ...CLOUD_TEST_OAUTH_ENV,
      },
      mountMcp: (app) => {
        app.post('/mcp', (c) => c.json({ ok: true }));
      },
    });
    handles.push(handle);

    const { cookieHeader: sessionCookie } = createCloudTestSession(handle.authStore, {
      providerUserId: 'cloud-sec-user',
      email: 'sec@example.com',
      name: 'Sec User',
    });

    const runtimeRes = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/runtime',
      headers: { Host: 'app.example.com' },
    });
    expect(runtimeRes.status).toBe(200);
    expect(JSON.parse(runtimeRes.body)).toEqual({
      mode: 'cloud',
      assetBaseUrl: 'https://assets.example.com',
      capabilities: {
        localFs: false,
        chromiumVision: false,
        liveLocalhostSnapshot: false,
        cloudCsp: true,
      },
      auth: {
        required: true,
        providers: ['github'],
        guestEnabled: true,
        guestMode: 'standard',
      },
      plans: {
        proUpgradeUrl: null,
      },
      invites: {
        emailEnabled: false,
      },
      supportEmail: null,
      teams: {
        maxTeamsPerOwner: 5,
      },
    });

    // Allowed hosts on REST, /vendor/*, /mcp
    for (const host of ['app.example.com', 'preview.example.com']) {
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/boards',
            headers: { Host: host, Cookie: sessionCookie },
          })
        ).status,
      ).toBe(200);

      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/vendor/tailwindcss-browser.js',
            headers: { Host: host, Origin: 'null' },
          })
        ).status,
      ).toBe(200);

      expect(
        (
          await rawRequest(handle.port, {
            method: 'POST',
            path: '/mcp',
            headers: { Host: host, 'Content-Type': 'application/json' },
            body: '{}',
          })
        ).status,
      ).toBe(200);
    }

    // Disallowed hosts (including localhost/127.0.0.1 on non-health routes)
    for (const badHost of ['evil.com', 'app.example.com.evil.com', `127.0.0.1:${handle.port}`]) {
      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/api/boards',
            headers: { Host: badHost },
          })
        ).status,
      ).toBe(403);

      expect(
        (
          await rawRequest(handle.port, {
            method: 'GET',
            path: '/vendor/tailwindcss-browser.js',
            headers: { Host: badHost, Origin: 'null' },
          })
        ).status,
      ).toBe(403);

      expect(
        (
          await rawRequest(handle.port, {
            method: 'POST',
            path: '/mcp',
            headers: { Host: badHost, 'Content-Type': 'application/json' },
            body: '{}',
          })
        ).status,
      ).toBe(403);

      const wsBadHost = await attemptWsConnect(`ws://127.0.0.1:${handle.port}/ws`, {
        Host: badHost,
        Origin: 'https://app.example.com',
      });
      expect(wsBadHost.connected).toBe(false);
      if (!wsBadHost.connected) {
        expect(wsBadHost.statusCode).toBe(403);
      }
    }

    // Origin enforcement on mutations
    const createOk = await rawRequest(handle.port, {
      method: 'POST',
      path: '/api/boards',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: sessionCookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Cloud Board' }),
    });
    expect(createOk.status).toBe(201);

    for (const badOrigin of [undefined, 'https://evil.com', `http://127.0.0.1:${handle.port}`]) {
      const headers: Record<string, string> = {
        Host: 'app.example.com',
        'Content-Type': 'application/json',
      };
      if (badOrigin !== undefined) {
        headers.Origin = badOrigin;
      }
      const res = await rawRequest(handle.port, {
        method: 'POST',
        path: '/api/boards',
        headers,
        body: JSON.stringify({ name: 'Blocked' }),
      });
      expect(res.status).toBe(403);
    }

    // WebSocket allowed & blocked origins/sec-fetch-site
    const wsOk = await attemptWsConnect(`ws://127.0.0.1:${handle.port}/ws`, {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      Cookie: sessionCookie,
    });
    expect(wsOk.connected).toBe(true);
    if (wsOk.connected) {
      wsOk.ws.close();
    }

    const wsBadOrigin = await attemptWsConnect(`ws://127.0.0.1:${handle.port}/ws`, {
      Host: 'app.example.com',
      Origin: 'https://evil.com',
    });
    expect(wsBadOrigin.connected).toBe(false);
    if (!wsBadOrigin.connected) {
      expect(wsBadOrigin.statusCode).toBe(403);
    }

    const wsCrossSite = await attemptWsConnect(`ws://127.0.0.1:${handle.port}/ws`, {
      Host: 'app.example.com',
      Origin: 'https://app.example.com',
      'Sec-Fetch-Site': 'cross-site',
    });
    expect(wsCrossSite.connected).toBe(false);
    if (!wsCrossSite.connected) {
      expect(wsCrossSite.statusCode).toBe(403);
    }

    // /api/health loopback exemption in cloud mode
    for (const loopbackHost of [`127.0.0.1:${handle.port}`, `localhost:${handle.port}`]) {
      const healthLoopback = await rawRequest(handle.port, {
        method: 'GET',
        path: '/api/health',
        headers: { Host: loopbackHost },
      });
      expect(healthLoopback.status).toBe(200);
      expect(JSON.parse(healthLoopback.body)).toMatchObject({
        status: 'ok',
        mode: 'cloud',
        port: handle.port,
      });
    }

    const healthEvil = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/health',
      headers: { Host: 'evil.com' },
    });
    expect(healthEvil.status).toBe(403);

    handle.store.close();
    const healthDegraded = await rawRequest(handle.port, {
      method: 'GET',
      path: '/api/health',
      headers: { Host: `127.0.0.1:${handle.port}` },
    });
    expect(healthDegraded.status).toBe(503);
    expect(JSON.parse(healthDegraded.body)).toEqual({
      status: 'error',
      code: 'DATABASE_UNAVAILABLE',
      mode: 'cloud',
    });
  });

  it('permits cross-site top-level SPA document navigations in cloud mode while blocking API and local mode', async () => {
    const cloudConfig = parseRuntimeConfig({
      OPEN_CANVAS_MODE: 'cloud',
      OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
      ...CLOUD_TEST_OAUTH_ENV,
    });
    const cloudStore = new SqliteCanvasStore(join(tempDir, 'nav-cloud.db'));
    try {
      const cloudApp = createCanvasApp({
        store: cloudStore,
        runtimeConfig: cloudConfig,
      });
      cloudApp.get('/', (c) => c.html('<!doctype html><html><body>SPA</body></html>'));

      const navGet = await cloudApp.request('https://app.example.com/', {
        method: 'GET',
        headers: {
          Host: 'app.example.com',
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Dest': 'document',
        },
      });
      expect(navGet.status).toBe(200);

      const navHead = await cloudApp.request('https://app.example.com/', {
        method: 'HEAD',
        headers: {
          Host: 'app.example.com',
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Dest': 'document',
        },
      });
      expect(navHead.status).toBe(200);

      const corsGet = await cloudApp.request('https://app.example.com/', {
        method: 'GET',
        headers: {
          Host: 'app.example.com',
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty',
        },
      });
      expect(corsGet.status).toBe(403);

      const apiNav = await cloudApp.request('https://app.example.com/api/boards', {
        method: 'GET',
        headers: {
          Host: 'app.example.com',
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Dest': 'document',
        },
      });
      expect(apiNav.status).toBe(403);
    } finally {
      cloudStore.close();
    }

    const localStore = new SqliteCanvasStore(join(tempDir, 'nav-local.db'));
    try {
      const localApp = createCanvasApp({ store: localStore });
      localApp.get('/', (c) => c.html('<!doctype html><html><body>SPA</body></html>'));

      const localCrossSiteNav = await localApp.request('http://127.0.0.1:4321/', {
        method: 'GET',
        headers: {
          Host: '127.0.0.1:4321',
          'Sec-Fetch-Site': 'cross-site',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Dest': 'document',
        },
      });
      expect(localCrossSiteNav.status).toBe(403);
    } finally {
      localStore.close();
    }
  });

  it('wires OPEN_CANVAS_DB_PATH into startCanvasServer', async () => {
    const customDbPath = join(tempDir, 'nested', 'env-canvas.db');
    const handle = await startCanvasServer({
      port: 0,
      env: { OPEN_CANVAS_DB_PATH: customDbPath },
    });
    handles.push(handle);

    expect(existsSync(customDbPath)).toBe(true);
    expect(handle.runtimeConfig.dbPath).toBe(customDbPath);
  });

  it('exposes chromiumVision=true while keeping live-snapshot disabled when cloud vision is configured (AC-1)', async () => {
    await expect(
      startCanvasServer({
        port: 0,
        host: '127.0.0.1',
        dbPath: join(tempDir, 'half-vision.db'),
        env: {
          OPEN_CANVAS_MODE: 'cloud',
          OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
          OPEN_CANVAS_VISION_URL: 'http://open-canvas-vision:4322',
          ...CLOUD_TEST_OAUTH_ENV,
        },
      }),
    ).rejects.toBeInstanceOf(ConfigError);

    const cloudHandle = await startCanvasServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: join(tempDir, 'cloud-vision.db'),
      env: {
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        OPEN_CANVAS_VISION_URL: 'http://open-canvas-vision:4322',
        OPEN_CANVAS_VISION_TOKEN: 'vision-test-secret',
        ...CLOUD_TEST_OAUTH_ENV,
      },
    });
    handles.push(cloudHandle);

    const { cookieHeader } = createCloudTestSession(cloudHandle.authStore, {
      providerUserId: 'cloud-vision-user',
      email: 'vision@example.com',
      name: 'Vision User',
    });

    const runtimeRes = await rawRequest(cloudHandle.port, {
      method: 'GET',
      path: '/api/runtime',
      headers: { Host: 'app.example.com' },
    });
    expect(runtimeRes.status).toBe(200);
    expect(JSON.parse(runtimeRes.body).capabilities).toEqual({
      localFs: false,
      chromiumVision: true,
      liveLocalhostSnapshot: false,
      cloudCsp: true,
    });

    const liveRes = await rawRequest(cloudHandle.port, {
      method: 'POST',
      path: '/api/live-snapshot',
      headers: {
        Host: 'app.example.com',
        Origin: 'https://app.example.com',
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: 'https://example.com', width: 1280, height: 800 }),
    });
    expect(liveRes.status).toBe(404);

    // Local mode ignores malformed/half-configured cloud vision env vars
    const localHandle = await startCanvasServer({
      port: 0,
      dbPath: join(tempDir, 'local-vision-ignored.db'),
      env: {
        OPEN_CANVAS_VISION_URL: 'not-a-url',
      },
    });
    handles.push(localHandle);

    const localRuntime = await rawRequest(localHandle.port, {
      method: 'GET',
      path: '/api/runtime',
      headers: { Host: `127.0.0.1:${localHandle.port}` },
    });
    expect(localRuntime.status).toBe(200);
    expect(JSON.parse(localRuntime.body).capabilities).toEqual({
      localFs: true,
      chromiumVision: true,
      liveLocalhostSnapshot: true,
      cloudCsp: false,
    });
  });
});
