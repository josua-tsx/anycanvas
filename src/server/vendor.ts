import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Hono } from 'hono';
import { BUNDLED_FONT_FACES } from '../shared/bundled-fonts.js';
import { createDefaultLocalRuntimeConfig, type ServerRuntimeConfig } from './runtime-config.js';
import { isAllowedLocalhostHost, isAllowedRequestHost } from './security.js';

export { isAllowedLocalhostHost };

const VENDOR_ASSETS = new Map<string, string>([
  ['tailwindcss-browser.js', 'node_modules/@tailwindcss/browser/dist/index.global.js'],
  ['lucide.min.js', 'node_modules/lucide/dist/umd/lucide.min.js'],
]);

const VENDOR_FONT_ASSETS = new Map<string, string>(
  BUNDLED_FONT_FACES.map((f) => [f.filename, f.packageRelativePath]),
);

const assetCache = new Map<string, Uint8Array<ArrayBuffer>>();
const fontCache = new Map<string, Uint8Array<ArrayBuffer>>();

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

function loadVendorAsset(filename: string): Uint8Array<ArrayBuffer> | null {
  const relativePath = VENDOR_ASSETS.get(filename);
  if (!relativePath) {
    return null;
  }
  const cached = assetCache.get(filename);
  if (cached) {
    return cached;
  }
  const fullPath = join(PROJECT_ROOT, relativePath);
  const content = new Uint8Array(readFileSync(fullPath));
  assetCache.set(filename, content);
  return content;
}

function loadVendorFontAsset(filename: string): Uint8Array<ArrayBuffer> | null {
  const relativePath = VENDOR_FONT_ASSETS.get(filename);
  if (!relativePath) {
    return null;
  }
  const cached = fontCache.get(filename);
  if (cached) {
    return cached;
  }
  const fullPath = join(PROJECT_ROOT, relativePath);
  const content = new Uint8Array(readFileSync(fullPath));
  fontCache.set(filename, content);
  return content;
}

export interface ResolvedVendorAsset {
  content: Uint8Array<ArrayBuffer>;
  contentType: string;
}

/**
 * Resolves a cached `/vendor/*` or `/vendor/fonts/*` asset by URL pathname.
 */
export function resolveVendorAsset(pathname: string): ResolvedVendorAsset | null {
  if (pathname.startsWith('/vendor/fonts/')) {
    const filename = pathname.slice('/vendor/fonts/'.length);
    if (!filename || filename.includes('/')) {
      return null;
    }
    const content = loadVendorFontAsset(filename);
    return content ? { content, contentType: 'font/woff2' } : null;
  }
  if (pathname.startsWith('/vendor/')) {
    const filename = pathname.slice('/vendor/'.length);
    if (!filename || filename.includes('/')) {
      return null;
    }
    const content = loadVendorAsset(filename);
    return content ? { content, contentType: 'application/javascript; charset=utf-8' } : null;
  }
  return null;
}

/**
 * Creates a Hono router serving local `/vendor/*` bundles over CORS.
 * Exempts `GET`/`HEAD` requests from `Origin: null` and `Sec-Fetch-Site: cross-site`
 * rejection so opaque-origin sandboxed artboard iframes can load offline scripts.
 */
export function createVendorRoutes(
  config: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
): Hono {
  const vendor = new Hono();

  vendor.use('*', async (c, next) => {
    if (!isAllowedRequestHost(config, c.req.header('host'))) {
      return c.text('Forbidden: disallowed Host', 403);
    }

    const method = c.req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return c.text('Method Not Allowed', 405, { Allow: 'GET, HEAD' });
    }

    await next();
  });

  vendor.get('/fonts/:filename', (c) => {
    const filename = c.req.param('filename');
    const content = loadVendorFontAsset(filename);
    if (!content) {
      return c.text('Not Found', 404);
    }

    return new Response(content, {
      status: 200,
      headers: {
        'Content-Type': 'font/woff2',
        'Content-Length': String(content.byteLength),
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  });

  vendor.get('/:filename', (c) => {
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

    return new Response(content, {
      status: 200,
      headers,
    });
  });

  return vendor;
}

export function mountVendorRoutes(
  app: Hono,
  config: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
): void {
  app.route('/vendor', createVendorRoutes(config));
}
