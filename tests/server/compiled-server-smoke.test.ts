import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCanvasServer } from '../../src/server/server.js';
import {
  clearCompiledCssCache,
  compileArtboardTailwindCss,
  getTailwindCompilerPoolWorkerCount,
  shutdownTailwindCompilerPool,
} from '../../src/server/tailwind-compiler.js';
import { CLOUD_TEST_OAUTH_ENV } from '../helpers/cloud-auth.js';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const DIST_SERVER_ENTRY = join(REPO_ROOT, 'dist', 'server', 'index.js');
const DIST_CLIENT_INDEX = join(REPO_ROOT, 'dist', 'client', 'index.html');

interface HttpResult {
  status: number;
  body: string;
}

function sendHttpRequest(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<HttpResult> {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers,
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
    req.end();
  });
}

describe('compiled server smoke test (node dist/server/index.js)', () => {
  let tempDir = '';

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'oc-compiled-smoke-'));
    if (!existsSync(DIST_SERVER_ENTRY)) {
      execFileSync('pnpm', ['build:server'], { cwd: REPO_ROOT, stdio: 'pipe' });
    }
    if (!existsSync(DIST_CLIENT_INDEX)) {
      execFileSync('pnpm', ['build'], { cwd: REPO_ROOT, stdio: 'pipe' });
    }
  });

  afterAll(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('boots compiled server under plain node in cloud mode and serves health, runtime, vendor, and client dist', async () => {
    const dbPath = join(tempDir, 'cloud-smoke.db');
    const child = spawn(process.execPath, [DIST_SERVER_ENTRY], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        OPEN_CANVAS_MODE: 'cloud',
        HOST: '127.0.0.1',
        PORT: '0',
        OPEN_CANVAS_PUBLIC_URL: 'https://app.example.com',
        ...CLOUD_TEST_OAUTH_ENV,
        OPEN_CANVAS_DB_PATH: dbPath,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    try {
      const listeningUrl = await new Promise<URL>((resolveUrl, reject) => {
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for compiled server boot. stderr=${stderr}`));
        }, 10000);

        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
          const match = /Open Canvas server listening on (http:\/\/[^\s]+)/.exec(stdout);
          if (match) {
            clearTimeout(timer);
            resolveUrl(new URL(match[1]));
          }
        });

        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });

        child.on('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`Compiled server exited early with code ${code}: ${stderr}`));
        });
      });

      const port = Number(listeningUrl.port);
      expect(port).toBeGreaterThan(0);

      const healthRes = await sendHttpRequest(port, '/api/health');
      expect(healthRes.status).toBe(200);
      const healthJson = JSON.parse(healthRes.body) as {
        status: string;
        mode: string;
        port: number;
        startedAt: string;
      };
      expect(healthJson.status).toBe('ok');
      expect(healthJson.mode).toBe('cloud');
      expect(healthJson.port).toBe(port);
      expect(typeof healthJson.startedAt).toBe('string');

      const runtimeRes = await sendHttpRequest(port, '/api/runtime', {
        Host: 'app.example.com',
      });
      expect(runtimeRes.status).toBe(200);
      expect(JSON.parse(runtimeRes.body)).toEqual({
        mode: 'cloud',
        assetBaseUrl: null,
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

      const vendorRes = await sendHttpRequest(port, '/vendor/tailwindcss-browser.js', {
        Host: 'app.example.com',
      });
      expect(vendorRes.status).toBe(200);
      expect(vendorRes.body.length).toBeGreaterThan(1000);

      const indexRes = await sendHttpRequest(port, '/', {
        Host: 'app.example.com',
      });
      expect(indexRes.status).toBe(200);
      expect(indexRes.body).toContain('<div id="root">');

      const exitPromise = new Promise<number | null>((resolveExit) => {
        child.once('exit', (code) => resolveExit(code));
      });
      child.kill('SIGTERM');
      const exitCode = await exitPromise;
      expect(exitCode).toBe(0);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }
  });

  it('fails fast with exit code 1 when cloud mode is missing OPEN_CANVAS_PUBLIC_URL', async () => {
    const child = spawn(process.execPath, [DIST_SERVER_ENTRY], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        OPEN_CANVAS_MODE: 'cloud',
        OPEN_CANVAS_PUBLIC_URL: '',
        OPEN_CANVAS_DB_PATH: join(tempDir, 'invalid.db'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const exitCode = await new Promise<number | null>((resolveExit) => {
      child.once('exit', (code) => resolveExit(code));
    });

    expect(exitCode).toBe(1);
    expect(stderr).toContain('OPEN_CANVAS_PUBLIC_URL');
  });

  it('ships compiled dist/server/tailwind-worker.js and ref-counts Tailwind worker pool shutdown across startCanvasServer handles (AC-4)', async () => {
    const compiledWorker = join(REPO_ROOT, 'dist', 'server', 'tailwind-worker.js');
    expect(existsSync(compiledWorker)).toBe(true);

    await shutdownTailwindCompilerPool();
    clearCompiledCssCache();

    const s1 = await startCanvasServer({
      host: '127.0.0.1',
      port: 0,
      dbPath: join(tempDir, 'refcount-1.db'),
      env: { OPEN_CANVAS_TAILWIND_WORKERS: '2' },
    });
    const s2 = await startCanvasServer({
      host: '127.0.0.1',
      port: 0,
      dbPath: join(tempDir, 'refcount-2.db'),
      env: { OPEN_CANVAS_TAILWIND_WORKERS: '2' },
    });

    try {
      const compiled = await compileArtboardTailwindCss('<div class="p-4 bg-blue-500">Hi</div>');
      expect(compiled.eligible).toBe(true);
      expect(getTailwindCompilerPoolWorkerCount()).toBeGreaterThan(0);

      // Closing first handle must keep workers alive for second handle
      await s1.close();
      expect(getTailwindCompilerPoolWorkerCount()).toBeGreaterThan(0);

      // Listen failure cleanup must not kill workers held by s2
      await expect(
        startCanvasServer({
          host: '127.0.0.1',
          port: s2.port,
          dbPath: join(tempDir, 'refcount-fail.db'),
          env: { OPEN_CANVAS_TAILWIND_WORKERS: '2' },
        }),
      ).rejects.toThrow();
      expect(getTailwindCompilerPoolWorkerCount()).toBeGreaterThan(0);

      // Closing the last handle shuts down all worker threads
      await s2.close();
      expect(getTailwindCompilerPoolWorkerCount()).toBe(0);

      // Pool remains lazily re-usable for subsequent compiles/servers
      const s3 = await startCanvasServer({
        host: '127.0.0.1',
        port: 0,
        dbPath: join(tempDir, 'refcount-3.db'),
        env: { OPEN_CANVAS_TAILWIND_WORKERS: '1' },
      });
      try {
        clearCompiledCssCache();
        const compiledAgain = await compileArtboardTailwindCss(
          '<div class="p-6 text-emerald-500">Again</div>',
        );
        expect(compiledAgain.eligible).toBe(true);
        expect(getTailwindCompilerPoolWorkerCount()).toBe(1);
      } finally {
        await s3.close();
      }
      expect(getTailwindCompilerPoolWorkerCount()).toBe(0);
    } finally {
      await s1.close().catch(() => {});
      await s2.close().catch(() => {});
    }
  });
});
