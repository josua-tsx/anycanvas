import { createHash, randomBytes } from 'node:crypto';

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
}

export function computePkceChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url');
}

export function generatePkcePair(): PkcePair {
  // 32 random bytes -> 43 base64url chars (RFC 7636 requires 43-128 chars).
  const codeVerifier = randomBytes(32).toString('base64url');
  return {
    codeVerifier,
    codeChallenge: computePkceChallenge(codeVerifier),
    codeChallengeMethod: 'S256',
  };
}

export function hashOpaqueToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export function normalizeEmail(email: string | null | undefined): string | null {
  if (typeof email !== 'string') {
    return null;
  }
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export function isNoreplyEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return normalized?.endsWith('@users.noreply.github.com') ?? false;
}

export function isLinkableVerifiedEmail(
  email: string | null | undefined,
  emailVerified: boolean,
): boolean {
  if (!emailVerified) {
    return false;
  }
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  return !isNoreplyEmail(normalized);
}

export function isEmailAllowed(
  email: string | null | undefined,
  emailVerified: boolean,
  allowedEmails: ReadonlySet<string> | null,
): boolean {
  if (allowedEmails === null) {
    return true;
  }
  if (!emailVerified) {
    return false;
  }
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return false;
  }
  return allowedEmails.has(normalized);
}
