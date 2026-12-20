import type { Context, Hono } from 'hono';
import {
  type InviteErrorResponse,
  type InviteViewerKind,
  StoreError,
  type WorkspaceInvite,
} from '../../shared/types.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import { InviteRateLimitError } from '../auth-store-teams.js';
import { sendWorkspaceInviteEmail } from '../email.js';
import { hasControlCharacter } from '../header-safety.js';
import { parseCookieHeader, SESSION_COOKIE_NAME } from '../oauth.js';
import { rateLimitExceededResponse } from '../rate-limit.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

function requireCloudAuth(deps: ApiRouteDeps) {
  if (deps.runtimeConfig.mode !== 'cloud' || !deps.authStore) {
    return null;
  }
  return deps.authStore;
}

function notFound(): Response {
  return Response.json({ error: 'Not Found', code: 'NOT_FOUND' }, { status: 404 });
}

function readInviteRole(value: unknown): 'editor' | 'viewer' {
  if (value !== 'editor' && value !== 'viewer') {
    throw new StoreError('VALIDATION_ERROR', 'Invite role must be editor or viewer.');
  }
  return value;
}

function readInviteEmail(value: unknown): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new StoreError('VALIDATION_ERROR', 'email must be a string.');
  }
  const trimmed = value.trim();
  if (
    trimmed.length > 254 ||
    hasControlCharacter(trimmed) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
  ) {
    throw new StoreError('VALIDATION_ERROR', 'email must be a valid address.');
  }
  return trimmed;
}

function readExpiresInDays(value: unknown, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 90) {
    throw new StoreError('VALIDATION_ERROR', 'expiresInDays must be an integer from 1 to 90.');
  }
  return value;
}

function inviteUrl(origin: string, token: string): string {
  return `${origin}/invite/${token}`;
}

function viewerFromCookie(
  c: Context,
  deps: ApiRouteDeps,
): {
  userId: string | null;
  viewerKind: InviteViewerKind;
} {
  const authStore = deps.authStore;
  if (!authStore) {
    return { userId: null, viewerKind: 'anonymous' };
  }
  const token = parseCookieHeader(c.req.header('cookie'))[SESSION_COOKIE_NAME] ?? '';
  if (!token) {
    return { userId: null, viewerKind: 'anonymous' };
  }
  const verified = authStore.verifySession(token, {
    readOnly: true,
    proEmails: deps.runtimeConfig.plans.proEmails,
  });
  if (!verified) {
    return { userId: null, viewerKind: 'anonymous' };
  }
  return {
    userId: verified.user.id,
    viewerKind: verified.workspace.kind === 'guest' ? 'guest' : 'signed-in',
  };
}

/**
 * Team membership, invites, and public invite preview.
 */
