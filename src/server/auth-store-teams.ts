import { randomUUID } from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import {
  type AuthWorkspace,
  StoreError,
  type WorkspaceKind,
  type WorkspaceRole,
  type WorkspaceSummary,
} from '../shared/types.js';

export const MAX_TEAM_NAME_LENGTH = 80;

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

interface AuthStoreTeamsContext {
  readonly db: DatabaseSyncType;
  withTransaction<T>(fn: () => T): T;
  nowIso(): string;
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

  const assertCanManageTeam = (workspaceId: string, userId: string): void => {
    const role = getWorkspaceRole(workspaceId, userId);
    if (!role) {
      throw new StoreError('NOT_FOUND', 'Workspace not found.');
    }
    const workspace = loadWorkspace(db, workspaceId);
    if (workspace?.kind !== 'team') {
      throw new StoreError('VALIDATION_ERROR', 'Only team workspaces support this action.');
    }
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
      if (personal?.plan !== 'pro') {
        throw new StoreError(
          'QUOTA_EXCEEDED',
          'A Pro plan is required to create a team workspace.',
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

  return {
    getWorkspaceRole,
    assertCanManageTeam,
    listUserWorkspaces,
    getUserPersonalWorkspace,
    createTeamWorkspace,
    renameTeamWorkspace,
    deleteTeamWorkspace,
    switchSessionWorkspace,
    addWorkspaceMember,
  };
}

export type AuthStoreTeams = ReturnType<typeof createAuthStoreTeams>;
