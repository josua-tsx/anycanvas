import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import {
  type AuthUser,
  type AuthWorkspace,
  type OAuthProvider,
  type PersonalAccessTokenSummary,
  StoreError,
  type WorkspaceKind,
  type WorkspacePlan,
  type WorkspaceRole,
  type WorkspaceSummary,
  type WorkspaceUsage,
} from '../shared/types.js';
import {
  type AddWorkspaceMemberInput,
  type AuthStoreTeams,
  type CreateTeamWorkspaceInput,
  type CreateTeamWorkspaceResult,
  createAuthStoreTeams,
  type DeleteTeamWorkspaceInput,
  type DeleteTeamWorkspaceResult,
  mapWorkspaceRow,
  type RenameTeamWorkspaceInput,
  type SwitchSessionWorkspaceInput,
  type SwitchSessionWorkspaceResult,
} from './auth-store-teams.js';
import { hasControlCharacter } from './header-safety.js';
import { hashOpaqueToken, isLinkableVerifiedEmail, normalizeEmail } from './oauth.js';
import { quotaLimitMessage } from './quota-messages.js';
import { initializeSqliteSchema } from './store/sqlite-schema.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const GUEST_SESSION_TTL_HOURS = 24;
export const SESSION_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const PAT_LAST_USED_THROTTLE_MS = 60 * 1000;
export const MAX_PAT_LABEL_LENGTH = 80;
export const MAX_USER_DISPLAY_NAME_LENGTH = 28;

export function isGuestWorkspaceExpired(expiresAt: string | null, nowMs: number): boolean {
  return expiresAt !== null && Date.parse(expiresAt) <= nowMs;
}

interface UserRow {
  id: string;
  email: string | null;
  email_verified: number;
  name: string;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

interface WorkspaceRow {
  id: string;
  owner_user_id: string;
  name: string;
  kind?: string;
  plan?: string;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SessionRow {
  id: string;
  user_id: string;
  workspace_id: string;
  token_hash: string;
  expires_at: string;
  last_refreshed_at: string;
  created_at: string;
}

interface PatRow {
  id: string;
  user_id: string;
  workspace_id: string;
  label: string;
  token_prefix: string;
  token_hash: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  workspaceId: string;
  expiresAt: string;
  lastRefreshedAt: string;
  createdAt: string;
}

export interface CreateOAuthStateInput {
  state: string;
  provider: OAuthProvider;
  codeVerifier: string;
  nonce: string;
  ttlMs: number;
  returnTo?: string | null;
}

export interface ConsumeOAuthStateInput {
  state: string;
  provider: OAuthProvider;
  nonce: string;
}

export interface UpsertOAuthUserInput {
  provider: OAuthProvider;
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
  guestSessionToken?: string;
}

export interface UpsertOAuthUserResult {
  user: AuthUser;
  workspace: AuthWorkspace;
  createdUser: boolean;
  linkedExistingUser: boolean;
  upgradedGuestWorkspace: boolean;
  replacedGuestSessionId: string | null;
}

export interface CreateGuestWorkspaceResult {
  user: AuthUser;
  workspace: AuthWorkspace;
  session: SessionRecord;
  sessionToken: string;
}

export interface PurgeExpiredGuestWorkspacesResult {
  purgedWorkspaceIds: string[];
  revokedSessionIds: string[];
}

export interface VerifiedSessionResult {
  session: SessionRecord;
  user: AuthUser;
  workspace: AuthWorkspace;
  role: WorkspaceRole;
  refreshed: boolean;
}

export interface VerifiedPatResult {
  tokenId: string;
  userId: string;
  workspaceId: string;
  workspaceKind: WorkspaceKind;
  workspacePlan: WorkspacePlan;
}

function mapUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    emailVerified: row.email_verified === 1,
    name: row.name,
    avatarUrl: row.avatar_url,
  };
}

function mapWorkspace(row: WorkspaceRow): AuthWorkspace {
  return mapWorkspaceRow(row);
}

function mapSession(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    workspaceId: row.workspace_id,
    expiresAt: row.expires_at,
    lastRefreshedAt: row.last_refreshed_at,
    createdAt: row.created_at,
  };
}

function mapPatSummary(
  row: PatRow & { created_by_name?: string | null },
): PersonalAccessTokenSummary {
  return {
    id: row.id,
    label: row.label,
    prefix: row.token_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at ?? null,
    ...(row.created_by_name !== undefined
      ? { createdByUserId: row.user_id, createdByName: row.created_by_name ?? '' }
      : {}),
  };
}

