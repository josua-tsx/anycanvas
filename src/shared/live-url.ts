export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  '127.0.0.1',
  'localhost',
  '[::1]',
  '::1',
]);

export type LiveUrlErrorCode = 'INVALID_URL' | 'FORBIDDEN_TARGET';

export type LiveUrlResolutionResult =
  | { ok: true; url: string; parsed: URL }
  | { ok: false; code: LiveUrlErrorCode; message: string };

const PROTOCOL_RELATIVE_RE = /^[\\/]{2}/;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if the hostname is an allowed loopback host
 * (`localhost`, `127.0.0.1`, `[::1]`, or `::1`).
 */
export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase());
}

function hasRawAuthorityCredentials(rawUrl: string): boolean {
  const schemeSep = rawUrl.indexOf('://');
  if (schemeSep === -1) {
    return false;
  }
  const rest = rawUrl.slice(schemeSep + 3);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  return authority.includes('@');
}

function invalidUrl(message: string): LiveUrlResolutionResult {
  return { ok: false, code: 'INVALID_URL', message };
}

function forbiddenTarget(message: string): LiveUrlResolutionResult {
  return { ok: false, code: 'FORBIDDEN_TARGET', message };
}

/**
 * Validates that `rawUrl` is a well-formed `http:` or `https:` loopback URL
 * without embedded credentials, control characters, or invalid ports (including `:0`).
 */
export function validateLoopbackUrl(rawUrl: string): LiveUrlResolutionResult {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return invalidUrl('Enter a loopback URL (e.g. http://localhost:3000).');
  }
  if (hasAsciiControlChars(trimmed)) {
    return invalidUrl('URL must not contain control characters.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return invalidUrl('Enter a valid URL starting with http:// or https://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return invalidUrl('Only http:// and https:// URLs are supported.');
  }

  if (parsed.username !== '' || parsed.password !== '' || hasRawAuthorityCredentials(trimmed)) {
    return invalidUrl('URL must not include embedded credentials.');
  }

  if (parsed.port !== '') {
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return invalidUrl('URL port must be between 1 and 65535.');
    }
  } else {
    // Reject explicit `:0` or `:65536` when URL parser normalizes or rejects
    const schemeSep = trimmed.indexOf('://');
    const rest = schemeSep === -1 ? trimmed : trimmed.slice(schemeSep + 3);
    const authorityEnd = rest.search(/[/?#]/);
    const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
    const hostPortMatch = /:(\d+)$/.exec(authority);
    if (hostPortMatch) {
      const explicitPort = Number(hostPortMatch[1]);
      if (!Number.isInteger(explicitPort) || explicitPort < 1 || explicitPort > 65535) {
        return invalidUrl('URL port must be between 1 and 65535.');
      }
    }
  }

  if (!isLoopbackHostname(parsed.hostname)) {
    return forbiddenTarget(
      'Only loopback hosts (localhost, 127.0.0.1, [::1]) are allowed in Live Compare.',
    );
  }

  return { ok: true, url: parsed.href, parsed };
}

/**
 * Resolves an optional relative `route` against a validated loopback `baseUrl`,
 * rejecting scheme-bearing or protocol-relative authority overrides.
 */
export function resolveLoopbackUrl(baseUrl: string, route?: string): LiveUrlResolutionResult {
  const base = validateLoopbackUrl(baseUrl);
  if (!base.ok) {
    return base;
  }

  if (route === undefined) {
    return base;
  }

  const trimmedRoute = route.trim();
  if (trimmedRoute.length === 0) {
    return base;
  }

  if (hasAsciiControlChars(trimmedRoute)) {
    return invalidUrl('Route must not contain control characters.');
  }

  if (PROTOCOL_RELATIVE_RE.test(trimmedRoute) || trimmedRoute.startsWith('/\\')) {
    return invalidUrl('Route must be relative to the loopback base URL.');
  }

  if (SCHEME_PREFIX_RE.test(trimmedRoute)) {
    return invalidUrl('Route must not include a URL scheme.');
  }

  let joined: URL;
  try {
    joined = new URL(trimmedRoute, base.parsed);
  } catch {
    return invalidUrl('Enter a valid relative route (e.g. /pricing or ?tab=1).');
  }

  if (joined.origin !== base.parsed.origin) {
    return invalidUrl('Route must stay on the same loopback origin.');
  }

  return validateLoopbackUrl(joined.href);
}
