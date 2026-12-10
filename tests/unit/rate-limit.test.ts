import { describe, expect, it } from 'vitest';
import {
  extractClientIp,
  isTrustedProxyAddress,
  SlidingWindowRateLimiter,
} from '../../src/server/rate-limit.js';

describe('rate-limit & trusted proxy IP extraction', () => {
  it('identifies loopback and RFC-1918 private proxies and extracts rightmost X-Forwarded-For', () => {
    expect(isTrustedProxyAddress('127.0.0.1')).toBe(true);
    expect(isTrustedProxyAddress('::1')).toBe(true);
    expect(isTrustedProxyAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isTrustedProxyAddress('10.0.1.5')).toBe(true);
    expect(isTrustedProxyAddress('172.18.0.2')).toBe(true);
    expect(isTrustedProxyAddress('192.168.1.10')).toBe(true);
    expect(isTrustedProxyAddress('172.32.0.1')).toBe(false);
    expect(isTrustedProxyAddress('203.0.113.5')).toBe(false);

    // Trusted proxy uses rightmost X-Forwarded-For entry
    expect(extractClientIp('172.18.0.2', '198.51.100.1, 203.0.113.42')).toBe('203.0.113.42');

    // Untrusted public peer ignores spoofed X-Forwarded-For
    expect(extractClientIp('203.0.113.99', '1.2.3.4')).toBe('203.0.113.99');
  });

  it('enforces sliding-window counts, Retry-After, key isolation, and window reset', () => {
    let nowMs = 1_000_000;
    const limiter = new SlidingWindowRateLimiter({ now: () => nowMs, windowMs: 60_000 });

    expect(limiter.consume('ip:1.1.1.1', 2).allowed).toBe(true);
    nowMs += 10_000;
    expect(limiter.consume('ip:1.1.1.1', 2).allowed).toBe(true);

    const blocked = limiter.consume('ip:1.1.1.1', 2);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(49);

    // Separate key is unaffected
    expect(limiter.consume('ip:2.2.2.2', 2).allowed).toBe(true);

    // Advance past window
    nowMs += 55_000;
    expect(limiter.consume('ip:1.1.1.1', 2).allowed).toBe(true);
  });
});
