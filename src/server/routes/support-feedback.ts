import type { Context, Hono } from 'hono';
import type { SupportFeedbackStatus } from '../../shared/types.js';
import { isVerifiedAdminUser } from '../admin-auth.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import {
  DEFAULT_FEEDBACK_LIST_LIMIT,
  getSupportFeedbackScreenshot,
  listSupportFeedbackReports,
  updateSupportFeedbackStatus,
} from '../support-feedback-store.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

function parseStatusFilter(raw: string | undefined): SupportFeedbackStatus | 'all' | null {
  if (!raw || raw === 'all') {
    return 'all';
  }
  if (raw === 'open' || raw === 'resolved') {
    return raw;
  }
  return null;
}

function parseNonNegativeIntParam(raw: string | undefined, fallback: number): number | null {
  if (raw === undefined || raw.trim().length === 0) {
    return fallback;
  }
  if (!/^\d+$/.test(raw.trim())) {
    return null;
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

function requireAdmin(
  c: Context,
  deps: ApiRouteDeps,
  principal: ReturnType<typeof getRequestPrincipal>,
): Response | null {
  if (deps.runtimeConfig.mode !== 'cloud') {
    return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
  }
  if (!deps.authStore) {
    return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
  }
  if (
    principal.workspaceKind === 'guest' ||
    !isVerifiedAdminUser(deps.authStore, principal.userId, deps.runtimeConfig.adminEmails)
  ) {
    return c.json({ error: 'Forbidden', code: 'FORBIDDEN' }, 403);
  }
  return null;
}

export function mountSupportFeedbackRoutes(app: Hono, deps: ApiRouteDeps): void {
  app.get('/api/admin/feedback', (c) => {
    const guard = requireAdmin(c, deps, getRequestPrincipal(c));
    if (guard) {
      return guard;
    }

    const status = parseStatusFilter(c.req.query('status'));
    if (!status) {
      return c.json(
        { error: 'status must be "open", "resolved", or "all".', code: 'VALIDATION_ERROR' },
        400,
      );
    }

    const limit = parseNonNegativeIntParam(c.req.query('limit'), DEFAULT_FEEDBACK_LIST_LIMIT);
    const offset = parseNonNegativeIntParam(c.req.query('offset'), 0);
    if (limit === null || offset === null) {
      return c.json(
        { error: 'limit and offset must be non-negative integers.', code: 'VALIDATION_ERROR' },
        400,
      );
    }

    const result = listSupportFeedbackReports(deps.authStore!.getDatabase(), {
      status,
      limit,
      offset,
    });
    return c.json(result);
  });

  app.get('/api/admin/feedback/:id/screenshot', (c) => {
    const guard = requireAdmin(c, deps, getRequestPrincipal(c));
    if (guard) {
      return guard;
    }

    const id = c.req.param('id');
    const screenshot = getSupportFeedbackScreenshot(deps.authStore!.getDatabase(), id);
    if (!screenshot) {
      return c.json({ error: 'Screenshot not found', code: 'NOT_FOUND' }, 404);
    }

    return new Response(new Uint8Array(screenshot.bytes), {
      status: 200,
      headers: {
        'Content-Type': screenshot.mimeType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.patch('/api/admin/feedback/:id', async (c) => {
    const guard = requireAdmin(c, deps, getRequestPrincipal(c));
    if (guard) {
      return guard;
    }

    try {
      const body = await readJsonBody<{ status?: unknown }>(c);
      if (body.status !== 'open' && body.status !== 'resolved') {
        return c.json(
          { error: 'status must be "open" or "resolved".', code: 'VALIDATION_ERROR' },
          400,
        );
      }

      const updated = updateSupportFeedbackStatus(
        deps.authStore!.getDatabase(),
        c.req.param('id'),
        body.status,
      );
      if (!updated) {
        return c.json({ error: 'Feedback report not found', code: 'NOT_FOUND' }, 404);
      }
      return c.json({ report: updated });
    } catch (err) {
      return handleError(c, err);
    }
  });
}
