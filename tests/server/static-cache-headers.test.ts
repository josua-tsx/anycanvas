import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultLocalRuntimeConfig } from '../../src/server/runtime-config.js';
import { createCanvasApp } from '../../src/server/server.js';
import { SqliteCanvasStore } from '../../src/server/store/sqlite-canvas-store.js';

describe('static client Cache-Control headers (AC-7)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  function createFixture() {
    const dir = mkdtempSync(join(tmpdir(), 'oc-static-cache-'));
    tempDirs.push(dir);
    const clientDir = join(dir, 'client');
    mkdirSync(join(clientDir, 'assets'), { recursive: true });
    mkdirSync(join(clientDir, 'brand'), { recursive: true });

    writeFileSync(join(clientDir, 'index.html'), '<!doctype html><html><body>app</body></html>');
    writeFileSync(join(clientDir, 'assets', 'index-abc123.js'), 'console.log("ok");');
    writeFileSync(join(clientDir, 'brand', 'logo.svg'), '<svg></svg>');
    writeFileSync(join(clientDir, 'favicon.ico'), 'ico');

    const store = new SqliteCanvasStore(':memory:');
    const app = createCanvasApp({
      store,
      assetsDir: join(dir, 'assets'),
      clientDir,
      runtimeConfig: createDefaultLocalRuntimeConfig({ port: 4321 }),
    });

    return { app, store };
  }

  it('sets immutable long-term caching on /assets/* hashed bundles', async () => {
    const { app, store } = createFixture();
    try {
      const res = await app.request('http://127.0.0.1:4321/assets/index-abc123.js', {
        headers: { Host: '127.0.0.1:4321' },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    } finally {
      store.close();
    }
  });

  it('sets 1-hour public caching on unhashed static files', async () => {
    const { app, store } = createFixture();
    try {
      const brandRes = await app.request('http://127.0.0.1:4321/brand/logo.svg', {
        headers: { Host: '127.0.0.1:4321' },
      });
      expect(brandRes.status).toBe(200);
      expect(brandRes.headers.get('cache-control')).toBe('public, max-age=3600');

      const faviconRes = await app.request('http://127.0.0.1:4321/favicon.ico', {
        headers: { Host: '127.0.0.1:4321' },
      });
      expect(faviconRes.status).toBe(200);
      expect(faviconRes.headers.get('cache-control')).toBe('public, max-age=3600');
    } finally {
      store.close();
    }
  });

  it('sets no-cache on public 200 SPA index.html responses', async () => {
    const { app, store } = createFixture();
    try {
      const res = await app.request('http://127.0.0.1:4321/', {
        headers: { Host: '127.0.0.1:4321' },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
    } finally {
      store.close();
    }
  });

  it('preserves private, no-store on /admin and 404 HTML responses', async () => {
    const { app, store } = createFixture();
    try {
      const adminRes = await app.request('http://127.0.0.1:4321/admin', {
        headers: { Host: '127.0.0.1:4321' },
      });
      expect(adminRes.status).toBe(404);
      expect(adminRes.headers.get('cache-control')).toBe('private, no-store');

      const notFoundRes = await app.request('http://127.0.0.1:4321/does-not-exist-anywhere', {
        headers: { Host: '127.0.0.1:4321' },
      });
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get('cache-control')).toBe('private, no-store');
    } finally {
      store.close();
    }
  });
});
