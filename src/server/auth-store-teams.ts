import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import {
  type AuthWorkspace,
  type InvitePreviewResponse,
  type InviteViewerKind,
  StoreError,
  type WorkspaceInvite,
  type WorkspaceKind,
  type WorkspaceMember,
  type WorkspaceRole,
  type WorkspaceSummary,
} from '../shared/types.js';
import { hasControlCharacter } from './header-safety.js';

export const MAX_TEAM_NAME_LENGTH = 80;
const EMAIL_INVITE_WINDOW_MS = 60 * 60 * 1000;
const ROLE_RANK: Record<WorkspaceRole, number> = { viewer: 0, editor: 1, owner: 2 };

export class InviteRateLimitError extends Error {
  readonly code = 'RATE_LIMITED' as const;
  readonly retryAfterSec: number;

  constructor(retryAfterSec: number) {
    super('Too many email invites for this workspace.');
    this.name = 'InviteRateLimitError';
    this.retryAfterSec = Math.max(1, retryAfterSec);
  }
}

export interface WorkspaceTableRow {
  id: string;
  owner_user_id: string;
  name: string;
  kind?: string;
  plan?: string;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateTeamWorkspaceInput {
  userId: string;
  sessionId: string;
  name: string;
  maxTeams: number;
  proEmails?: ReadonlySet<string>;
}

export interface CreateTeamWorkspaceResult {
  workspace: AuthWorkspace;
  role: 'owner';
  closedSessionIds: string[];
}

export interface RenameTeamWorkspaceInput {
  workspaceId: string;
  userId: string;
  name: string;
}

export interface DeleteTeamWorkspaceInput {
  workspaceId: string;
  actorUserId: string;
}

export interface DeleteTeamWorkspaceResult {
  fallbackWorkspaceId: string;
  closedSessionIds: string[];
}

export interface SwitchSessionWorkspaceInput {
  sessionId: string;
  userId: string;
  workspaceId: string;
}

export interface SwitchSessionWorkspaceResult {
  workspace: AuthWorkspace;
  role: WorkspaceRole;
  closedSessionIds: string[];
}

export interface AddWorkspaceMemberInput {
  workspaceId: string;
  userId: string;
  role: 'editor' | 'viewer';
}

export type InvitePreviewLookupResult =
  | { status: 'open'; preview: InvitePreviewResponse }
  | { status: 'expired'; workspaceName: string }
  | { status: 'invalid' };

interface AuthStoreTeamsContext {
  readonly db: DatabaseSyncType;
  withTransaction<T>(fn: () => T): T;
  nowIso(): string;
  reconcileWorkspacePlanTx?: (
    workspace: WorkspaceTableRow,
    proEmails: ReadonlySet<string> | undefined,
  ) => 'free' | 'pro';
}

interface SessionPointer {
  id: string;
  user_id: string;
  workspace_id: string;
}

function isWorkspaceRole(value: string): value is WorkspaceRole {
  return value === 'owner' || value === 'editor' || value === 'viewer';
}

export function mapWorkspaceRow(row: WorkspaceTableRow): AuthWorkspace {
  let kind: WorkspaceKind = 'personal';
  if (row.kind === 'guest') {
    kind = 'guest';
  } else if (row.kind === 'team') {
    kind = 'team';
  }
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    name: row.name,
    kind,
    plan: row.plan === 'pro' ? 'pro' : 'free',
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeTeamName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_TEAM_NAME_LENGTH) {
    throw new StoreError(
      'VALIDATION_ERROR',
      `Workspace name must be between 1 and ${MAX_TEAM_NAME_LENGTH} characters.`,
    );
  }
  // The name is interpolated into the Resend invite `subject` header, so interior CR/LF and
  // other control characters (which survive `trim()`) are rejected at the write boundary.
  if (hasControlCharacter(trimmed)) {
    throw new StoreError(
      'VALIDATION_ERROR',
      'Workspace name must not contain line breaks or control characters.',
    );
  }
  return trimmed;
}

function loadWorkspace(db: DatabaseSyncType, workspaceId: string): WorkspaceTableRow | undefined {
  return db.prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId) as unknown as
    | WorkspaceTableRow
    | undefined;
}

