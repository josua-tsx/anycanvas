import type { Context, Hono } from 'hono';
import type { PaymentSubmissionStatus } from '../../shared/types.js';
import { isVerifiedAdminUser } from '../admin-auth.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import {
  adminUpdateUserPlan,
  approvePaymentSubmission,
  listAdminPaymentSubmissions,
  rejectPaymentSubmission,
} from '../billing-store.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

function parseStatusFilter(raw: string | undefined): PaymentSubmissionStatus | 'all' | null {
  if (!raw || raw === 'all') {
    return 'all';
  }
  if (raw === 'pending' || raw === 'approved' || raw === 'rejected') {
    return raw;
  }
  return null;
}

function requireAdmin(
  c: Context,
  deps: ApiRouteDeps,
  principal: ReturnType<typeof getRequestPrincipal>,
): Response | null {
  if (deps.runtimeConfig.mode !== 'cloud' || !deps.authStore) {
    return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
  }
  if (
    principal.workspaceKind === 'guest' ||
    !isVerifiedAdminUser(deps.authStore, principal.userId, deps.runtimeConfig.adminEmails)
  ) {
    return c.json({ error: 'Forbidden', code: 'FORBIDDEN' }, 403);
  }
  return null;
}

export function mountAdminBillingRoutes(app: Hono, deps: ApiRouteDeps): void {
  app.get('/api/admin/payments', (c) => {
    const principal = getRequestPrincipal(c);
    const guard = requireAdmin(c, deps, principal);
    if (guard) {
      return guard;
    }

    const status = parseStatusFilter(c.req.query('status'));
    if (!status) {
      return c.json(
        {
          error: 'status must be "pending", "approved", "rejected", or "all".',
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const submissions = listAdminPaymentSubmissions(deps.authStore!, status);
    return c.json({ submissions });
  });

  app.post('/api/admin/payments/:id/approve', (c) => {
    const principal = getRequestPrincipal(c);
    const guard = requireAdmin(c, deps, principal);
    if (guard) {
      return guard;
    }

    try {
      const submission = approvePaymentSubmission(
        deps.authStore!,
        c.req.param('id'),
        principal.userId,
      );
      return c.json({ submission });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/admin/payments/:id/reject', async (c) => {
    const principal = getRequestPrincipal(c);
    const guard = requireAdmin(c, deps, principal);
    if (guard) {
      return guard;
    }

    try {
      const body = await readJsonBody<{ reason?: unknown }>(c);
      if (typeof body.reason !== 'string') {
        return c.json({ error: 'reason is required.', code: 'VALIDATION_ERROR' }, 400);
      }
      const submission = rejectPaymentSubmission(
        deps.authStore!,
        c.req.param('id'),
        principal.userId,
        body.reason,
      );
      return c.json({ submission });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.post('/api/admin/users/plan', async (c) => {
    const principal = getRequestPrincipal(c);
    const guard = requireAdmin(c, deps, principal);
    if (guard) {
      return guard;
    }

    try {
      const body = await readJsonBody<{ email?: unknown; action?: unknown }>(c);
      if (typeof body.email !== 'string') {
        return c.json({ error: 'email is required.', code: 'VALIDATION_ERROR' }, 400);
      }
      if (body.action !== 'grant_30d' && body.action !== 'revoke') {
        return c.json(
          { error: 'action must be "grant_30d" or "revoke".', code: 'VALIDATION_ERROR' },
          400,
        );
      }
      const result = adminUpdateUserPlan(
        deps.authStore!,
        body.email,
        body.action,
        deps.runtimeConfig.plans.proEmails,
      );
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });
}
