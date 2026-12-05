import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Hono } from 'hono';

const LOCALHOST_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i;

const VENDOR_ASSETS: Record<string, string> = {
  'tailwindcss-browser.js': 'node_modules/@tailwindcss/browser/dist/index.global.js',
  'lucide.min.js': 'node_modules/lucide/dist/umd/lucide.min.js',
};

const assetCache = new Map<string, Buffer>();

function findProjectRoot(startDir: string): string {
  let current = resolve(startDir);
  while (true) {
    if (existsSync(join(current, 'package.json'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error(`Could not locate package.json from ${startDir}`);
    }
    current = parent;
  }
}

const PROJECT_ROOT = findProjectRoot(import.meta.dirname);

function loadVendorAsset(filename: string): Buffer | null {
  const relativePath = VENDOR_ASSETS[filename];
  if (!relativePath) {
    return null;
  }
  const cached = assetCache.get(filename);
  if (cached) {
    return cached;
  }
  const fullPath = join(PROJECT_ROOT, relativePath);
  const content = readFileSync(fullPath);
  assetCache.set(filename, content);
  return content;
}

/**
 * Validates that an HTTP Host header names localhost (127.0.0.1, localhost, or [::1])
 * with an optional numeric TCP port.
 */
export function isAllowedLocalhostHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) {
    return false;
  }
  const match = LOCALHOST_HOST_RE.exec(hostHeader.trim());
  if (!match) {
    return false;
  }
  if (match[2]) {
    const port = Number(match[2].slice(1));
    return Number.isInteger(port) && port >= 1 && port <= 65535;
  }
  return true;
}

/**
 * Creates a Hono router serving local `/vendor/*` bundles over CORS.
 * Exempts `GET`/`HEAD` requests from `Origin: null` and `Sec-Fetch-Site: cross-site`
 * rejection so opaque-origin sandboxed artboard iframes can load offline scripts.
 */
export function createVendorRoutes(): Hono {
  const vendor = new Hono();

  vendor.all('/:filename', (c) => {
    if (!isAllowedLocalhostHost(c.req.header('host'))) {
      return c.text('Forbidden: non-localhost Host', 403);
    }

    const method = c.req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return c.text('Method Not Allowed', 405, { Allow: 'GET, HEAD' });
    }

    const filename = c.req.param('filename');
    const content = loadVendorAsset(filename);
    if (!content) {
      return c.text('Not Found', 404);
    }

    const headers = {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Length': String(content.byteLength),
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=3600',
    };

    return new Response(method === 'HEAD' ? null : new Uint8Array(content), {
      status: 200,
      headers,
    });
  });

  return vendor;
}

export function mountVendorRoutes(app: Hono): void {
  app.route('/vendor', createVendorRoutes());
}