function loadPersonalWorkspace(
  db: DatabaseSyncType,
  userId: string,
): WorkspaceTableRow | undefined {
  return db
    .prepare(
      `SELECT * FROM workspaces
       WHERE owner_user_id = ? AND kind = 'personal'
       ORDER BY created_at ASC, rowid ASC
       LIMIT 1`,
    )
    .get(userId) as unknown as WorkspaceTableRow | undefined;
}

export function createAuthStoreTeams(ctx: AuthStoreTeamsContext) {
  const { db } = ctx;

  const getWorkspaceRole = (workspaceId: string, userId: string): WorkspaceRole | null => {
    const workspace = db
      .prepare('SELECT owner_user_id, kind FROM workspaces WHERE id = ?')
      .get(workspaceId) as { owner_user_id: string; kind: string } | undefined;
    if (!workspace) {
      return null;
    }
    if (workspace.kind === 'personal' || workspace.kind === 'guest') {
      return workspace.owner_user_id === userId ? 'owner' : null;
    }
    if (workspace.kind !== 'team') {
      return null;
    }
    const member = db
      .prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?')
      .get(workspaceId, userId) as { role: string } | undefined;
    if (!member || !isWorkspaceRole(member.role)) {
      return null;
    }
    return member.role;
  };

  const assertTeamMember = (workspaceId: string, userId: string): WorkspaceRole => {
    const role = getWorkspaceRole(workspaceId, userId);
    if (!role) {
      throw new StoreError('NOT_FOUND', 'Workspace not found.');
    }
    const workspace = loadWorkspace(db, workspaceId);
    if (workspace?.kind !== 'team') {
      throw new StoreError('VALIDATION_ERROR', 'Only team workspaces support this action.');
    }
    return role;
  };

  const assertCanManageTeam = (workspaceId: string, userId: string): void => {
    const role = assertTeamMember(workspaceId, userId);
    if (role !== 'owner') {
      throw new StoreError('FORBIDDEN', 'Only the team owner can change this workspace.');
    }
  };

  const memberCount = (workspaceId: string, kind: string): number => {
    if (kind !== 'team') {
      return 1;
    }
    const row = db
      .prepare('SELECT COUNT(*) AS cnt FROM workspace_members WHERE workspace_id = ?')
      .get(workspaceId) as { cnt: number };
    return row.cnt;
  };

  const toSummary = (row: WorkspaceTableRow, role: WorkspaceRole): WorkspaceSummary => {
    const workspace = mapWorkspaceRow(row);
    return {
      id: workspace.id,
      name: workspace.name,
      kind: workspace.kind,
      plan: workspace.plan,
      role,
      memberCount: memberCount(workspace.id, workspace.kind),
    };
  };

  const listUserWorkspaces = (userId: string): WorkspaceSummary[] => {
    const owned = db
      .prepare(
        `SELECT * FROM workspaces
         WHERE owner_user_id = ? AND kind IN ('personal', 'guest')
         ORDER BY CASE kind WHEN 'personal' THEN 0 ELSE 1 END, created_at ASC, rowid ASC`,
      )
      .all(userId) as unknown as WorkspaceTableRow[];
    const teams = db
      .prepare(
        `SELECT w.* FROM workspace_members m
         INNER JOIN workspaces w ON w.id = m.workspace_id
         WHERE m.user_id = ? AND w.kind = 'team'
         ORDER BY w.created_at ASC, w.rowid ASC`,
      )
      .all(userId) as unknown as WorkspaceTableRow[];
    return [
      ...owned.map((row) => toSummary(row, 'owner')),
      ...teams.map((row) => toSummary(row, getWorkspaceRole(row.id, userId) ?? 'viewer')),
    ];
  };

  const getUserPersonalWorkspace = (userId: string): AuthWorkspace | null => {
    const row = loadPersonalWorkspace(db, userId);
    return row ? mapWorkspaceRow(row) : null;
  };

  const requireSession = (sessionId: string, userId: string): SessionPointer => {
    const session = db
      .prepare('SELECT id, user_id, workspace_id FROM sessions WHERE id = ?')
      .get(sessionId) as SessionPointer | undefined;
    if (!session || session.user_id !== userId) {
      throw new StoreError('NOT_FOUND', 'Session not found.');
    }
    return session;
  };

  const createTeamWorkspace = (input: CreateTeamWorkspaceInput): CreateTeamWorkspaceResult => {
    const name = normalizeTeamName(input.name);
    return ctx.withTransaction(() => {
      requireSession(input.sessionId, input.userId);
      const personal = loadPersonalWorkspace(db, input.userId);
      const effectivePlan = personal
        ? ctx.reconcileWorkspacePlanTx
          ? ctx.reconcileWorkspacePlanTx(personal, input.proEmails)
          : personal.plan
        : 'free';
      if (effectivePlan !== 'pro') {
        throw new StoreError(
          'QUOTA_EXCEEDED',
          'A Team plan is required to create a team workspace.',
        );
      }
      const owned = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM workspaces
           WHERE owner_user_id = ? AND kind = 'team'`,
        )
        .get(input.userId) as { cnt: number };
      if (owned.cnt >= input.maxTeams) {
        throw new StoreError(
          'QUOTA_EXCEEDED',
          `You can own at most ${input.maxTeams} team workspaces.`,
        );
      }

      const ts = ctx.nowIso();
      const workspaceId = randomUUID();
      db.prepare(
        `INSERT INTO workspaces (id, owner_user_id, name, kind, plan, created_at, updated_at)
         VALUES (?, ?, ?, 'team', 'pro', ?, ?)`,
      ).run(workspaceId, input.userId, name, ts, ts);
      db.prepare(
        `INSERT INTO workspace_members (workspace_id, user_id, role, created_at, updated_at)
         VALUES (?, ?, 'owner', ?, ?)`,
      ).run(workspaceId, input.userId, ts, ts);
      db.prepare('UPDATE sessions SET workspace_id = ? WHERE id = ?').run(
        workspaceId,
        input.sessionId,
      );

      const row = loadWorkspace(db, workspaceId);
      if (!row) {
        throw new StoreError('NOT_FOUND', 'Workspace not found.');
      }
      return {
        workspace: mapWorkspaceRow(row),
        role: 'owner',
        closedSessionIds: [input.sessionId],
      };
    });
  };

  const renameTeamWorkspace = (input: RenameTeamWorkspaceInput): AuthWorkspace => {
    const name = normalizeTeamName(input.name);
    return ctx.withTransaction(() => {
      assertCanManageTeam(input.workspaceId, input.userId);
      const ts = ctx.nowIso();
      db.prepare('UPDATE workspaces SET name = ?, updated_at = ? WHERE id = ?').run(
        name,
        ts,
        input.workspaceId,
      );
      const row = loadWorkspace(db, input.workspaceId);
      if (!row) {
        throw new StoreError('NOT_FOUND', 'Workspace not found.');
      }
      return mapWorkspaceRow(row);
    });
  };

  const deleteTeamWorkspace = (input: DeleteTeamWorkspaceInput): DeleteTeamWorkspaceResult => {
    return ctx.withTransaction(() => {
      assertCanManageTeam(input.workspaceId, input.actorUserId);
      const actorPersonal = loadPersonalWorkspace(db, input.actorUserId);
      if (!actorPersonal) {
        throw new StoreError('NOT_FOUND', 'Personal workspace not found.');
      }

      const sessions = db
        .prepare('SELECT id, user_id, workspace_id FROM sessions WHERE workspace_id = ?')
        .all(input.workspaceId) as unknown as SessionPointer[];
      const closedSessionIds: string[] = [];
      for (const session of sessions) {
        const personal =
          session.user_id === input.actorUserId
            ? actorPersonal
            : loadPersonalWorkspace(db, session.user_id);
        if (!personal) {
          throw new StoreError('NOT_FOUND', 'Personal workspace not found.');
        }
        db.prepare('UPDATE sessions SET workspace_id = ? WHERE id = ?').run(
          personal.id,
          session.id,
        );
        closedSessionIds.push(session.id);
      }

      db.prepare('DELETE FROM boards WHERE workspace_id = ?').run(input.workspaceId);
      db.prepare('DELETE FROM workspaces WHERE id = ?').run(input.workspaceId);

      return {
        fallbackWorkspaceId: actorPersonal.id,
        closedSessionIds,
      };
    });
  };

  const switchSessionWorkspace = (
    input: SwitchSessionWorkspaceInput,
  ): SwitchSessionWorkspaceResult => {
    return ctx.withTransaction(() => {
      const session = requireSession(input.sessionId, input.userId);
      const current = db
        .prepare('SELECT kind FROM workspaces WHERE id = ?')
        .get(session.workspace_id) as { kind: string } | undefined;
      if (current?.kind === 'guest') {
        throw new StoreError('FORBIDDEN', 'Guests cannot switch workspaces.');
      }
      const role = getWorkspaceRole(input.workspaceId, input.userId);
      if (!role) {
        throw new StoreError('NOT_FOUND', 'Workspace not found.');
      }
      db.prepare('UPDATE sessions SET workspace_id = ? WHERE id = ?').run(
        input.workspaceId,
        input.sessionId,
      );
      const row = loadWorkspace(db, input.workspaceId);
      if (!row) {
        throw new StoreError('NOT_FOUND', 'Workspace not found.');
      }
      return {
        workspace: mapWorkspaceRow(row),
        role,
        closedSessionIds: [input.sessionId],
      };
    });
  };

  const addWorkspaceMember = (input: AddWorkspaceMemberInput): void => {
    ctx.withTransaction(() => {
      const workspace = loadWorkspace(db, input.workspaceId);
      if (workspace?.kind !== 'team') {
        throw new StoreError('VALIDATION_ERROR', 'Only team workspaces support this action.');
      }
      const existing = getWorkspaceRole(input.workspaceId, input.userId);
      if (existing) {
        throw new StoreError('VALIDATION_ERROR', 'User is already a member of this workspace.');
      }
      const user = db.prepare('SELECT id FROM users WHERE id = ?').get(input.userId);
      if (!user) {
        throw new StoreError('NOT_FOUND', 'User not found.');
      }
      const ts = ctx.nowIso();
      db.prepare(
        `INSERT INTO workspace_members (workspace_id, user_id, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(input.workspaceId, input.userId, input.role, ts, ts);
    });
  };

  const revokeTeamPats = (workspaceId: string, userId: string): void => {
    db.prepare(
      `UPDATE personal_access_tokens
       SET revoked_at = ?
       WHERE workspace_id = ? AND user_id = ? AND revoked_at IS NULL`,
    ).run(ctx.nowIso(), workspaceId, userId);
  };

  const listTeamSessionIds = (workspaceId: string, userId: string): string[] => {
    const rows = db
      .prepare('SELECT id FROM sessions WHERE workspace_id = ? AND user_id = ?')
      .all(workspaceId, userId) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  };

  const moveUserSessionsHome = (
    workspaceId: string,
    userId: string,
  ): { personalWorkspaceId: string; closedSessionIds: string[] } => {
    const personal = loadPersonalWorkspace(db, userId);
    if (!personal) {
      throw new StoreError('NOT_FOUND', 'Personal workspace not found.');
    }
    const closedSessionIds = listTeamSessionIds(workspaceId, userId);
    for (const sessionId of closedSessionIds) {
      db.prepare('UPDATE sessions SET workspace_id = ? WHERE id = ?').run(personal.id, sessionId);
    }
    return { personalWorkspaceId: personal.id, closedSessionIds };
  };

  const listWorkspaceMembers = (workspaceId: string, userId: string): WorkspaceMember[] => {
    assertTeamMember(workspaceId, userId);
    const rows = db
      .prepare(
        `SELECT m.user_id, m.role, m.created_at, u.name, u.email, u.avatar_url
         FROM workspace_members m
         INNER JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id = ?
         ORDER BY m.created_at ASC, m.rowid ASC`,
      )
      .all(workspaceId) as Array<{
      user_id: string;
      role: string;
      created_at: string;
      name: string;
      email: string | null;
      avatar_url: string | null;
    }>;
    return rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
      avatarUrl: row.avatar_url,
      role: isWorkspaceRole(row.role) ? row.role : 'viewer',
      joinedAt: row.created_at,
    }));
  };

  const updateWorkspaceMemberRole = (input: {
    workspaceId: string;
    actorUserId: string;
    targetUserId: string;
    role: 'editor' | 'viewer';
  }): { role: WorkspaceRole; closedSessionIds: string[] } => {
    return ctx.withTransaction(() => {
      assertCanManageTeam(input.workspaceId, input.actorUserId);
      if (input.actorUserId === input.targetUserId) {
        throw new StoreError('VALIDATION_ERROR', 'You cannot change your own role.');
      }
      const current = getWorkspaceRole(input.workspaceId, input.targetUserId);
      if (!current) {
        throw new StoreError('NOT_FOUND', 'Member not found.');
      }
      if (current === 'owner') {
        throw new StoreError('VALIDATION_ERROR', 'The team owner role cannot be changed.');
      }
      if (current === input.role) {
        return { role: current, closedSessionIds: [] };
      }
      const ts = ctx.nowIso();
      db.prepare(
        `UPDATE workspace_members
         SET role = ?, updated_at = ?
         WHERE workspace_id = ? AND user_id = ?`,
      ).run(input.role, ts, input.workspaceId, input.targetUserId);
      if (input.role === 'viewer') {
        revokeTeamPats(input.workspaceId, input.targetUserId);
      }
      return {
        role: input.role,
        closedSessionIds: listTeamSessionIds(input.workspaceId, input.targetUserId),
      };
    });
  };

  const removeWorkspaceMember = (input: {
    workspaceId: string;
    actorUserId: string;
    targetUserId: string;
  }): { closedSessionIds: string[]; workspaceName: string } => {
    return ctx.withTransaction(() => {
      assertCanManageTeam(input.workspaceId, input.actorUserId);
      if (input.actorUserId === input.targetUserId) {
        throw new StoreError('VALIDATION_ERROR', 'You cannot remove yourself.');
      }
      const current = getWorkspaceRole(input.workspaceId, input.targetUserId);
      if (!current) {
        throw new StoreError('NOT_FOUND', 'Member not found.');
      }
      if (current === 'owner') {
        throw new StoreError('VALIDATION_ERROR', 'The team owner cannot be removed.');
      }
      const workspace = loadWorkspace(db, input.workspaceId);
      revokeTeamPats(input.workspaceId, input.targetUserId);
      const moved = moveUserSessionsHome(input.workspaceId, input.targetUserId);
      db.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?').run(
        input.workspaceId,
        input.targetUserId,
      );
      return {
        closedSessionIds: moved.closedSessionIds,
        workspaceName: workspace?.name ?? '',
      };
    });
  };

  const leaveTeamWorkspace = (input: {
    workspaceId: string;
    userId: string;
  }): { fallbackWorkspaceId: string; closedSessionIds: string[] } => {
    return ctx.withTransaction(() => {
      const role = assertTeamMember(input.workspaceId, input.userId);
      if (role === 'owner') {
        throw new StoreError('VALIDATION_ERROR', 'The team owner cannot leave.');
      }
      revokeTeamPats(input.workspaceId, input.userId);
      const moved = moveUserSessionsHome(input.workspaceId, input.userId);
      db.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?').run(
        input.workspaceId,
        input.userId,
      );
      return {
        fallbackWorkspaceId: moved.personalWorkspaceId,
        closedSessionIds: moved.closedSessionIds,
      };
    });
  };

  interface InviteRow {
    id: string;
    workspace_id: string;
    token: string;
    role: string;
    invited_email: string | null;
    max_uses: number | null;
    uses_count: number;
    expires_at: string;
    revoked_at: string | null;
    created_at: string;
  }

  const mapInvite = (row: InviteRow): WorkspaceInvite => ({
    id: row.id,
    workspaceId: row.workspace_id,
    token: row.token,
    role: row.role === 'editor' ? 'editor' : 'viewer',
    invitedEmail: row.invited_email,
    maxUses: row.max_uses,
    usesCount: row.uses_count,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  });

  const inviteIsOpen = (row: InviteRow, nowIso: string): boolean => {
    if (row.revoked_at !== null || row.expires_at <= nowIso) {
      return false;
    }
    return row.max_uses === null || row.uses_count < row.max_uses;
  };

  const listWorkspaceInvites = (workspaceId: string, userId: string): WorkspaceInvite[] => {
    assertCanManageTeam(workspaceId, userId);
    const nowIso = ctx.nowIso();
    const rows = db
      .prepare(
        `SELECT * FROM workspace_invites
         WHERE workspace_id = ?
           AND revoked_at IS NULL
           AND expires_at > ?
           AND (max_uses IS NULL OR uses_count < max_uses)
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all(workspaceId, nowIso) as unknown as InviteRow[];
    return rows.map(mapInvite);
  };

  const createWorkspaceInvite = (input: {
    workspaceId: string;
    userId: string;
    role: 'editor' | 'viewer';
    email: string | null;
    expiresInDays: number;
    emailCap: number | null;
  }): WorkspaceInvite => {
    if (
      !Number.isInteger(input.expiresInDays) ||
      input.expiresInDays < 1 ||
      input.expiresInDays > 90
    ) {
      throw new StoreError('VALIDATION_ERROR', 'expiresInDays must be an integer from 1 to 90.');
    }
    return ctx.withTransaction(() => {
      assertCanManageTeam(input.workspaceId, input.userId);
      const nowIso = ctx.nowIso();
      if (input.email && input.emailCap !== null) {
        const windowStart = new Date(Date.parse(nowIso) - EMAIL_INVITE_WINDOW_MS).toISOString();
        const recent = db
          .prepare(
            `SELECT created_at FROM workspace_invites
             WHERE workspace_id = ? AND invited_email IS NOT NULL AND created_at > ?
             ORDER BY created_at ASC`,
          )
          .all(input.workspaceId, windowStart) as Array<{ created_at: string }>;
        if (recent.length >= input.emailCap) {
          const oldestMs = Date.parse(recent[0]?.created_at ?? nowIso);
          const retryAfterSec = Math.ceil(
            (oldestMs + EMAIL_INVITE_WINDOW_MS - Date.parse(nowIso)) / 1000,
          );
          throw new InviteRateLimitError(retryAfterSec);
        }
      }
      const expiresAt = new Date(
        Date.parse(nowIso) + input.expiresInDays * 86_400_000,
      ).toISOString();
      const id = randomUUID();
      const token = randomBytes(32).toString('base64url');
      db.prepare(
        `INSERT INTO workspace_invites (
           id, workspace_id, token, role, created_by_user_id, invited_email,
           max_uses, uses_count, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      ).run(
        id,
        input.workspaceId,
        token,
        input.role,
        input.userId,
        input.email,
        input.email === null ? null : 1,
        expiresAt,
        nowIso,
      );
      const row = db.prepare('SELECT * FROM workspace_invites WHERE id = ?').get(id) as unknown as
        | InviteRow
        | undefined;
      if (!row) {
        throw new StoreError('NOT_FOUND', 'Invite not found.');
      }
      return mapInvite(row);
    });
  };

  const revokeWorkspaceInvite = (input: {
    workspaceId: string;
    userId: string;
    inviteId: string;
  }): void => {
    ctx.withTransaction(() => {
      assertCanManageTeam(input.workspaceId, input.userId);
      const res = db
        .prepare(
          `UPDATE workspace_invites
           SET revoked_at = ?
           WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL`,
        )
        .run(ctx.nowIso(), input.inviteId, input.workspaceId);
      if (Number(res.changes) === 0) {
        throw new StoreError('NOT_FOUND', 'Invite not found.');
      }
    });
  };

  const loadInviteByToken = (token: string): InviteRow | undefined => {
    return db.prepare('SELECT * FROM workspace_invites WHERE token = ?').get(token) as unknown as
      | InviteRow
      | undefined;
  };

  const getInvitePreview = (input: {
    token: string;
    userId: string | null;
    viewerKind: InviteViewerKind;
  }): InvitePreviewLookupResult => {
    const row = loadInviteByToken(input.token);
    if (!row) {
      return { status: 'invalid' };
    }
    const workspace = loadWorkspace(db, row.workspace_id);
    if (workspace?.kind !== 'team') {
      return { status: 'invalid' };
    }
    if (!inviteIsOpen(row, ctx.nowIso())) {
      return { status: 'expired', workspaceName: workspace.name };
    }
    const alreadyMember =
      input.userId !== null && getWorkspaceRole(workspace.id, input.userId) !== null;
    return {
      status: 'open',
      preview: {
        workspaceName: workspace.name,
        role: row.role === 'editor' ? 'editor' : 'viewer',
        expiresAt: row.expires_at,
        alreadyMember,
        viewerKind: input.viewerKind,
      },
    };
  };

  const acceptWorkspaceInvite = (input: {
    token: string;
    userId: string;
    sessionId: string;
    maxMembers: number;
  }): {
    workspace: AuthWorkspace;
    role: WorkspaceRole;
    alreadyMember: boolean;
    closedSessionIds: string[];
  } => {
    return ctx.withTransaction(() => {
      const row = loadInviteByToken(input.token);
      const nowIso = ctx.nowIso();
      if (!row || row.revoked_at !== null || row.expires_at <= nowIso) {
        throw new StoreError('NOT_FOUND', 'Invite not found.');
      }
      const session = requireSession(input.sessionId, input.userId);
      const currentWorkspace = db
        .prepare('SELECT kind FROM workspaces WHERE id = ?')
        .get(session.workspace_id) as { kind: string } | undefined;
      if (currentWorkspace?.kind === 'guest') {
        throw new StoreError('FORBIDDEN', 'Guests cannot join a team workspace.');
      }
      const workspace = loadWorkspace(db, row.workspace_id);
      if (workspace?.kind !== 'team') {
        throw new StoreError('NOT_FOUND', 'Invite not found.');
      }
      const inviteRole: 'editor' | 'viewer' = row.role === 'editor' ? 'editor' : 'viewer';
      const currentRole = getWorkspaceRole(workspace.id, input.userId);
      const usesRemaining = row.max_uses === null || row.uses_count < row.max_uses;

      if (currentRole && ROLE_RANK[currentRole] >= ROLE_RANK[inviteRole]) {
        db.prepare('UPDATE sessions SET workspace_id = ? WHERE id = ?').run(
          workspace.id,
          input.sessionId,
        );
        return {
          workspace: mapWorkspaceRow(workspace),
          role: currentRole,
          alreadyMember: true,
          closedSessionIds: [input.sessionId],
        };
      }

      if (!usesRemaining) {
        throw new StoreError('NOT_FOUND', 'Invite not found.');
      }

      if (currentRole) {
        db.prepare(
          `UPDATE workspace_members
           SET role = ?, updated_at = ?
           WHERE workspace_id = ? AND user_id = ?`,
        ).run(inviteRole, nowIso, workspace.id, input.userId);
      } else {
        const count = db
          .prepare('SELECT COUNT(*) AS cnt FROM workspace_members WHERE workspace_id = ?')
          .get(workspace.id) as { cnt: number };
        if (count.cnt >= input.maxMembers) {
          throw new StoreError('QUOTA_EXCEEDED', 'This team is full.');
        }
        db.prepare(
          `INSERT INTO workspace_members (workspace_id, user_id, role, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(workspace.id, input.userId, inviteRole, nowIso, nowIso);
      }

      db.prepare('UPDATE workspace_invites SET uses_count = uses_count + 1 WHERE id = ?').run(
        row.id,
      );
      db.prepare('UPDATE sessions SET workspace_id = ? WHERE id = ?').run(
        workspace.id,
        input.sessionId,
      );
      return {
        workspace: mapWorkspaceRow(workspace),
        role: inviteRole,
        alreadyMember: false,
        closedSessionIds: [input.sessionId],
      };
    });
  };

  return {
    getWorkspaceRole,
    assertTeamMember,
    assertCanManageTeam,
    listUserWorkspaces,
    getUserPersonalWorkspace,
    createTeamWorkspace,
    renameTeamWorkspace,
    deleteTeamWorkspace,
    switchSessionWorkspace,
    addWorkspaceMember,
    listWorkspaceMembers,
    updateWorkspaceMemberRole,
    removeWorkspaceMember,
    leaveTeamWorkspace,
    listWorkspaceInvites,
    createWorkspaceInvite,
    revokeWorkspaceInvite,
    getInvitePreview,
    acceptWorkspaceInvite,
  };
}

export type AuthStoreTeams = ReturnType<typeof createAuthStoreTeams>;
