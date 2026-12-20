import type { Hono } from 'hono';
import type { PaymentSubmissionStatus } from '../../shared/types.js';
import { getRequestPrincipal, isAuthorizedAdminPrincipal } from '../auth-middleware.js';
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

export function mountAdminBillingRoutes(app: Hono, deps: ApiRouteDeps): void {
  app.get('/api/admin/payments', (c) => {
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, getRequestPrincipal(c))) {
      return c.text('404 Not Found', 404);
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
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, principal)) {
      return c.text('404 Not Found', 404);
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
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, principal)) {
      return c.text('404 Not Found', 404);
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
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, getRequestPrincipal(c))) {
      return c.text('404 Not Found', 404);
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
