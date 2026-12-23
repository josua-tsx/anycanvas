import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type { AdminTeamUser, WorkspacePlan } from '../shared/types.js';
import type { SqliteAuthStore } from './auth-store.js';
import { isLinkableVerifiedEmail, normalizeEmail } from './oauth.js';

export type TeamAccessErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND' | 'ENV_PRO_LOCKED';

export class TeamAccessError extends Error {
  readonly code: TeamAccessErrorCode;
  readonly status: 400 | 404 | 409;

  constructor(code: TeamAccessErrorCode, message: string, status: 400 | 404 | 409) {
    super(message);
    this.name = 'TeamAccessError';
    this.code = code;
    this.status = status;
  }
}

export interface AdminTeamPlanResult {
  userId: string;
  email: string;
  plan: WorkspacePlan;
  source: 'admin_grant' | 'env_allowlist' | null;
}

function withImmediateTransaction<T>(db: DatabaseSyncType, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already closed.
    }
    throw err;
  }
}

function setOwnerWorkspacesPlanTx(
  db: DatabaseSyncType,
  ownerUserId: string,
  plan: WorkspacePlan,
  nowIso: string,
): void {
  db.prepare(
    `UPDATE workspaces
     SET plan = ?, updated_at = ?
     WHERE owner_user_id = ? AND kind IN ('personal', 'team')`,
  ).run(plan, nowIso, ownerUserId);
}

interface VerifiedEmailRow {
  email: string | null;
  email_verified: number;
}

function getVerifiedLinkableEmailsForUser(
  userRow: VerifiedEmailRow | undefined,
  oauthRows: ReadonlyArray<VerifiedEmailRow>,
): string[] {
  const seen = new Set<string>();
  const emails: string[] = [];
  const add = (row: VerifiedEmailRow | undefined) => {
    if (!row || !isLinkableVerifiedEmail(row.email, row.email_verified === 1) || !row.email) {
      return;
    }
    const norm = normalizeEmail(row.email);
    if (!norm || seen.has(norm)) {
      return;
    }
    seen.add(norm);
    emails.push(norm);
  };
  add(userRow);
  for (const row of oauthRows) {
    add(row);
  }
  return emails;
}

function findMatchedAllowlistEmail(
  verifiedEmails: ReadonlyArray<string>,
  proEmails: ReadonlySet<string>,
): string | null {
  if (proEmails.size === 0) {
    return null;
  }
  for (const email of verifiedEmails) {
    if (proEmails.has(email)) {
      return email;
    }
  }
  return null;
}

function isUserAllowlistedPro(
  db: DatabaseSyncType,
  userId: string,
  proEmails: ReadonlySet<string>,
): boolean {
  if (proEmails.size === 0) {
    return false;
  }
  const userRow = db.prepare('SELECT email, email_verified FROM users WHERE id = ?').get(userId) as
    | VerifiedEmailRow
    | undefined;
  const oauthRows = db
    .prepare('SELECT email, email_verified FROM oauth_accounts WHERE user_id = ?')
    .all(userId) as unknown as VerifiedEmailRow[];
  const verified = getVerifiedLinkableEmailsForUser(userRow, oauthRows);
  return findMatchedAllowlistEmail(verified, proEmails) !== null;
}

function findUserIdByVerifiedEmailTx(db: DatabaseSyncType, emailNorm: string): string | null {
  const userRow = db
    .prepare(
      `SELECT id, email, email_verified
       FROM users
       WHERE LOWER(email) = ? AND email_verified = 1
       LIMIT 1`,
    )
    .get(emailNorm) as { id: string; email: string | null; email_verified: number } | undefined;
  if (userRow && isLinkableVerifiedEmail(userRow.email, userRow.email_verified === 1)) {
    return userRow.id;
  }

  const oauthRow = db
    .prepare(
      `SELECT user_id, email, email_verified
       FROM oauth_accounts
       WHERE LOWER(email) = ? AND email_verified = 1
       LIMIT 1`,
    )
    .get(emailNorm) as
    | { user_id: string; email: string | null; email_verified: number }
    | undefined;
  if (oauthRow && isLinkableVerifiedEmail(oauthRow.email, oauthRow.email_verified === 1)) {
    return oauthRow.user_id;
  }
  return null;
}

export function getUserActiveProExpiresAt(
  authStore: SqliteAuthStore,
  userId: string,
  proEmails: ReadonlySet<string>,
): string | null {
  const db = authStore.getDatabase();
  if (isUserAllowlistedPro(db, userId, proEmails)) {
    return null;
  }
  const row = db.prepare('SELECT pro_expires_at, pro_source FROM users WHERE id = ?').get(userId) as
    | { pro_expires_at: string | null; pro_source: string | null }
    | undefined;
  if (!row || (row.pro_source === 'admin_grant' && row.pro_expires_at === null)) {
    return null;
  }
  if (!row.pro_expires_at) {
    return null;
  }
  const expiresMs = Date.parse(row.pro_expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= authStore.nowMs()) {
    return null;
  }
  return row.pro_expires_at;
}

