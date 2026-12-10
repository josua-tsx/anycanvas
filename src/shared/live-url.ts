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

const IPV4_LITERAL_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isBlockedIpv4(hostname: string): boolean {
  const match = IPV4_LITERAL_RE.exec(hostname);
  if (!match) {
    return false;
  }
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((o) => o < 0 || o > 255)) {
    return false;
  }
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function expandIpv6Hextets(raw: string): number[] | null {
  const withoutZone = raw.split('%')[0] ?? raw;
  const parts = withoutZone.split('::');
  if (parts.length > 2) {
    return null;
  }
  const parseGroup = (group: string): number[] | null => {
    if (group === '') {
      return [];
    }
    const tokens = group.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (i === tokens.length - 1 && tok.includes('.')) {
        const ipv4 = IPV4_LITERAL_RE.exec(tok);
        if (!ipv4) {
          return null;
        }
        const octs = [Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4])];
        if (octs.some((o) => o < 0 || o > 255)) {
          return null;
        }
        out.push((octs[0]! << 8) | octs[1]!, (octs[2]! << 8) | octs[3]!);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) {
          return null;
        }
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  const head = parseGroup(parts[0] ?? '');
  if (!head) {
    return null;
  }
  if (parts.length === 1) {
    return head.length === 8 ? head : null;
  }
  const tail = parseGroup(parts[1] ?? '');
  if (!tail) {
    return null;
  }
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) {
    return null;
  }
  return [...head, ...Array<number>(missing).fill(0), ...tail];
}

function isBlockedIpv6(hostname: string): boolean {
  const bare =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (!bare.includes(':')) {
    return false;
  }
  const hextets = expandIpv6Hextets(bare);
  if (!hextets) {
    return true;
  }
  const allZero = hextets.every((h) => h === 0);
  const isLoopback = hextets.slice(0, 7).every((h) => h === 0) && hextets[7] === 1;
  const first = hextets[0]!;
  const isUla = first >= 0xfc00 && first <= 0xfdff;
  const isLinkLocal = first >= 0xfe80 && first <= 0xfebf;
  const isV4Mapped = hextets.slice(0, 5).every((h) => h === 0) && hextets[5] === 0xffff;
  if (isV4Mapped) {
    const hi = hextets[6]!;
    const lo = hextets[7]!;
    const mappedIp = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedIpv4(mappedIp);
  }
  return allZero || isLoopback || isUla || isLinkLocal;
}

function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return (
    isLoopbackHostname(lower) ||
    lower.endsWith('.localhost') ||
    isBlockedIpv4(lower) ||
    isBlockedIpv6(lower)
  );
}

/**
 * Validates that `rawUrl` is a well-formed public `https:` URL (for cloud Live Compare),
 * rejecting `http:`, embedded credentials, loopback, and private/link-local/CGNAT IP ranges.
 */
export function validatePublicHttpsPreviewUrl(rawUrl: string): LiveUrlResolutionResult {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return invalidUrl('Enter a public https:// preview URL (e.g. https://staging.example.com).');
  }
  if (hasAsciiControlChars(trimmed)) {
    return invalidUrl('URL must not contain control characters.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return invalidUrl('Enter a valid URL starting with https://.');
  }

  if (parsed.protocol !== 'https:') {
    return invalidUrl('Only public https:// URLs are allowed in cloud Live Compare.');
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

  if (isPrivateOrLoopbackHostname(parsed.hostname)) {
    return forbiddenTarget(
      'Loopback and private/link-local network addresses are not allowed in cloud Live Compare.',
    );
  }

  return { ok: true, url: parsed.href, parsed };
}

/**
 * Resolves an optional relative `route` against a validated public `https:` `baseUrl`,
 * rejecting scheme-bearing or protocol-relative authority overrides.
 */
export function resolvePublicHttpsPreviewUrl(
  baseUrl: string,
  route?: string,
): LiveUrlResolutionResult {
  const base = validatePublicHttpsPreviewUrl(baseUrl);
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
    return invalidUrl('Route must be relative to the preview base URL.');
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
    return invalidUrl('Route must stay on the same preview origin.');
  }

  return validatePublicHttpsPreviewUrl(joined.href);
}
