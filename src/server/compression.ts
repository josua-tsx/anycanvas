import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { MiddlewareHandler } from 'hono';

const gzipAsync = promisify(gzip);

const MIN_COMPRESS_BYTES = 1024;

function acceptsGzip(header: string | undefined): boolean {
  if (!header) {
    return false;
  }
  const parts = header.split(',');
  for (const part of parts) {
    const [rawCoding, ...params] = part.split(';');
    const coding = rawCoding?.trim().toLowerCase();
    if (coding !== 'gzip') {
      continue;
    }
    const qParam = params.find((p) => p.trim().toLowerCase().startsWith('q='));
    if (qParam) {
      const qValue = Number(qParam.split('=')[1]?.trim());
      if (Number.isFinite(qValue) && qValue <= 0) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function isExcludedPath(path: string): boolean {
  return (
    path === '/oc-assets' ||
    path.startsWith('/oc-assets/') ||
    path === '/vendor/fonts' ||
    path.startsWith('/vendor/fonts/') ||
    path === '/ws'
  );
}

function isCompressibleContentType(contentType: string | null): boolean {
  if (!contentType) {
    return false;
  }
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime === 'application/xml' ||
    mime === 'image/svg+xml' ||
    mime.endsWith('+json') ||
    mime.endsWith('+xml')
  );
}

function appendVaryAcceptEncoding(headers: Headers): void {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', 'Accept-Encoding');
    return;
  }
  const tokens = existing.split(',').map((t) => t.trim().toLowerCase());
  if (!tokens.includes('accept-encoding')) {
    headers.set('Vary', `${existing}, Accept-Encoding`);
  }
}

/**
 * Scoped gzip compression middleware: compresses eligible text/JSON/JS responses
 * strictly larger than 1024 bytes when `Accept-Encoding` accepts gzip, while leaving
 * `<= 1024` byte responses, `/oc-assets/*`, `/vendor/fonts/*`, and `/ws` untouched.
 */
export function createCompressionMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    await next();

    if (
      c.req.method.toUpperCase() === 'HEAD' ||
      !acceptsGzip(c.req.header('accept-encoding')) ||
      isExcludedPath(c.req.path) ||
      !c.res.body ||
      c.res.status < 200 ||
      c.res.status === 204 ||
      c.res.status === 304 ||
      c.res.headers.has('content-encoding') ||
      !isCompressibleContentType(c.res.headers.get('content-type'))
    ) {
      return;
    }

    const raw = new Uint8Array(await c.res.arrayBuffer());
    const headers = new Headers(c.res.headers);

    if (raw.byteLength <= MIN_COMPRESS_BYTES) {
      c.res = new Response(raw, {
        status: c.res.status,
        statusText: c.res.statusText,
        headers,
      });
      return;
    }

    const compressed = await gzipAsync(raw);
    headers.set('Content-Encoding', 'gzip');
    headers.set('Content-Length', String(compressed.byteLength));
    appendVaryAcceptEncoding(headers);
    // Hono's c.res setter merges headers from the previous Response; clear old Content-Length so it does not overwrite the compressed length.
    c.res.headers.delete('content-length');

    c.res = new Response(new Uint8Array(compressed), {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
  };
}
