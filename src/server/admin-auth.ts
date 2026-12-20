import type { SqliteAuthStore } from './auth-store.js';
import { isLinkableVerifiedEmail, normalizeEmail } from './oauth.js';

/**
 * Checks whether a user owns at least one verified, linkable email present in `adminEmails`.
 * Evaluates both the primary `users` row and linked `oauth_accounts`, matching plan resolution.
 */
export function isVerifiedAdminUser(
  authStore: SqliteAuthStore,
  userId: string,
  adminEmails: ReadonlySet<string>,
): boolean {
  if (adminEmails.size === 0 || !userId) {
    return false;
  }

  const db = authStore.getDatabase();
  const userRow = db.prepare('SELECT email, email_verified FROM users WHERE id = ?').get(userId) as
    | { email: string | null; email_verified: number }
    | undefined;
  if (
    userRow &&
    isLinkableVerifiedEmail(userRow.email, userRow.email_verified === 1) &&
    userRow.email &&
    adminEmails.has(normalizeEmail(userRow.email) ?? '')
  ) {
    return true;
  }

  const oauthRows = db
    .prepare('SELECT email, email_verified FROM oauth_accounts WHERE user_id = ?')
    .all(userId) as Array<{ email: string | null; email_verified: number }>;
  for (const row of oauthRows) {
    if (
      isLinkableVerifiedEmail(row.email, row.email_verified === 1) &&
      row.email &&
      adminEmails.has(normalizeEmail(row.email) ?? '')
    ) {
      return true;
    }
  }

  return false;
}
