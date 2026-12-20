/**
 * Accepts a same-origin relative path. Rejects protocol-relative, absolute, and backslash URLs.
 */
export function isSafeRelativeReturnTo(value: string): boolean {
  if (value.length === 0 || value.length > 512) {
    return false;
  }
  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    value.includes('//')
  ) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) {
      return false;
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(value, 'http://localhost');
  } catch {
    return false;
  }
  return parsed.origin === 'http://localhost' && parsed.pathname.startsWith('/');
}
