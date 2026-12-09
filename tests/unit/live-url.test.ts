import { describe, expect, it } from 'vitest';
import {
  isLoopbackHostname,
  LOOPBACK_HOSTS,
  resolveLoopbackUrl,
  validateLoopbackUrl,
} from '../../src/shared/live-url.js';

describe('live-url loopback validation and resolution (AC-2)', () => {
  describe('LOOPBACK_HOSTS and isLoopbackHostname', () => {
    it('accepts standard loopback hostnames case-insensitively', () => {
      expect(LOOPBACK_HOSTS.has('localhost')).toBe(true);
      expect(LOOPBACK_HOSTS.has('127.0.0.1')).toBe(true);
      expect(LOOPBACK_HOSTS.has('[::1]')).toBe(true);
      expect(LOOPBACK_HOSTS.has('::1')).toBe(true);

      expect(isLoopbackHostname('localhost')).toBe(true);
      expect(isLoopbackHostname('LOCALHOST')).toBe(true);
      expect(isLoopbackHostname('127.0.0.1')).toBe(true);
      expect(isLoopbackHostname('[::1]')).toBe(true);
      expect(isLoopbackHostname('::1')).toBe(true);
    });

    it('rejects external, LAN, metadata, and subdomain hostnames', () => {
      expect(isLoopbackHostname('example.com')).toBe(false);
      expect(isLoopbackHostname('192.168.1.10')).toBe(false);
      expect(isLoopbackHostname('169.254.169.254')).toBe(false);
      expect(isLoopbackHostname('0.0.0.0')).toBe(false);
      expect(isLoopbackHostname('127.0.0.2')).toBe(false);
      expect(isLoopbackHostname('sub.localhost')).toBe(false);
      expect(isLoopbackHostname('localhost.')).toBe(false);
      expect(isLoopbackHostname('')).toBe(false);
    });
  });

  describe('validateLoopbackUrl', () => {
    it('accepts valid loopback URLs with or without explicit ports', () => {
      const cases = [
        { input: 'http://localhost:3000', expected: 'http://localhost:3000/' },
        { input: 'https://localhost:5173', expected: 'https://localhost:5173/' },
        { input: 'http://localhost', expected: 'http://localhost/' },
        { input: 'http://127.0.0.1:4000', expected: 'http://127.0.0.1:4000/' },
        { input: 'http://127.0.0.1', expected: 'http://127.0.0.1/' },
        { input: 'http://[::1]:3000', expected: 'http://[::1]:3000/' },
        { input: 'http://[::1]', expected: 'http://[::1]/' },
        { input: '  HTTP://LOCALHOST:3000/app  ', expected: 'http://localhost:3000/app' },
      ];

      for (const { input, expected } of cases) {
        const result = validateLoopbackUrl(input);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.url).toBe(expected);
        }
      }
    });

    it('rejects empty, malformed, non-HTTP(S), port :0, credentialed, and control-char URLs as INVALID_URL', () => {
      const invalidInputs = [
        '',
        '   ',
        'not a url',
        'localhost:3000',
        'file:///etc/passwd',
        'javascript:alert(1)',
        'ftp://localhost:21',
        'ws://localhost:3000',
        'http://localhost:0',
        'http://127.0.0.1:0',
        'http://[::1]:0',
        'http://localhost:65536',
        'http://user:pass@localhost:3000',
        'http://user@localhost:3000',
        'http://:pass@localhost:3000',
        'http://@localhost:3000',
        'http://localhost:3000/\nfoo',
      ];

      for (const input of invalidInputs) {
        const result = validateLoopbackUrl(input);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.code).toBe('INVALID_URL');
        }
      }
    });

    it('rejects syntactically valid non-loopback targets as FORBIDDEN_TARGET', () => {
      const forbiddenInputs = [
        'https://example.com',
        'http://192.168.1.10:3000',
        'http://169.254.169.254/latest/meta-data',
        'http://0.0.0.0:3000',
        'http://127.0.0.2:3000',
        'http://sub.localhost:3000',
      ];

      for (const input of forbiddenInputs) {
        const result = validateLoopbackUrl(input);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.code).toBe('FORBIDDEN_TARGET');
        }
      }
    });
  });

  describe('resolveLoopbackUrl', () => {
    it('joins valid relative routes onto loopback base URLs', () => {
      expect(resolveLoopbackUrl('http://localhost:3000')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/',
      });
      expect(resolveLoopbackUrl('http://localhost:3000', '')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/',
      });
      expect(resolveLoopbackUrl('http://localhost:3000', '   ')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/',
      });
      expect(resolveLoopbackUrl('http://localhost:3000', '/pricing')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/pricing',
      });
      expect(resolveLoopbackUrl('http://localhost:3000', 'pricing')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/pricing',
      });
      expect(resolveLoopbackUrl('http://localhost:3000', '?tab=billing')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/?tab=billing',
      });
      expect(resolveLoopbackUrl('http://localhost:3000', '#hero')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/#hero',
      });
      expect(
        resolveLoopbackUrl('http://localhost:3000', '/settings/profile?tab=1#top'),
      ).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/settings/profile?tab=1#top',
      });
      expect(resolveLoopbackUrl('http://localhost:3000/app/', 'dashboard')).toMatchObject({
        ok: true,
        url: 'http://localhost:3000/app/dashboard',
      });
    });

    it('rejects protocol-relative, backslash, scheme-bearing, and control-char route overrides', () => {
      const badRoutes = [
        '//example.com/path',
        '//localhost:4000/path',
        '\\\\example.com',
        '/\\example.com',
        'https://example.com',
        'http://localhost:4000',
        'javascript:alert(1)',
        'file:///etc/passwd',
        'ht\ttp://example.com',
        '/pricing\nLocation: https://example.com',
      ];

      for (const route of badRoutes) {
        const result = resolveLoopbackUrl('http://localhost:3000', route);
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.code).toBe('INVALID_URL');
        }
      }
    });

    it('propagates baseUrl validation errors', () => {
      expect(resolveLoopbackUrl('https://example.com', '/pricing')).toMatchObject({
        ok: false,
        code: 'FORBIDDEN_TARGET',
      });
      expect(resolveLoopbackUrl('', '/pricing')).toMatchObject({
        ok: false,
        code: 'INVALID_URL',
      });
    });
  });
});
