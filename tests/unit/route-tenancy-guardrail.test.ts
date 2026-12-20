import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const ROUTES_REGISTRAR = join(REPO_ROOT, 'src', 'server', 'routes.ts');
const ROUTES_DIR = join(REPO_ROOT, 'src', 'server', 'routes');

const MAX_REGISTRAR_LINES = 150;
const MAX_DOMAIN_ROUTE_LINES = 450;

const PUBLIC_API_ROUTES = new Set([
  '/api/runtime',
  '/api/health',
  '/api/design-skills',
  '/api/shares/:token',
  '/api/shares/:token/artboards/:artboardId/compiled-css',
  '/api/shares/:token/comments',
  '/api/invites/:token',
]);

const ROUTE_PATTERN = /\bapp\.(get|post|patch|put|delete)\(\s*['"`]([^'"`]+)['"`]/g;

function collectRouteFiles(): Array<{ label: string; path: string; isRegistrar: boolean }> {
  const domainFiles = readdirSync(ROUTES_DIR)
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => ({
      label: `src/server/routes/${name}`,
      path: join(ROUTES_DIR, name),
      isRegistrar: false,
    }));

  return [
    { label: 'src/server/routes.ts', path: ROUTES_REGISTRAR, isRegistrar: true },
    ...domainFiles,
  ];
}

function collectPrivateApiHandlers(): Array<{
  label: string;
  method: string;
  routePath: string;
  handlerSlice: string;
}> {
  const handlers = [];
  for (const file of collectRouteFiles()) {
    const source = readFileSync(file.path, 'utf8');
    const matches = Array.from(source.matchAll(ROUTE_PATTERN));

    for (let i = 0; i < matches.length; i++) {
      const match = matches[i]!;
      const routePath = match[2]!;
      if (!routePath.startsWith('/api/') || PUBLIC_API_ROUTES.has(routePath)) {
        continue;
      }
      const startIdx = match.index ?? 0;
      const endIdx =
        i + 1 < matches.length ? (matches[i + 1]!.index ?? source.length) : source.length;
      handlers.push({
        label: file.label,
        method: match[1]!.toUpperCase(),
        routePath,
        handlerSlice: source.slice(startIdx, endIdx),
      });
    }
  }
  return handlers;
}

describe('route-tenancy guardrail', () => {
  it('ensures every non-public /api/* route calls getRequestPrincipal(c)', () => {
    const violations = collectPrivateApiHandlers()
      .filter((handler) => !handler.handlerSlice.includes('getRequestPrincipal('))
      .map(
        ({ label, method, routePath }) =>
          `Route "${method} ${routePath}" in ${label} must call getRequestPrincipal(c) and scope by workspaceId (or add truly public read-only routes to PUBLIC_API_ROUTES in tests/unit/route-tenancy-guardrail.test.ts).`,
      );

    expect(violations).toEqual([]);
  });

  it('ensures every board share admin route restricts workspace roles', () => {
    const shareHandlers = collectPrivateApiHandlers().filter(({ routePath }) =>
      routePath.startsWith('/api/boards/:boardId/share'),
    );
    const violations = shareHandlers
      .filter((handler) => !handler.handlerSlice.includes('assertWorkspaceRole('))
      .map(
        ({ label, method, routePath }) =>
          `Route "${method} ${routePath}" in ${label} exposes or changes a share token and must call assertWorkspaceRole(principal, ['owner', 'editor']) right after getRequestPrincipal(c).`,
      );

    expect(shareHandlers.length).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  it('ensures every /api/admin* route uses isAuthorizedAdminPrincipal and never defines a local requireAdmin helper', () => {
    const adminHandlers = collectPrivateApiHandlers().filter(
      ({ routePath }) => routePath === '/api/admin' || routePath.startsWith('/api/admin/'),
    );
    const missingCheck = adminHandlers
      .filter((handler) => !handler.handlerSlice.includes('isAuthorizedAdminPrincipal('))
      .map(
        ({ label, method, routePath }) =>
          `Route "${method} ${routePath}" in ${label} must call isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, principal) (paired with central createAdminApiMiddleware in src/server/auth-middleware.ts) and return c.text('404 Not Found', 404) when unauthorized.`,
      );

    const localRequireAdmin = collectRouteFiles()
      .filter((file) => /\bfunction\s+requireAdmin\b/.test(readFileSync(file.path, 'utf8')))
      .map(
        ({ label }) =>
          `${label} defines a local requireAdmin helper. Remove it and use createAdminApiMiddleware + isAuthorizedAdminPrincipal from src/server/auth-middleware.ts so /api/admin/* stays stealth-parity 404 text/plain.`,
      );

    expect(adminHandlers.length).toBeGreaterThan(0);
    expect([...missingCheck, ...localRequireAdmin]).toEqual([]);
  });

  it('keeps src/server/routes.ts as a thin registrar and bounds domain route modules', () => {
    for (const file of collectRouteFiles()) {
      const lineCount = readFileSync(file.path, 'utf8').split('\n').length;
      const limit = file.isRegistrar ? MAX_REGISTRAR_LINES : MAX_DOMAIN_ROUTE_LINES;
      const hint = file.isRegistrar
        ? 'Keep src/server/routes.ts as a thin registrar; mount new routes in src/server/routes/<domain>.ts.'
        : 'Split oversized domain route handlers into cohesive sibling modules under src/server/routes/.';

      expect(
        lineCount,
        `${file.label} grew to ${lineCount} lines (ceiling: ${limit}). ${hint}`,
      ).toBeLessThanOrEqual(limit);
    }
  });
});
