import type { IncomingMessage } from 'node:http';
import type { MiddlewareHandler } from 'hono';
import { createDefaultLocalRuntimeConfig, type ServerRuntimeConfig } from './runtime-config.js';

const LOCALHOST_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i;
const LOCALHOST_ORIGIN_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * Validates that an HTTP Host header names localhost (127.0.0.1, localhost, or [::1])
 * with an optional valid TCP port (1..65535).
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
 * Validates that an Origin header names an http(s) localhost origin.
 * Rejects absent origins, `Origin: null`, and non-localhost origins.
 */
export function isAllowedLocalhostOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) {
    return false;
  }
  const trimmed = originHeader.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'null') {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.origin !== trimmed) {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  return LOCALHOST_ORIGIN_HOSTS.has(parsed.hostname.toLowerCase());
}

function isCrossSiteFetch(secFetchSiteHeader: string | undefined): boolean {
  return secFetchSiteHeader?.trim().toLowerCase() === 'cross-site';
}

export function isCloudHealthLoopbackEligible(
  config: ServerRuntimeConfig,
  method: string,
  pathname: string,
): boolean {
  return (
    config.mode === 'cloud' && pathname === '/api/health' && (method === 'GET' || method === 'HEAD')
  );
}

export function isAllowedRequestHost(
  config: ServerRuntimeConfig,
  hostHeader: string | undefined,
  options?: { allowLoopback?: boolean },
): boolean {
  if (!hostHeader) {
    return false;
  }
  if (config.mode === 'local') {
    return isAllowedLocalhostHost(hostHeader);
  }
  if (options?.allowLoopback && isAllowedLocalhostHost(hostHeader)) {
    return true;
  }
  return config.allowedHosts.has(hostHeader.trim().toLowerCase());
}

export function isAllowedRequestOrigin(
  config: ServerRuntimeConfig,
  originHeader: string | undefined,
): boolean {
  if (!originHeader) {
    return false;
  }
  if (config.mode === 'local') {
    return isAllowedLocalhostOrigin(originHeader);
  }
  const trimmed = originHeader.trim();
  if (trimmed.length === 0 || trimmed.toLowerCase() === 'null') {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.origin !== trimmed) {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  return config.allowedOrigins.has(parsed.origin);
}

function isAllowedCloudDocumentNavigation(
  config: ServerRuntimeConfig,
  method: string,
  path: string,
  secFetchMode?: string,
  secFetchDest?: string,
): boolean {
  return (
    config.mode === 'cloud' &&
    (method === 'GET' || method === 'HEAD') &&
    path !== '/api' &&
    !path.startsWith('/api/') &&
    path !== '/mcp' &&
    !path.startsWith('/mcp/') &&
    path !== '/ws' &&
    secFetchMode?.trim().toLowerCase() === 'navigate' &&
    secFetchDest?.trim().toLowerCase() === 'document'
  );
}

/**
 * Route-aware mode-scoped Host and Origin security middleware.
 */
export function createSecurityMiddleware(
  config: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
): MiddlewareHandler {
  return async (c, next) => {
    const path = c.req.path;
    const method = c.req.method.toUpperCase();

    if (
      !isAllowedRequestHost(config, c.req.header('host'), {
        allowLoopback: isCloudHealthLoopbackEligible(config, method, path),
      })
    ) {
      return c.text('Forbidden: disallowed Host', 403);
    }

    if (
      path === '/vendor' ||
      path.startsWith('/vendor/') ||
      path === '/oc-assets' ||
      path.startsWith('/oc-assets/')
    ) {
      if (method !== 'GET' && method !== 'HEAD') {
        return c.text('Method Not Allowed', 405, { Allow: 'GET, HEAD' });
      }
      await next();
      return;
    }

    const origin = c.req.header('origin');

    if (path === '/mcp' || path.startsWith('/mcp/')) {
      if (origin !== undefined && !isAllowedRequestOrigin(config, origin)) {
        return c.text('Forbidden: disallowed or null Origin', 403);
      }
      c.header('X-Content-Type-Options', 'nosniff');
      await next();
      c.res.headers.set('X-Content-Type-Options', 'nosniff');
      return;
    }

    if (
      isCrossSiteFetch(c.req.header('sec-fetch-site')) &&
      !isAllowedCloudDocumentNavigation(
        config,
        method,
        path,
        c.req.header('sec-fetch-mode'),
        c.req.header('sec-fetch-dest'),
      )
    ) {
      return c.text('Forbidden: cross-site request', 403);
    }

    if (method === 'GET' || method === 'HEAD') {
      if (origin !== undefined && !isAllowedRequestOrigin(config, origin)) {
        return c.text('Forbidden: disallowed or null Origin', 403);
      }
    } else if (!isAllowedRequestOrigin(config, origin)) {
      return c.text('Forbidden: allowed Origin required', 403);
    }

    c.header('X-Content-Type-Options', 'nosniff');
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
  };
}

export type WsUpgradeValidationResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

/**
 * Validates HTTP headers on a WebSocket upgrade request.
 */
export function validateWsUpgradeRequest(
  req: IncomingMessage,
  config: ServerRuntimeConfig = createDefaultLocalRuntimeConfig(),
): WsUpgradeValidationResult {
  const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
  if (!isAllowedRequestHost(config, host)) {
    return { ok: false, status: 403, message: 'Forbidden: disallowed Host' };
  }

  const rawSecFetchSite = req.headers['sec-fetch-site'];
  const secFetchSite = typeof rawSecFetchSite === 'string' ? rawSecFetchSite : undefined;
  if (isCrossSiteFetch(secFetchSite)) {
    return { ok: false, status: 403, message: 'Forbidden: cross-site WebSocket upgrade' };
  }

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!isAllowedRequestOrigin(config, origin)) {
    return { ok: false, status: 403, message: 'Forbidden: allowed Origin required' };
  }

  return { ok: true };
}