export function mountWorkspaceMemberRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { runtimeConfig } = deps;

  app.get('/api/workspaces/:workspaceId/members', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const members = authStore.listWorkspaceMembers(c.req.param('workspaceId'), principal.userId);
      return c.json({ members });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.patch('/api/workspaces/:workspaceId/members/:userId', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const body = await readJsonBody<{ role?: unknown }>(c);
      const updated = authStore.updateWorkspaceMemberRole({
        workspaceId: c.req.param('workspaceId'),
        actorUserId: principal.userId,
        targetUserId: c.req.param('userId'),
        role: readInviteRole(body.role),
      });
      deps.onWorkspaceSessionsChanged?.(updated.closedSessionIds);
      return c.json({ role: updated.role });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/workspaces/:workspaceId/members/:userId', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const removed = authStore.removeWorkspaceMember({
        workspaceId: c.req.param('workspaceId'),
        actorUserId: principal.userId,
        targetUserId: c.req.param('userId'),
      });
      if (deps.onWorkspaceMembersRevoked) {
        deps.onWorkspaceMembersRevoked(removed.closedSessionIds, removed.workspaceName);
      } else {
        deps.onWorkspaceSessionsChanged?.(removed.closedSessionIds);
      }
      return c.json({ removed: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/workspaces/:workspaceId/leave', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const left = authStore.leaveTeamWorkspace({
        workspaceId: c.req.param('workspaceId'),
        userId: principal.userId,
      });
      deps.onWorkspaceSessionsChanged?.(left.closedSessionIds);
      return c.json({ left: true, fallbackWorkspaceId: left.fallbackWorkspaceId });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/workspaces/:workspaceId/invites', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const invites = authStore.listWorkspaceInvites(c.req.param('workspaceId'), principal.userId);
      return c.json({ invites });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/workspaces/:workspaceId/invites', async (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const body = await readJsonBody<{ role?: unknown; email?: unknown; expiresInDays?: unknown }>(
        c,
      );
      const email = readInviteEmail(body.email);
      const emailConfig = runtimeConfig.email;
      let invite: WorkspaceInvite;
      try {
        invite = authStore.createWorkspaceInvite({
          workspaceId: c.req.param('workspaceId'),
          userId: principal.userId,
          role: readInviteRole(body.role),
          email,
          expiresInDays: readExpiresInDays(body.expiresInDays, runtimeConfig.teams.inviteTtlDays),
          // The cap counts every row carrying `invited_email`, so it must apply even when
          // Resend is unconfigured — otherwise those invites pre-exhaust the window the
          // moment delivery is switched on.
          emailCap: email ? runtimeConfig.teams.emailInvitesPerWorkspacePerHour : null,
        });
      } catch (err) {
        if (err instanceof InviteRateLimitError) {
          return rateLimitExceededResponse(c, err.retryAfterSec);
        }
        throw err;
      }

      const url = inviteUrl(runtimeConfig.publicOrigin ?? '', invite.token);
      if (!email) {
        return c.json({ invite, inviteUrl: url }, 201);
      }
      if (!emailConfig) {
        return c.json(
          {
            invite,
            inviteUrl: url,
            emailDelivery: { attempted: false, sent: false, reason: 'not_configured' },
          },
          201,
        );
      }

      const workspace = authStore
        .listUserWorkspaces(principal.userId)
        .find((item) => item.id === invite.workspaceId);
      const delivery = await sendWorkspaceInviteEmail({
        apiKey: emailConfig.resendApiKey,
        from: emailConfig.from,
        to: email,
        workspaceName: workspace?.name ?? 'a team workspace',
        inviteUrl: url,
        endpointUrl: emailConfig.endpointUrl,
        timeoutMs: emailConfig.timeoutMs,
      });
      return c.json(
        {
          invite,
          inviteUrl: url,
          emailDelivery: {
            attempted: true,
            sent: delivery.sent,
            ...(delivery.sent ? {} : { reason: delivery.reason ?? 'network' }),
          },
        },
        201,
      );
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.delete('/api/workspaces/:workspaceId/invites/:inviteId', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      authStore.revokeWorkspaceInvite({
        workspaceId: c.req.param('workspaceId'),
        userId: principal.userId,
        inviteId: c.req.param('inviteId'),
      });
      return c.json({ revoked: true });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/invites/:token', (c) => {
    try {
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      const viewer = viewerFromCookie(c, deps);
      const result = authStore.getInvitePreview({
        token: c.req.param('token'),
        userId: viewer.userId,
        viewerKind: viewer.viewerKind,
      });
      if (result.status === 'invalid') {
        const body: InviteErrorResponse = {
          error: 'Invite not found',
          code: 'INVITE_INVALID',
        };
        return c.json(body, 404);
      }
      if (result.status === 'expired') {
        const body: InviteErrorResponse = {
          error: 'This invite is no longer valid',
          code: 'INVITE_EXPIRED',
          workspaceName: result.workspaceName,
        };
        return c.json(body, 410);
      }
      return c.json(result.preview);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/invites/:token/accept', (c) => {
    try {
      const principal = getRequestPrincipal(c);
      const authStore = requireCloudAuth(deps);
      if (!authStore) {
        return notFound();
      }
      if (!principal.sessionId) {
        return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
      }
      const accepted = authStore.acceptWorkspaceInvite({
        token: c.req.param('token'),
        userId: principal.userId,
        sessionId: principal.sessionId,
        maxMembers: runtimeConfig.teams.maxMembersPerTeam,
      });
      deps.onWorkspaceSessionsChanged?.(accepted.closedSessionIds);
      return c.json({
        workspace: accepted.workspace,
        role: accepted.role,
        alreadyMember: accepted.alreadyMember,
      });
    } catch (err) {
      return handleError(c, err);
    }
  });
}
