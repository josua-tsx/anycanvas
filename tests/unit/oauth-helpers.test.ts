import { describe, expect, it } from 'vitest';
import {
  computePkceChallenge,
  generatePkcePair,
  hashOpaqueToken,
  isEmailAllowed,
  isLinkableVerifiedEmail,
  isNoreplyEmail,
  normalizeEmail,
} from '../../src/server/oauth.js';

describe('oauth helpers', () => {
  it('computes RFC 7636 Appendix B PKCE S256 challenge vector', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expected = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    expect(computePkceChallenge(verifier)).toBe(expected);
  });

  it('generates valid PKCE S256 verifier/challenge pairs', () => {
    const pair = generatePkcePair();
    expect(pair.codeChallengeMethod).toBe('S256');
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pair.codeVerifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(pair.codeChallenge).toBe(computePkceChallenge(pair.codeVerifier));
  });

  it('hashes opaque tokens deterministically as 64-char hex SHA-256', () => {
    const h1 = hashOpaqueToken('oc_pat_secret');
    const h2 = hashOpaqueToken('oc_pat_secret');
    const h3 = hashOpaqueToken('oc_pat_other');
    expect(h1).toHaveLength(64);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('normalizes emails and detects noreply / linkable verified emails', () => {
    expect(normalizeEmail('  Alice@Example.COM ')).toBe('alice@example.com');
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail('   ')).toBeNull();
    expect(normalizeEmail(null)).toBeNull();

    expect(isNoreplyEmail('12345+dev@users.noreply.github.com')).toBe(true);
    expect(isNoreplyEmail('dev@USERS.NOREPLY.GITHUB.COM')).toBe(true);
    expect(isNoreplyEmail('dev@example.com')).toBe(false);

    expect(isLinkableVerifiedEmail('alice@example.com', true)).toBe(true);
    expect(isLinkableVerifiedEmail('alice@example.com', false)).toBe(false);
    expect(isLinkableVerifiedEmail(null, true)).toBe(false);
    expect(isLinkableVerifiedEmail('12345+dev@users.noreply.github.com', true)).toBe(false);
  });

  it('enforces verified email membership when allowlist is configured', () => {
    expect(isEmailAllowed(null, false, null)).toBe(true);
    expect(isEmailAllowed('anyone@example.com', false, null)).toBe(true);

    const allowlist = new Set(['alice@example.com']);
    expect(isEmailAllowed('Alice@Example.com', true, allowlist)).toBe(true);
    expect(isEmailAllowed('alice@example.com', false, allowlist)).toBe(false);
    expect(isEmailAllowed('bob@example.com', true, allowlist)).toBe(false);
    expect(isEmailAllowed(null, true, allowlist)).toBe(false);
  });
});
