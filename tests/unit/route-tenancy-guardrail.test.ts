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
  '/api/design-presets',
  '/api/shares/:token',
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

describe('route-tenancy guardrail', () => {
  it('ensures every non-public /api/* route calls getRequestPrincipal(c)', () => {
    const violations: string[] = [];

    for (const file of collectRouteFiles()) {
      const source = readFileSync(file.path, 'utf8');
      const matches = Array.from(source.matchAll(ROUTE_PATTERN));

      for (let i = 0; i < matches.length; i++) {
        const match = matches[i]!;
        const method = match[1]!.toUpperCase();
        const routePath = match[2]!;
        if (!routePath.startsWith('/api/') || PUBLIC_API_ROUTES.has(routePath)) {
          continue;
        }
        const startIdx = match.index ?? 0;
        const endIdx =
          i + 1 < matches.length ? (matches[i + 1]!.index ?? source.length) : source.length;
        const handlerSlice = source.slice(startIdx, endIdx);

        if (!handlerSlice.includes('getRequestPrincipal(')) {
          violations.push(
            `Route "${method} ${routePath}" in ${file.label} must call getRequestPrincipal(c) and scope by workspaceId (or add truly public read-only routes to PUBLIC_API_ROUTES in tests/unit/route-tenancy-guardrail.test.ts).`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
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