export function listAdminTeamUsers(
  authStore: SqliteAuthStore,
  proEmails: ReadonlySet<string>,
): AdminTeamUser[] {
  const db = authStore.getDatabase();
  const nowMs = authStore.nowMs();

  const userRows = db
    .prepare(
      `SELECT id, name, email, email_verified, pro_expires_at, pro_source
       FROM users
       ORDER BY name COLLATE NOCASE ASC, rowid ASC`,
    )
    .all() as unknown as Array<{
    id: string;
    name: string;
    email: string | null;
    email_verified: number;
    pro_expires_at: string | null;
    pro_source: string | null;
  }>;

  const oauthRowsAll = db
    .prepare('SELECT user_id, email, email_verified FROM oauth_accounts')
    .all() as unknown as Array<{
    user_id: string;
    email: string | null;
    email_verified: number;
  }>;

  const oauthByUser = new Map<string, VerifiedEmailRow[]>();
  for (const row of oauthRowsAll) {
    const list = oauthByUser.get(row.user_id) ?? [];
    list.push({ email: row.email, email_verified: row.email_verified });
    oauthByUser.set(row.user_id, list);
  }

  const matchedAllowlistEmails = new Set<string>();
  const users: AdminTeamUser[] = [];

  for (const user of userRows) {
    const oauthRows = oauthByUser.get(user.id) ?? [];
    const verifiedEmails = getVerifiedLinkableEmailsForUser(
      { email: user.email, email_verified: user.email_verified },
      oauthRows,
    );
    const allowlistMatch = findMatchedAllowlistEmail(verifiedEmails, proEmails);

    if (allowlistMatch !== null) {
      for (const email of verifiedEmails) {
        if (proEmails.has(email)) {
          matchedAllowlistEmails.add(email);
        }
      }
      users.push({
        userId: user.id,
        name: user.name,
        email: allowlistMatch,
        source: 'env_allowlist',
        expiresAt: null,
      });
      continue;
    }

    if (user.pro_source === 'admin_grant' && user.pro_expires_at === null) {
      users.push({
        userId: user.id,
        name: user.name,
        email: verifiedEmails[0] ?? user.email ?? '',
        source: 'admin_grant',
        expiresAt: null,
      });
      continue;
    }

    if (user.pro_expires_at !== null) {
      const expiresMs = Date.parse(user.pro_expires_at);
      if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
        users.push({
          userId: user.id,
          name: user.name,
          email: verifiedEmails[0] ?? user.email ?? '',
          source: 'legacy_timed',
          expiresAt: user.pro_expires_at,
        });
      }
    }
  }

  // Append any unregistered OPEN_CANVAS_PRO_EMAILS entries not matched to a verified user/oauth_account.
  for (const rawEmail of proEmails) {
    const norm = normalizeEmail(rawEmail);
    if (!norm || matchedAllowlistEmails.has(norm)) {
      continue;
    }
    matchedAllowlistEmails.add(norm);
    users.push({
      userId: null,
      name: norm,
      email: norm,
      source: 'env_allowlist',
      expiresAt: null,
    });
  }

  const sourceOrder: Record<AdminTeamUser['source'], number> = {
    env_allowlist: 0,
    admin_grant: 1,
    legacy_timed: 2,
  };
  users.sort((a, b) => {
    const rank = sourceOrder[a.source] - sourceOrder[b.source];
    if (rank !== 0) {
      return rank;
    }
    return a.name.localeCompare(b.name) || a.email.localeCompare(b.email);
  });

  return users;
}

export function adminUpdateUserPlan(
  authStore: SqliteAuthStore,
  emailRaw: string,
  action: 'grant' | 'revoke',
  proEmails: ReadonlySet<string>,
): AdminTeamPlanResult {
  const normalized = normalizeEmail(emailRaw);
  if (!normalized) {
    throw new TeamAccessError('VALIDATION_ERROR', 'A valid email address is required.', 400);
  }

  const db = authStore.getDatabase();
  const nowIso = authStore.nowIso();

  return withImmediateTransaction(db, () => {
    const userId = findUserIdByVerifiedEmailTx(db, normalized);
    if (!userId) {
      throw new TeamAccessError('NOT_FOUND', `No verified user found for ${normalized}.`, 404);
    }

    const allowlisted = isUserAllowlistedPro(db, userId, proEmails);

    if (action === 'grant') {
      if (allowlisted) {
        return {
          userId,
          email: normalized,
          plan: 'pro',
          source: 'env_allowlist',
        };
      }
      db.prepare(
        `UPDATE users
         SET pro_expires_at = NULL, pro_source = 'admin_grant', updated_at = ?
         WHERE id = ?`,
      ).run(nowIso, userId);
      setOwnerWorkspacesPlanTx(db, userId, 'pro', nowIso);
      return {
        userId,
        email: normalized,
        plan: 'pro',
        source: 'admin_grant',
      };
    }

    if (allowlisted) {
      throw new TeamAccessError(
        'ENV_PRO_LOCKED',
        'Cannot revoke Team access for a user allowlisted in OPEN_CANVAS_PRO_EMAILS.',
        409,
      );
    }

    db.prepare(
      `UPDATE users
       SET pro_expires_at = NULL, pro_source = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(nowIso, userId);
    setOwnerWorkspacesPlanTx(db, userId, 'free', nowIso);

    return {
      userId,
      email: normalized,
      plan: 'free',
      source: null,
    };
  });
}
