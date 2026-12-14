import type { Context, MiddlewareHandler } from 'hono';
import { getRequestPrincipal } from './auth-middleware.js';
import type { ServerRuntimeConfig } from './runtime-config.js';
import { resolveWorkspaceLimits } from './workspace-quota.js';

export const RATE_LIMIT_WINDOW_MS = 60_000;

export function isTrustedProxyAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) {
    return false;
  }
  const normalized = remoteAddress.trim().replace(/^::ffff:/i, '');
  if (normalized === '127.0.0.1' || normalized === '::1') {
    return true;
  }
  const octets = normalized.split('.');
  if (octets.length !== 4) {
    return false;
  }
  const a = Number(octets[0]);
  const b = Number(octets[1]);
  if (!Number.isInteger(a) || !Number.isInteger(b)) {
    return false;
  }
  if (a === 10) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  return false;
}

export function extractClientIp(
  remoteAddress: string | undefined,
  xForwardedFor: string | undefined,
): string {
  if (isTrustedProxyAddress(remoteAddress) && xForwardedFor) {
    const parts = xForwardedFor
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const rightmost = parts[parts.length - 1];
    if (rightmost) {
      return rightmost;
    }
  }
  return remoteAddress?.trim() || 'unknown';
}

export interface RateLimitConsumeResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly now: () => number;
  private opsSincePrune = 0;

  constructor(options: { windowMs?: number; now?: () => number } = {}) {
    this.windowMs = options.windowMs ?? RATE_LIMIT_WINDOW_MS;
    this.now = options.now ?? (() => Date.now());
  }

  consume(key: string, limit: number): RateLimitConsumeResult {
    const now = this.now();
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= limit) {
      this.buckets.set(key, active);
      const oldest = active[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec,
      };
    }

    active.push(now);
    this.buckets.set(key, active);
    this.opsSincePrune += 1;
    if (this.opsSincePrune >= 256) {
      this.opsSincePrune = 0;
      this.prune(cutoff);
    }

    return {
      allowed: true,
      remaining: Math.max(0, limit - active.length),
      retryAfterSec: 0,
    };
  }

  private prune(cutoff: number): void {
    for (const [key, timestamps] of this.buckets) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
  }
}

export function getRequestRemoteAddress(c: Context): string | undefined {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress;
}

export function rateLimitExceededResponse(c: Context, retryAfterSec: number): Response {
  return c.json(
    {
      error: 'Too many requests. Please retry shortly.',
      code: 'RATE_LIMITED',
    },
    429,
    { 'Retry-After': String(retryAfterSec) },
  );
}

export function createAuthRateLimitMiddleware(
  runtimeConfig: ServerRuntimeConfig,
  limiter: SlidingWindowRateLimiter,
): MiddlewareHandler {
  return async (c, next) => {
    if (runtimeConfig.mode !== 'cloud') {
      await next();
      return;
    }
    const clientIp = extractClientIp(getRequestRemoteAddress(c), c.req.header('x-forwarded-for'));
    const res = limiter.consume(`auth:${clientIp}`, runtimeConfig.rateLimits.authPerMin);
    if (!res.allowed) {
      return rateLimitExceededResponse(c, res.retryAfterSec);
    }
    await next();
  };
}

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

export function createApiWriteRateLimitMiddleware(
  runtimeConfig: ServerRuntimeConfig,
  limiter: SlidingWindowRateLimiter,
): MiddlewareHandler {
  return async (c, next) => {
    if (runtimeConfig.mode !== 'cloud') {
      await next();
      return;
    }
    const method = c.req.method.toUpperCase();
    if (!MUTATING_METHODS.has(method)) {
      await next();
      return;
    }
    const path = c.req.path;
    if (
      path === '/api/auth/logout' ||
      path === '/api/auth/guest' ||
      path === '/api/boards/thumbnails/ensure' ||
      path.endsWith('/thumbnails/ensure') ||
      path.startsWith('/api/shares/') ||
      (method === 'DELETE' && path.startsWith('/api/auth/tokens/'))
    ) {
      await next();
      return;
    }
    const { workspaceId, workspaceKind, workspacePlan } = getRequestPrincipal(c);
    const { writesPerMin } = resolveWorkspaceLimits(runtimeConfig, workspaceKind, workspacePlan);
    const res = limiter.consume(`api-write:${workspaceId}`, writesPerMin);
    if (!res.allowed) {
      return rateLimitExceededResponse(c, res.retryAfterSec);
    }
    await next();
  };
}
