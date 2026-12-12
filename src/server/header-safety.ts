/**
 * Single source of truth for rejecting text that reaches an email header.
 *
 * Several user- or operator-controlled strings are interpolated into Resend's `from` and
 * `subject` headers: `OPEN_CANVAS_EMAIL_FROM`, a team workspace's name, and an invite
 * recipient address. Each one is validated at its own write boundary, and before this module
 * each boundary carried its own copy of the check — two testing only `/[\r\n]/`, one scanning
 * the full C0/C1 range. Validate through this predicate so a new header-bound field cannot
 * inherit the weaker rule.
 *
 * Implementation note: biome's `lint/suspicious/noControlCharactersInRegex` rejects a
 * `/[\u0000-\u001f]/` character class, so the scan reads char codes instead of using a regex.
 */
export function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}
