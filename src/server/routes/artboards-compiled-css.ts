import type { Hono } from 'hono';
import { StoreError } from '../../shared/types.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import { type CompiledTailwindResult, compileArtboardTailwindCss } from '../tailwind-compiler.js';
import { type ApiRouteDeps, handleError } from './context.js';

export function mountCompiledCssRoutes(app: Hono, deps: ApiRouteDeps): void {
  const { store } = deps;

  app.get('/api/boards/:boardId/compiled-css', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const boardId = c.req.param('boardId');
      await store.assertEntityInWorkspace('board', boardId, workspaceId);
      const itemsParam = c.req.query('items') ?? '';
      const rawPairs = itemsParam
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (rawPairs.length === 0) {
        throw new StoreError('VALIDATION_ERROR', 'items query parameter is required');
      }
      if (rawPairs.length > 64) {
        throw new StoreError('VALIDATION_ERROR', 'items query parameter exceeds limit of 64');
      }
      const requested: Array<{ key: string; artboardId: string; versionId: string }> = [];
      for (const pair of rawPairs) {
        const sepIdx = pair.indexOf(':');
        if (sepIdx <= 0 || sepIdx >= pair.length - 1) {
          throw new StoreError('VALIDATION_ERROR', `Invalid items entry: ${pair}`);
        }
        let artboardId: string;
        let versionId: string;
        try {
          artboardId = decodeURIComponent(pair.slice(0, sepIdx));
          versionId = decodeURIComponent(pair.slice(sepIdx + 1));
        } catch {
          throw new StoreError('VALIDATION_ERROR', `Invalid encoded items entry: ${pair}`);
        }
        if (!artboardId || !versionId) {
          throw new StoreError('VALIDATION_ERROR', `Invalid items entry: ${pair}`);
        }
        requested.push({ key: `${artboardId}:${versionId}`, artboardId, versionId });
      }
      const results: Record<string, CompiledTailwindResult> = Object.create(null);
      let allEligible = true;
      await Promise.all(
        requested.map(async ({ key, artboardId, versionId }) => {
          const artboard = await store.getArtboard(artboardId);
          if (!artboard || artboard.boardId !== boardId) {
            results[key] = { eligible: false, reason: 'not_found' };
            allEligible = false;
            return;
          }
          if (artboard.currentVersionId !== versionId) {
            results[key] = { eligible: false, reason: 'version_mismatch' };
            allEligible = false;
            return;
          }
          const result = await compileArtboardTailwindCss(artboard.html);
          results[key] = result;
          if (!result.eligible) {
            allEligible = false;
          }
        }),
      );
      c.header('Cache-Control', allEligible ? 'private, max-age=31536000, immutable' : 'no-store');
      return c.json({ results });
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/artboards/:artboardId/compiled-css', async (c) => {
    try {
      const { workspaceId } = getRequestPrincipal(c);
      const artboardId = c.req.param('artboardId');
      await store.assertEntityInWorkspace('artboard', artboardId, workspaceId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new StoreError('NOT_FOUND', `Artboard not found: ${artboardId}`);
      }
      const versionParam = c.req.query('v');
      if (!versionParam || versionParam !== artboard.currentVersionId) {
        c.header('Cache-Control', 'no-store');
        return c.json({ eligible: false, reason: 'version_mismatch' });
      }
      const result = await compileArtboardTailwindCss(artboard.html);
      c.header(
        'Cache-Control',
        result.eligible ? 'private, max-age=31536000, immutable' : 'no-store',
      );
      return c.json(result);
    } catch (err) {
      return handleError(c, err);
    }
  });
}