function safeHashMatch(expectedHex: string, actualHex: string): boolean {
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(actualHex, 'hex');
  if (a.length === 0 || a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * SQLite-backed store for OAuth states, users, personal workspaces, sliding sessions,
 * Personal Access Tokens, and deduplicated workspace asset accounting.
 */
export class SqliteAuthStore {
  private readonly db: DatabaseSyncType;
  private readonly ownsDb: boolean;
  private readonly now: () => Date;
  private readonly defaultProEmails?: ReadonlySet<string>;
  private readonly teams: AuthStoreTeams;
  private closed = false;

  constructor(
    dbOrPath: string | DatabaseSyncType,
    options: { now?: () => Date; proEmails?: ReadonlySet<string> } = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.defaultProEmails = options.proEmails;
    if (typeof dbOrPath === 'string') {
      mkdirSync(dirname(dbOrPath), { recursive: true });
      this.db = new DatabaseSync(dbOrPath);
      this.ownsDb = true;
      try {
        initializeSqliteSchema(this.db);
      } catch (err) {
        this.db.close();
        throw err;
      }
    } else {
      this.db = dbOrPath;
      this.ownsDb = false;
      initializeSqliteSchema(this.db);
    }
    this.teams = createAuthStoreTeams({
      db: this.db,
      withTransaction: (fn) => this.withTransaction(fn),
      nowIso: () => this.nowIso(),
      reconcileWorkspacePlanTx: (workspace, proEmails) => {
        const effectiveProEmails = proEmails ?? this.defaultProEmails;
        const currentPlan: WorkspacePlan = workspace.plan === 'pro' ? 'pro' : 'free';
        if (effectiveProEmails === undefined && currentPlan === 'free') {
          return 'free';
        }
        const nowDate = this.now();
        return this.resolveEffectivePlanForWorkspaceTx(
          workspace.id,
          workspace.owner_user_id,
          currentPlan,
          effectiveProEmails,
          false,
          nowDate.getTime(),
          nowDate.toISOString(),
        );
      },
    });
  }

  nowMs(): number {
    return this.now().getTime();
  }

  nowIso(): string {
    return this.now().toISOString();
  }

  getDatabase(): DatabaseSyncType {
    return this.db;
  }

  private withTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback errors if already aborted.
      }
      throw err;
    }
  }

  createOAuthState(input: CreateOAuthStateInput): void {
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const expiresAt = new Date(nowDate.getTime() + input.ttlMs).toISOString();
    const stateHash = hashOpaqueToken(input.state);
    const nonceHash = hashOpaqueToken(input.nonce);

    this.withTransaction(() => {
      this.db.prepare('DELETE FROM oauth_states WHERE expires_at <= ?').run(nowIso);
      this.db
        .prepare(
          `INSERT INTO oauth_states (
           state_hash, provider, code_verifier, nonce_hash, expires_at, return_to
         ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          stateHash,
          input.provider,
          input.codeVerifier,
          nonceHash,
          expiresAt,
          input.returnTo ?? null,
        );
    });
  }

  consumeOAuthState(
    input: ConsumeOAuthStateInput,
  ): { codeVerifier: string; returnTo: string | null } | null {
    const nowIso = this.now().toISOString();
    const stateHash = hashOpaqueToken(input.state);
    const expectedNonceHash = hashOpaqueToken(input.nonce);

    const row = this.db
      .prepare(
        `DELETE FROM oauth_states
         WHERE state_hash = ?
         RETURNING provider, code_verifier, nonce_hash, expires_at, return_to`,
      )
      .get(stateHash) as
      | {
          provider: string;
          code_verifier: string;
          nonce_hash: string;
          expires_at: string;
          return_to: string | null;
        }
      | undefined;

    if (!row) {
      return null;
    }
    if (row.provider !== input.provider) {
      return null;
    }
    if (row.expires_at <= nowIso) {
      return null;
    }
    if (!safeHashMatch(row.nonce_hash, expectedNonceHash)) {
      return null;
    }
    return { codeVerifier: row.code_verifier, returnTo: row.return_to ?? null };
  }

  private resolveIncomingGuestSessionTx(
    guestSessionToken: string | undefined,
    nowMs: number,
  ): {
    sessionId: string;
    guestUserId: string;
    workspaceId: string;
    isActive: boolean;
  } | null {
    if (!guestSessionToken) {
      return null;
    }
    const tokenHash = hashOpaqueToken(guestSessionToken);
    const row = this.db
      .prepare(
        `SELECT
           s.id AS session_id,
           s.user_id AS guest_user_id,
           s.workspace_id AS workspace_id,
           s.expires_at AS session_expires_at,
           w.kind AS workspace_kind,
           w.expires_at AS workspace_expires_at
         FROM sessions s
         JOIN workspaces w ON w.id = s.workspace_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as
      | {
          session_id: string;
          guest_user_id: string;
          workspace_id: string;
          session_expires_at: string;
          workspace_kind: string;
          workspace_expires_at: string | null;
        }
      | undefined;

    if (row?.workspace_kind !== 'guest') {
      return null;
    }

    const isActive =
      Date.parse(row.session_expires_at) > nowMs &&
      !isGuestWorkspaceExpired(row.workspace_expires_at, nowMs);

    return {
      sessionId: row.session_id,
      guestUserId: row.guest_user_id,
      workspaceId: row.workspace_id,
      isActive,
    };
  }

  upsertOAuthUser(input: UpsertOAuthUserInput): UpsertOAuthUserResult {
    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const ts = nowDate.toISOString();
    const normalizedEmail = normalizeEmail(input.email);
    const emailVerifiedInt = input.emailVerified ? 1 : 0;
    const displayName = input.name.trim() || normalizedEmail || 'AnyCanvas User';

    return this.withTransaction(() => {
      const guestCtx = this.resolveIncomingGuestSessionTx(input.guestSessionToken, nowMs);
      let replacedGuestSessionId: string | null = null;

      const revokeGuestSessionIfPresent = () => {
        if (!guestCtx) {
          return;
        }
        const res = this.db.prepare('DELETE FROM sessions WHERE id = ?').run(guestCtx.sessionId);
        if (Number(res.changes) > 0) {
          replacedGuestSessionId = guestCtx.sessionId;
        }
      };

      const existingOAuth = this.db
        .prepare(
          `SELECT id, user_id FROM oauth_accounts
           WHERE provider = ? AND provider_user_id = ?`,
        )
        .get(input.provider, input.providerUserId) as { id: string; user_id: string } | undefined;

      if (existingOAuth) {
        this.db
          .prepare(
            `UPDATE oauth_accounts
             SET email = ?, email_verified = ?
             WHERE id = ?`,
          )
          .run(normalizedEmail, emailVerifiedInt, existingOAuth.id);

        if (isLinkableVerifiedEmail(normalizedEmail, input.emailVerified) && normalizedEmail) {
          this.db
            .prepare(
              `UPDATE users
               SET name = CASE WHEN name_customized = 0 THEN ? ELSE name END,
                   avatar_url = ?,
                   email = ?,
                   email_verified = 1,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(displayName, input.avatarUrl, normalizedEmail, ts, existingOAuth.user_id);
        } else {
          this.db
            .prepare(
              `UPDATE users
               SET name = CASE WHEN name_customized = 0 THEN ? ELSE name END,
                   avatar_url = ?,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(displayName, input.avatarUrl, ts, existingOAuth.user_id);
        }

        revokeGuestSessionIfPresent();

        const userRow = this.db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(existingOAuth.user_id) as unknown as UserRow;
        const workspaceRow = this.getOrCreatePersonalWorkspaceTx(userRow.id, userRow.name, ts);

        return {
          user: mapUser(userRow),
          workspace: mapWorkspace(workspaceRow),
          createdUser: false,
          linkedExistingUser: false,
          upgradedGuestWorkspace: false,
          replacedGuestSessionId,
        };
      }

      if (isLinkableVerifiedEmail(normalizedEmail, input.emailVerified) && normalizedEmail) {
        const matchedAccount = this.db
          .prepare(
            `SELECT oa.user_id AS user_id
             FROM oauth_accounts oa
             WHERE oa.email = ? AND oa.email_verified = 1
             ORDER BY oa.created_at ASC
             LIMIT 1`,
          )
          .get(normalizedEmail) as { user_id: string } | undefined;

        const matchedUserId =
          matchedAccount?.user_id ??
          (
            this.db
              .prepare(
                `SELECT id FROM users
                 WHERE email = ? AND email_verified = 1
                 ORDER BY created_at ASC
                 LIMIT 1`,
              )
              .get(normalizedEmail) as { id: string } | undefined
          )?.id;

        if (matchedUserId) {
          this.db
            .prepare(
              `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, email, email_verified, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              randomUUID(),
              matchedUserId,
              input.provider,
              input.providerUserId,
              normalizedEmail,
              emailVerifiedInt,
              ts,
            );

          revokeGuestSessionIfPresent();

          const userRow = this.db
            .prepare('SELECT * FROM users WHERE id = ?')
            .get(matchedUserId) as unknown as UserRow;
          const workspaceRow = this.getOrCreatePersonalWorkspaceTx(userRow.id, userRow.name, ts);

          return {
            user: mapUser(userRow),
            workspace: mapWorkspace(workspaceRow),
            createdUser: false,
            linkedExistingUser: true,
            upgradedGuestWorkspace: false,
            replacedGuestSessionId,
          };
        }
      }

      if (guestCtx?.isActive) {
        this.db
          .prepare(
            `UPDATE users
             SET email = ?, email_verified = ?, name = ?, avatar_url = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            normalizedEmail,
            emailVerifiedInt,
            displayName,
            input.avatarUrl,
            ts,
            guestCtx.guestUserId,
          );

        this.db
          .prepare(
            `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, email, email_verified, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            randomUUID(),
            guestCtx.guestUserId,
            input.provider,
            input.providerUserId,
            normalizedEmail,
            emailVerifiedInt,
            ts,
          );

        this.db
          .prepare(
            `UPDATE workspaces
             SET name = ?, kind = 'personal', expires_at = NULL, updated_at = ?
             WHERE id = ? AND kind = 'guest'`,
          )
          .run(`${displayName}'s Workspace`, ts, guestCtx.workspaceId);

        this.db
          .prepare(
            `UPDATE personal_access_tokens
             SET expires_at = NULL
             WHERE workspace_id = ? AND revoked_at IS NULL`,
          )
          .run(guestCtx.workspaceId);

        revokeGuestSessionIfPresent();

        const userRow = this.db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(guestCtx.guestUserId) as unknown as UserRow;
        const workspaceRow = this.db
          .prepare('SELECT * FROM workspaces WHERE id = ?')
          .get(guestCtx.workspaceId) as unknown as WorkspaceRow;

        return {
          user: mapUser(userRow),
          workspace: mapWorkspace(workspaceRow),
          createdUser: true,
          linkedExistingUser: false,
          upgradedGuestWorkspace: true,
          replacedGuestSessionId,
        };
      }

      revokeGuestSessionIfPresent();

      const userId = randomUUID();
      const workspaceId = randomUUID();

      this.db
        .prepare(
          `INSERT INTO users (id, email, email_verified, name, avatar_url, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(userId, normalizedEmail, emailVerifiedInt, displayName, input.avatarUrl, ts, ts);

      this.db
        .prepare(
          `INSERT INTO oauth_accounts (id, user_id, provider, provider_user_id, email, email_verified, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          userId,
          input.provider,
          input.providerUserId,
          normalizedEmail,
          emailVerifiedInt,
          ts,
        );

      this.db
        .prepare(
          `INSERT INTO workspaces (id, owner_user_id, name, kind, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, 'personal', NULL, ?, ?)`,
        )
        .run(workspaceId, userId, `${displayName}'s Workspace`, ts, ts);

      const userRow = this.db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as unknown as UserRow;
      const workspaceRow = this.db
        .prepare('SELECT * FROM workspaces WHERE id = ?')
        .get(workspaceId) as unknown as WorkspaceRow;

      return {
        user: mapUser(userRow),
        workspace: mapWorkspace(workspaceRow),
        createdUser: true,
        linkedExistingUser: false,
        upgradedGuestWorkspace: false,
        replacedGuestSessionId,
      };
    });
  }

  createGuestWorkspace(options: { ttlHours?: number | null } = {}): CreateGuestWorkspaceResult {
    const ttlHours = options.ttlHours === undefined ? GUEST_SESSION_TTL_HOURS : options.ttlHours;
    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const workspaceExpiresAt =
      ttlHours === null ? null : new Date(nowMs + ttlHours * 60 * 60 * 1000).toISOString();
    const sessionExpiresAt = workspaceExpiresAt ?? new Date(nowMs + SESSION_TTL_MS).toISOString();

    const userId = randomUUID();
    const workspaceId = randomUUID();
    const sessionId = randomUUID();
    const sessionToken = randomBytes(32).toString('base64url');
    const tokenHash = hashOpaqueToken(sessionToken);

    return this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (id, email, email_verified, name, avatar_url, created_at, updated_at)
           VALUES (?, NULL, 0, 'Guest', NULL, ?, ?)`,
        )
        .run(userId, nowIso, nowIso);

      this.db
        .prepare(
          `INSERT INTO workspaces (id, owner_user_id, name, kind, expires_at, created_at, updated_at)
           VALUES (?, ?, 'Guest Workspace', 'guest', ?, ?, ?)`,
        )
        .run(workspaceId, userId, workspaceExpiresAt, nowIso, nowIso);

      this.db
        .prepare(
          `INSERT INTO sessions (id, user_id, workspace_id, token_hash, expires_at, last_refreshed_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(sessionId, userId, workspaceId, tokenHash, sessionExpiresAt, nowIso, nowIso);

      const userRow = this.db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as unknown as UserRow;
      const workspaceRow = this.db
        .prepare('SELECT * FROM workspaces WHERE id = ?')
        .get(workspaceId) as unknown as WorkspaceRow;
      const sessionRow = this.db
        .prepare('SELECT * FROM sessions WHERE id = ?')
        .get(sessionId) as unknown as SessionRow;

      return {
        user: mapUser(userRow),
        workspace: mapWorkspace(workspaceRow),
        session: mapSession(sessionRow),
        sessionToken,
      };
    });
  }

  private getOrCreatePersonalWorkspaceTx(
    userId: string,
    ownerName: string,
    ts: string,
  ): WorkspaceRow {
    const existing = this.db
      .prepare(
        `SELECT * FROM workspaces
         WHERE owner_user_id = ? AND kind = 'personal'
         ORDER BY created_at ASC, rowid ASC
         LIMIT 1`,
      )
      .get(userId) as unknown as WorkspaceRow | undefined;
    if (existing) {
      return existing;
    }
    const workspaceId = randomUUID();
    this.db
      .prepare(
        `INSERT INTO workspaces (id, owner_user_id, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(workspaceId, userId, `${ownerName}'s Workspace`, ts, ts);
    return this.db
      .prepare('SELECT * FROM workspaces WHERE id = ?')
      .get(workspaceId) as unknown as WorkspaceRow;
  }

  createSession(input: { userId: string; workspaceId: string }): {
    token: string;
    session: SessionRecord;
  } {
    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const expiresAt = new Date(nowDate.getTime() + SESSION_TTL_MS).toISOString();
    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashOpaqueToken(token);
    const id = randomUUID();

    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, workspace_id, token_hash, expires_at, last_refreshed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.userId, input.workspaceId, tokenHash, expiresAt, nowIso, nowIso);

    const row = this.db
      .prepare('SELECT * FROM sessions WHERE id = ?')
      .get(id) as unknown as SessionRow;
    return { token, session: mapSession(row) };
  }

  verifySession(
    token: string,
    options: { readOnly?: boolean; proEmails?: ReadonlySet<string> } = {},
  ): VerifiedSessionResult | null {
    if (!token) {
      return null;
    }
    const readOnly = options.readOnly === true;
    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const tokenHash = hashOpaqueToken(token);

    const row = this.db
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as unknown as SessionRow | undefined;

    if (!row) {
      return null;
    }

    if (Date.parse(row.expires_at) <= nowMs) {
      if (!readOnly) {
        this.db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
      }
      return null;
    }

    const userRow = this.db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(row.user_id) as unknown as UserRow | undefined;
    const workspaceRow = this.db
      .prepare('SELECT * FROM workspaces WHERE id = ?')
      .get(row.workspace_id) as unknown as WorkspaceRow | undefined;

    if (!userRow || !workspaceRow) {
      return null;
    }

    if (workspaceRow.kind === 'guest' && isGuestWorkspaceExpired(workspaceRow.expires_at, nowMs)) {
      if (!readOnly) {
        this.db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
      }
      return null;
    }

    let resolvedWorkspaceRow = workspaceRow;
    let role: WorkspaceRole = 'owner';
    let sessionRow = row;
    if (workspaceRow.kind === 'team') {
      const member = this.db
        .prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
        .get(workspaceRow.id, userRow.id) as { role: string } | undefined;
      if (member?.role === 'owner' || member?.role === 'editor' || member?.role === 'viewer') {
        role = member.role;
      } else {
        const personal = this.db
          .prepare(
            `SELECT * FROM workspaces
             WHERE owner_user_id = ? AND kind = 'personal'
             ORDER BY created_at ASC, rowid ASC
             LIMIT 1`,
          )
          .get(userRow.id) as unknown as WorkspaceRow | undefined;
        if (!personal) {
          return null;
        }
        if (!readOnly) {
          this.db
            .prepare('UPDATE sessions SET workspace_id = ? WHERE id = ?')
            .run(personal.id, row.id);
        }
        resolvedWorkspaceRow = personal;
        sessionRow = { ...row, workspace_id: personal.id };
      }
    }

    if (resolvedWorkspaceRow.kind === 'personal' || resolvedWorkspaceRow.kind === 'team') {
      const currentPlan: WorkspacePlan = resolvedWorkspaceRow.plan === 'pro' ? 'pro' : 'free';
      if (currentPlan === 'pro') {
        const nextPlan = this.resolveEffectivePlanForWorkspaceTx(
          resolvedWorkspaceRow.id,
          resolvedWorkspaceRow.owner_user_id,
          currentPlan,
          options.proEmails ?? this.defaultProEmails,
          readOnly,
          nowMs,
          nowIso,
        );
        if (nextPlan !== currentPlan) {
          resolvedWorkspaceRow = { ...resolvedWorkspaceRow, plan: nextPlan };
        }
      }
    }

    const isGuest = resolvedWorkspaceRow.kind === 'guest';
    const canSlideSession = !isGuest || resolvedWorkspaceRow.expires_at === null;
    let activeRow = sessionRow;
    let refreshed = false;
    if (canSlideSession && !readOnly) {
      const lastRefreshedMs = Date.parse(row.last_refreshed_at);
      if (nowMs - lastRefreshedMs > SESSION_REFRESH_INTERVAL_MS) {
        const nextExpiresAt = new Date(nowMs + SESSION_TTL_MS).toISOString();
        this.db
          .prepare(
            `UPDATE sessions
             SET expires_at = ?, last_refreshed_at = ?
             WHERE id = ?`,
          )
          .run(nextExpiresAt, nowIso, row.id);
        activeRow = {
          ...sessionRow,
          expires_at: nextExpiresAt,
          last_refreshed_at: nowIso,
        };
        refreshed = true;
      }
    }

    return {
      session: mapSession(activeRow),
      user: mapUser(userRow),
      workspace: mapWorkspace(resolvedWorkspaceRow),
      role,
      refreshed,
    };
  }

  getSessionById(sessionId: string): SessionRecord | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as unknown as
      | SessionRow
      | undefined;
    return row ? mapSession(row) : null;
  }

  revokeSession(sessionId: string): boolean {
    const res = this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
    return Number(res.changes) > 0;
  }

  revokeSessionByToken(token: string): boolean {
    return this.revokeSessionByTokenReturningId(token) !== null;
  }

  revokeSessionByTokenReturningId(token: string): string | null {
    if (!token) {
      return null;
    }
    const row = this.db
      .prepare('DELETE FROM sessions WHERE token_hash = ? RETURNING id')
      .get(hashOpaqueToken(token)) as { id: string } | undefined;
    return row?.id ?? null;
  }

  createPersonalAccessToken(input: {
    userId: string;
    workspaceId: string;
    label: string;
    maxTokens: number;
    countMode?: 'active' | 'lifetime';
  }): { token: string; summary: PersonalAccessTokenSummary } {
    const label = input.label.trim();
    if (label.length === 0) {
      throw new StoreError('VALIDATION_ERROR', 'Token label must not be empty.');
    }
    if (label.length > MAX_PAT_LABEL_LENGTH) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `Token label must be ${MAX_PAT_LABEL_LENGTH} characters or fewer.`,
      );
    }

    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const ts = nowDate.toISOString();
    const token = `oc_pat_${randomBytes(24).toString('base64url')}`;
    const prefix = token.slice(0, 14);
    const tokenHash = hashOpaqueToken(token);
    const id = randomUUID();

    const row = this.withTransaction(() => {
      const workspaceRow = this.db
        .prepare('SELECT kind, expires_at FROM workspaces WHERE id = ?')
        .get(input.workspaceId) as { kind: string; expires_at: string | null } | undefined;
      if (!workspaceRow) {
        throw new StoreError('NOT_FOUND', 'Workspace not found.');
      }

      const countMode = input.countMode ?? (workspaceRow.kind === 'guest' ? 'lifetime' : 'active');
      let expiresAt: string | null = null;
      if (workspaceRow.kind === 'guest') {
        if (isGuestWorkspaceExpired(workspaceRow.expires_at, nowMs)) {
          throw new StoreError('VALIDATION_ERROR', 'Guest workspace has expired.');
        }
        expiresAt = workspaceRow.expires_at;
      }

      if (countMode === 'lifetime') {
        const lifetimeRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM personal_access_tokens
             WHERE workspace_id = ?`,
          )
          .get(input.workspaceId) as { cnt: number };
        if (lifetimeRow.cnt >= input.maxTokens) {
          throw new StoreError(
            'QUOTA_EXCEEDED',
            `Guest workspaces include ${input.maxTokens} lifetime MCP ${input.maxTokens === 1 ? 'token' : 'tokens'}. Sign in with GitHub or Google for unlimited workspace tokens.`,
          );
        }
      } else {
        const countRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM personal_access_tokens
             WHERE workspace_id = ? AND revoked_at IS NULL`,
          )
          .get(input.workspaceId) as { cnt: number };
        if (countRow.cnt >= input.maxTokens) {
          throw new StoreError(
            'QUOTA_EXCEEDED',
            quotaLimitMessage({
              subject: 'Personal Access Token',
              unit: 'active tokens',
              current: countRow.cnt,
              limit: input.maxTokens,
            }),
          );
        }
      }

      this.db
        .prepare(
          `INSERT INTO personal_access_tokens (
             id, user_id, workspace_id, label, token_prefix, token_hash, expires_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, input.userId, input.workspaceId, label, prefix, tokenHash, expiresAt, ts);

      return this.db
        .prepare('SELECT * FROM personal_access_tokens WHERE id = ?')
        .get(id) as unknown as PatRow;
    });

    return {
      token,
      summary: mapPatSummary(row),
    };
  }

  listPersonalAccessTokens(input: {
    workspaceId: string;
    userId: string;
    allMembers?: boolean;
  }): PersonalAccessTokenSummary[] {
    const rows = this.db
      .prepare(
        `SELECT p.*, u.name AS created_by_name
         FROM personal_access_tokens p
         INNER JOIN users u ON u.id = p.user_id
         WHERE p.workspace_id = ?
           AND p.revoked_at IS NULL
           AND (p.user_id = ? OR ? = 1)
         ORDER BY p.created_at DESC, p.rowid DESC`,
      )
      .all(input.workspaceId, input.userId, input.allMembers ? 1 : 0) as unknown as Array<
      PatRow & { created_by_name: string | null }
    >;
    return rows.map(mapPatSummary);
  }

  verifyPersonalAccessToken(
    token: string,
    options: { readOnly?: boolean; proEmails?: ReadonlySet<string> } = {},
  ): VerifiedPatResult | null {
    if (!token?.startsWith('oc_pat_')) {
      return null;
    }
    const readOnly = options.readOnly === true;
    const nowDate = this.now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    const tokenHash = hashOpaqueToken(token);

    const row = this.db
      .prepare(
        `SELECT * FROM personal_access_tokens
         WHERE token_hash = ? AND revoked_at IS NULL`,
      )
      .get(tokenHash) as unknown as PatRow | undefined;

    if (!row) {
      return null;
    }

    if (row.expires_at !== null && Date.parse(row.expires_at) <= nowMs) {
      return null;
    }

    const workspaceRow = this.db
      .prepare('SELECT owner_user_id, kind, plan, expires_at FROM workspaces WHERE id = ?')
      .get(row.workspace_id) as
      | { owner_user_id: string; kind: string; plan?: string; expires_at: string | null }
      | undefined;
    if (!workspaceRow) {
      return null;
    }
    const workspaceKind: WorkspaceKind | null =
      workspaceRow.kind === 'guest' ||
      workspaceRow.kind === 'personal' ||
      workspaceRow.kind === 'team'
        ? workspaceRow.kind
        : null;
    if (!workspaceKind) {
      return null;
    }
    let workspacePlan: WorkspacePlan =
      (workspaceKind === 'personal' || workspaceKind === 'team') && workspaceRow.plan === 'pro'
        ? 'pro'
        : 'free';
    if ((workspaceKind === 'personal' || workspaceKind === 'team') && workspacePlan === 'pro') {
      workspacePlan = this.resolveEffectivePlanForWorkspaceTx(
        row.workspace_id,
        workspaceRow.owner_user_id,
        workspacePlan,
        options.proEmails ?? this.defaultProEmails,
        readOnly,
        nowMs,
        nowIso,
      );
    }
    if (workspaceKind === 'guest' && isGuestWorkspaceExpired(workspaceRow.expires_at, nowMs)) {
      return null;
    }
    if (workspaceKind === 'team') {
      const member = this.db
        .prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
        .get(row.workspace_id, row.user_id) as { role: string } | undefined;
      if (member?.role !== 'owner' && member?.role !== 'editor') {
        return null;
      }
    }

    if (!readOnly) {
      const lastUsedMs = row.last_used_at ? Date.parse(row.last_used_at) : null;
      if (lastUsedMs === null || nowMs - lastUsedMs >= PAT_LAST_USED_THROTTLE_MS) {
        this.db
          .prepare('UPDATE personal_access_tokens SET last_used_at = ? WHERE id = ?')
          .run(nowIso, row.id);
      }
    }

    return {
      tokenId: row.id,
      userId: row.user_id,
      workspaceId: row.workspace_id,
      workspaceKind,
      workspacePlan,
    };
  }

  revokePersonalAccessToken(input: {
    workspaceId: string;
    tokenId: string;
    userId: string;
    anyMember?: boolean;
  }): boolean {
    const ts = this.now().toISOString();
    const res = this.db
      .prepare(
        `UPDATE personal_access_tokens
         SET revoked_at = ?
         WHERE id = ?
           AND workspace_id = ?
           AND revoked_at IS NULL
           AND (user_id = ? OR ? = 1)`,
      )
      .run(ts, input.tokenId, input.workspaceId, input.userId, input.anyMember ? 1 : 0);
    return Number(res.changes) > 0;
  }

  countActivePersonalAccessTokens(workspaceId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM personal_access_tokens
         WHERE workspace_id = ? AND revoked_at IS NULL`,
      )
      .get(workspaceId) as { cnt: number };
    return row.cnt;
  }

  countLifetimePersonalAccessTokens(workspaceId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM personal_access_tokens
         WHERE workspace_id = ?`,
      )
      .get(workspaceId) as { cnt: number };
    return row.cnt;
  }

  private deleteGuestWorkspaceTx(workspaceId: string): boolean {
    const ws = this.db
      .prepare('SELECT owner_user_id, kind FROM workspaces WHERE id = ?')
      .get(workspaceId) as { owner_user_id: string; kind: string } | undefined;
    if (ws?.kind !== 'guest') {
      return false;
    }
    this.db.prepare('DELETE FROM boards WHERE workspace_id = ?').run(workspaceId);
    this.db.prepare('DELETE FROM workspace_assets WHERE workspace_id = ?').run(workspaceId);
    this.db.prepare('DELETE FROM users WHERE id = ?').run(ws.owner_user_id);
    return true;
  }

  deleteGuestWorkspace(workspaceId: string): boolean {
    return this.withTransaction(() => this.deleteGuestWorkspaceTx(workspaceId));
  }

  purgeExpiredGuestWorkspaces(): PurgeExpiredGuestWorkspacesResult {
    const nowMs = this.nowMs();
    return this.withTransaction(() => {
      const guestRows = this.db
        .prepare("SELECT id, expires_at FROM workspaces WHERE kind = 'guest'")
        .all() as Array<{ id: string; expires_at: string | null }>;

      const purgedWorkspaceIds: string[] = [];
      const revokedSessionIds: string[] = [];

      for (const ws of guestRows) {
        if (!isGuestWorkspaceExpired(ws.expires_at, nowMs)) {
          continue;
        }
        const sessionRows = this.db
          .prepare('SELECT id FROM sessions WHERE workspace_id = ?')
          .all(ws.id) as Array<{ id: string }>;
        for (const s of sessionRows) {
          revokedSessionIds.push(s.id);
        }
        if (this.deleteGuestWorkspaceTx(ws.id)) {
          purgedWorkspaceIds.push(ws.id);
        }
      }

      return { purgedWorkspaceIds, revokedSessionIds };
    });
  }

  private resolveEffectivePlanForWorkspaceTx(
    workspaceId: string,
    ownerUserId: string,
    currentPlan: WorkspacePlan,
    proEmails: ReadonlySet<string> | undefined,
    readOnly: boolean,
    nowMs: number,
    nowIso: string,
  ): WorkspacePlan {
    let nextPlan: WorkspacePlan = currentPlan;
    if (proEmails !== undefined) {
      nextPlan = this.resolvePlanForOwnerTx(ownerUserId, proEmails, nowMs);
    } else if (currentPlan === 'pro') {
      const ownerRow = this.db
        .prepare('SELECT pro_expires_at FROM users WHERE id = ?')
        .get(ownerUserId) as { pro_expires_at: string | null } | undefined;
      if (ownerRow?.pro_expires_at) {
        const expiresMs = Date.parse(ownerRow.pro_expires_at);
        if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
          nextPlan = 'free';
        }
      }
    }
    if (nextPlan !== currentPlan && !readOnly) {
      this.db
        .prepare('UPDATE workspaces SET plan = ?, updated_at = ? WHERE id = ?')
        .run(nextPlan, nowIso, workspaceId);
    }
    return nextPlan;
  }

  private resolvePlanForOwnerTx(
    ownerUserId: string,
    proEmails: ReadonlySet<string>,
    nowMs: number = this.nowMs(),
  ): WorkspacePlan {
    const userRow = this.db
      .prepare('SELECT email, email_verified, pro_expires_at, pro_source FROM users WHERE id = ?')
      .get(ownerUserId) as
      | {
          email: string | null;
          email_verified: number;
          pro_expires_at: string | null;
          pro_source: string | null;
        }
      | undefined;
    if (userRow?.pro_source === 'admin_grant' && userRow.pro_expires_at === null) {
      return 'pro';
    }
    if (userRow?.pro_expires_at) {
      const expiresMs = Date.parse(userRow.pro_expires_at);
      if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
        return 'pro';
      }
    }
    if (proEmails.size === 0) {
      return 'free';
    }
    if (
      userRow &&
      isLinkableVerifiedEmail(userRow.email, userRow.email_verified === 1) &&
      userRow.email &&
      proEmails.has(normalizeEmail(userRow.email) ?? '')
    ) {
      return 'pro';
    }
    const oauthRows = this.db
      .prepare('SELECT email, email_verified FROM oauth_accounts WHERE user_id = ?')
      .all(ownerUserId) as Array<{ email: string | null; email_verified: number }>;
    for (const oa of oauthRows) {
      if (
        isLinkableVerifiedEmail(oa.email, oa.email_verified === 1) &&
        oa.email &&
        proEmails.has(normalizeEmail(oa.email) ?? '')
      ) {
        return 'pro';
      }
    }
    return 'free';
  }

  reconcileWorkspacePlan(workspaceId: string, proEmails: ReadonlySet<string>): WorkspacePlan {
    const ts = this.now().toISOString();
    return this.withTransaction(() => {
      const ws = this.db
        .prepare('SELECT owner_user_id, kind, plan FROM workspaces WHERE id = ?')
        .get(workspaceId) as { owner_user_id: string; kind: string; plan?: string } | undefined;
      if (ws?.kind !== 'personal' && ws?.kind !== 'team') {
        return 'free';
      }
      const nextPlan = this.resolvePlanForOwnerTx(ws.owner_user_id, proEmails);
      if (ws.plan !== nextPlan) {
        this.db
          .prepare('UPDATE workspaces SET plan = ?, updated_at = ? WHERE id = ?')
          .run(nextPlan, ts, workspaceId);
      }
      return nextPlan;
    });
  }

  reconcileOwnerWorkspacePlans(ownerUserId: string, proEmails: ReadonlySet<string>): void {
    const ts = this.now().toISOString();
    this.withTransaction(() => {
      const nextPlan = this.resolvePlanForOwnerTx(ownerUserId, proEmails);
      const rows = this.db
        .prepare(
          `SELECT id, plan FROM workspaces
           WHERE owner_user_id = ? AND kind IN ('personal', 'team')`,
        )
        .all(ownerUserId) as Array<{ id: string; plan?: string }>;
      for (const ws of rows) {
        if (ws.plan !== nextPlan) {
          this.db
            .prepare('UPDATE workspaces SET plan = ?, updated_at = ? WHERE id = ?')
            .run(nextPlan, ts, ws.id);
        }
      }
    });
  }

  reconcileAllWorkspacePlans(proEmails: ReadonlySet<string>): void {
    const ts = this.now().toISOString();
    this.withTransaction(() => {
      const rows = this.db
        .prepare(
          `SELECT id, owner_user_id, plan FROM workspaces
           WHERE kind IN ('personal', 'team')`,
        )
        .all() as Array<{ id: string; owner_user_id: string; plan?: string }>;
      for (const ws of rows) {
        const nextPlan = this.resolvePlanForOwnerTx(ws.owner_user_id, proEmails);
        if (ws.plan !== nextPlan) {
          this.db
            .prepare('UPDATE workspaces SET plan = ?, updated_at = ? WHERE id = ?')
            .run(nextPlan, ts, ws.id);
        }
      }
    });
  }

  hasWorkspaceAsset(workspaceId: string, assetKey: string): boolean {
    const row = this.db
      .prepare('SELECT 1 FROM workspace_assets WHERE workspace_id = ? AND asset_key = ?')
      .get(workspaceId, assetKey);
    return row !== undefined;
  }

  getWorkspaceAssetBytes(workspaceId: string): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(SUM(bytes), 0) AS total FROM workspace_assets WHERE workspace_id = ?',
      )
      .get(workspaceId) as { total: number };
    return row.total;
  }

  recordWorkspaceAsset(workspaceId: string, assetKey: string, bytes: number): boolean {
    const ts = this.now().toISOString();
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO workspace_assets (workspace_id, asset_key, bytes, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(workspaceId, assetKey, bytes, ts);
    const inserted = Number(res.changes) > 0;
    if (!inserted) {
      this.db
        .prepare(
          'UPDATE workspace_assets SET created_at = ? WHERE workspace_id = ? AND asset_key = ?',
        )
        .run(ts, workspaceId, assetKey);
    }
    return inserted;
  }

  listWorkspaceAssetKeys(workspaceId: string): string[] {
    const rows = this.db
      .prepare('SELECT asset_key FROM workspace_assets WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ asset_key: string }>;
    return rows.map((r) => r.asset_key);
  }

  getWorkspaceAssetCreatedAt(workspaceId: string, assetKey: string): string | null {
    const row = this.db
      .prepare('SELECT created_at FROM workspace_assets WHERE workspace_id = ? AND asset_key = ?')
      .get(workspaceId, assetKey) as { created_at: string } | undefined;
    return row?.created_at ?? null;
  }

  listOlderWorkspaceAssets(olderThanIso: string): Array<{ workspaceId: string; assetKey: string }> {
    const rows = this.db
      .prepare('SELECT workspace_id, asset_key FROM workspace_assets WHERE created_at <= ?')
      .all(olderThanIso) as Array<{ workspace_id: string; asset_key: string }>;
    return rows.map((r) => ({ workspaceId: r.workspace_id, assetKey: r.asset_key }));
  }

  deleteWorkspaceAssets(workspaceId: string, assetKeys: ReadonlyArray<string>): number {
    if (assetKeys.length === 0) {
      return 0;
    }
    return this.withTransaction(() => {
      let deleted = 0;
      const stmt = this.db.prepare(
        'DELETE FROM workspace_assets WHERE workspace_id = ? AND asset_key = ?',
      );
      for (const key of assetKeys) {
        const res = stmt.run(workspaceId, key);
        deleted += Number(res.changes);
      }
      return deleted;
    });
  }

  countGlobalWorkspaceAssetRefs(assetKey: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM workspace_assets WHERE asset_key = ?')
      .get(assetKey) as { cnt: number };
    return row.cnt;
  }

  getWorkspaceVisionContext(workspaceId: string): {
    workspaceId: string;
    workspaceKind: WorkspaceKind;
    workspacePlan: WorkspacePlan;
  } | null {
    const row = this.db
      .prepare('SELECT id, kind, plan FROM workspaces WHERE id = ?')
      .get(workspaceId) as { id: string; kind: string; plan: string } | undefined;
    if (!row) {
      return null;
    }
    const kind: WorkspaceKind =
      row.kind === 'team' ? 'team' : row.kind === 'guest' ? 'guest' : 'personal';
    const plan: WorkspacePlan = row.plan === 'pro' ? 'pro' : 'free';
    return {
      workspaceId: row.id,
      workspaceKind: kind,
      workspacePlan: plan,
    };
  }

  getWorkspaceUsage(
    _userId: string,
    workspaceId: string,
    limits: { maxBoards: number; maxArtboards: number; maxAssetBytes: number; maxTokens: number },
  ): WorkspaceUsage {
    const boardRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM boards WHERE workspace_id = ?')
      .get(workspaceId) as { cnt: number };

    return {
      boards: boardRow.cnt,
      maxBoards: limits.maxBoards,
      maxArtboards: limits.maxArtboards,
      assetBytes: this.getWorkspaceAssetBytes(workspaceId),
      maxAssetBytes: limits.maxAssetBytes,
      activeTokens: this.countActivePersonalAccessTokens(workspaceId),
      maxTokens: limits.maxTokens,
      lifetimeTokensCreated: this.countLifetimePersonalAccessTokens(workspaceId),
    };
  }

  getWorkspaceRole(workspaceId: string, userId: string): WorkspaceRole | null {
    return this.teams.getWorkspaceRole(workspaceId, userId);
  }

  assertCanManageTeam(workspaceId: string, userId: string): void {
    this.teams.assertCanManageTeam(workspaceId, userId);
  }

  listUserWorkspaces(userId: string): WorkspaceSummary[] {
    return this.teams.listUserWorkspaces(userId);
  }

  getUserPersonalWorkspace(userId: string): AuthWorkspace | null {
    return this.teams.getUserPersonalWorkspace(userId);
  }

  createTeamWorkspace(input: CreateTeamWorkspaceInput): CreateTeamWorkspaceResult {
    const personal = this.teams.getUserPersonalWorkspace(input.userId);
    const effectiveProEmails = input.proEmails ?? this.defaultProEmails;
    if (personal && effectiveProEmails !== undefined) {
      this.reconcileWorkspacePlan(personal.id, effectiveProEmails);
    }
    return this.teams.createTeamWorkspace(input);
  }

  renameTeamWorkspace(input: RenameTeamWorkspaceInput): AuthWorkspace {
    return this.teams.renameTeamWorkspace(input);
  }

  deleteTeamWorkspace(input: DeleteTeamWorkspaceInput): DeleteTeamWorkspaceResult {
    return this.teams.deleteTeamWorkspace(input);
  }

  switchSessionWorkspace(input: SwitchSessionWorkspaceInput): SwitchSessionWorkspaceResult {
    return this.teams.switchSessionWorkspace(input);
  }

  addWorkspaceMember(input: AddWorkspaceMemberInput): void {
    this.teams.addWorkspaceMember(input);
  }

  assertTeamMember(workspaceId: string, userId: string): WorkspaceRole {
    return this.teams.assertTeamMember(workspaceId, userId);
  }

  listWorkspaceMembers(workspaceId: string, userId: string) {
    return this.teams.listWorkspaceMembers(workspaceId, userId);
  }

  updateWorkspaceMemberRole(input: Parameters<AuthStoreTeams['updateWorkspaceMemberRole']>[0]) {
    return this.teams.updateWorkspaceMemberRole(input);
  }

  removeWorkspaceMember(input: Parameters<AuthStoreTeams['removeWorkspaceMember']>[0]) {
    return this.teams.removeWorkspaceMember(input);
  }

  leaveTeamWorkspace(input: Parameters<AuthStoreTeams['leaveTeamWorkspace']>[0]) {
    return this.teams.leaveTeamWorkspace(input);
  }

  listWorkspaceInvites(workspaceId: string, userId: string) {
    return this.teams.listWorkspaceInvites(workspaceId, userId);
  }

  createWorkspaceInvite(input: Parameters<AuthStoreTeams['createWorkspaceInvite']>[0]) {
    return this.teams.createWorkspaceInvite(input);
  }

  revokeWorkspaceInvite(input: Parameters<AuthStoreTeams['revokeWorkspaceInvite']>[0]) {
    return this.teams.revokeWorkspaceInvite(input);
  }

  getInvitePreview(input: Parameters<AuthStoreTeams['getInvitePreview']>[0]) {
    return this.teams.getInvitePreview(input);
  }

  acceptWorkspaceInvite(input: Parameters<AuthStoreTeams['acceptWorkspaceInvite']>[0]) {
    return this.teams.acceptWorkspaceInvite(input);
  }

  updateUserName(userId: string, name: string): AuthUser {
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_USER_DISPLAY_NAME_LENGTH) {
      throw new StoreError(
        'VALIDATION_ERROR',
        `Display name must be between 1 and ${MAX_USER_DISPLAY_NAME_LENGTH} characters.`,
      );
    }
    if (hasControlCharacter(trimmed)) {
      throw new StoreError(
        'VALIDATION_ERROR',
        'Display name must not contain line breaks or control characters.',
      );
    }
    const ts = this.nowIso();
    return this.withTransaction(() => {
      const res = this.db
        .prepare(
          `UPDATE users
           SET name = ?, name_customized = 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(trimmed, ts, userId);
      if (Number(res.changes) === 0) {
        throw new StoreError('NOT_FOUND', 'User not found.');
      }
      const userRow = this.db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(userId) as unknown as UserRow;
      return mapUser(userRow);
    });
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      if (this.ownsDb) {
        this.db.close();
      }
    }
  }
}
