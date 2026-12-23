import type { Hono } from 'hono';
import { getRequestPrincipal, isAuthorizedAdminPrincipal } from '../auth-middleware.js';
import { adminUpdateUserPlan, listAdminTeamUsers } from '../team-access-store.js';
import { type ApiRouteDeps, handleError, readJsonBody } from './context.js';

export function mountAdminTeamAccessRoutes(app: Hono, deps: ApiRouteDeps): void {
  app.get('/api/admin/users/team', (c) => {
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, getRequestPrincipal(c))) {
      return c.text('404 Not Found', 404);
    }
    const users = listAdminTeamUsers(deps.authStore!, deps.runtimeConfig.plans.proEmails);
    return c.json({ users });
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
      if (body.action !== 'grant' && body.action !== 'revoke') {
        return c.json(
          { error: 'action must be "grant" or "revoke".', code: 'VALIDATION_ERROR' },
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
