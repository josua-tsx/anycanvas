import { randomBytes } from 'node:crypto';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_BINARY_ASSET_BYTES, type WorkspacePlan } from '../shared/types.js';
import type { ResolvedCanvasMcpDeps } from './mcp/helpers.js';
import { splitAssetIntoGrid, uploadRawImage } from './quality-service.js';
import { rateLimitExceededResponse } from './rate-limit.js';
import { handleError } from './routes/context.js';
import {
  createWorkspaceAssetQuotaContext,
  type RuntimeWorkspaceKind,
  resolveWorkspaceLimits,
} from './workspace-quota.js';

const UPLOAD_LINK_TTL_MS = 10 * 60_000;

interface UploadLinkScope {
  workspaceId: string;
  workspaceKind: RuntimeWorkspaceKind;
  workspacePlan: WorkspacePlan;
}

const uploadLinks = new Map<string, UploadLinkScope & { expiresAt: number }>();

export function createUploadLink(scope: UploadLinkScope, now = Date.now()): string {
  for (const [token, link] of uploadLinks) {
    if (link.expiresAt <= now) uploadLinks.delete(token);
  }
  const token = randomBytes(24).toString('base64url');
  uploadLinks.set(token, { ...scope, expiresAt: now + UPLOAD_LINK_TTL_MS });
  return token;
}

function resolveUploadLink(token: string, now = Date.now()): UploadLinkScope | null {
  const link = uploadLinks.get(token);
  if (!link || link.expiresAt <= now) return null;
  return link;
}

/**
 * Error fields that point an agent at a fresh upload link, so it can send the
 * file bytes with curl instead of typing them out as base64.
 */
export function uploadLinkHint(deps: ResolvedCanvasMcpDeps): Record<string, string> {
  const token = createUploadLink({
    workspaceId: deps.workspaceId,
    workspaceKind: deps.workspaceKind,
    workspacePlan: deps.workspacePlan,
  });
  const uploadUrl = `${deps.getBaseUrl()}/mcp/upload/${token}`;
  return {
    uploadUrl,
    uploadCommand: `curl -sS --data-binary @FILE '${uploadUrl}'`,
    uploadHint:
      'Prefer this to a base64 dataUrl: run uploadCommand with the image path in place of FILE, adding ?grid=N to split a sheet. The link works for 10 minutes and returns the same JSON as upload_asset.',
  };
}

export function mountUploadLinkRoute(app: Hono, deps: ResolvedCanvasMcpDeps): void {
  app.post(
    '/mcp/upload/:token',
    bodyLimit({
      maxSize: MAX_BINARY_ASSET_BYTES,
      onError: (c) =>
        c.json(
          { error: `File exceeds ${MAX_BINARY_ASSET_BYTES} bytes`, code: 'PAYLOAD_TOO_LARGE' },
          413,
        ),
    }),
    async (c) => {
      const scope = resolveUploadLink(c.req.param('token'));
      if (!scope) {
        return c.json(
          {
            error: 'Upload link is invalid or expired. Call upload_asset again for a new one.',
            code: 'UNAUTHORIZED',
          },
          401,
        );
      }
      if (deps.runtimeConfig.mode === 'cloud' && deps.rateLimiter) {
        const { writesPerMin } = resolveWorkspaceLimits(
          deps.runtimeConfig,
          scope.workspaceKind,
          scope.workspacePlan,
        );
        const rl = deps.rateLimiter.consume(`mcp:${scope.workspaceId}`, writesPerMin);
        if (!rl.allowed) {
          return rateLimitExceededResponse(c, rl.retryAfterSec);
        }
      }
      try {
        const quota = createWorkspaceAssetQuotaContext(
          deps.runtimeConfig,
          deps.authStore,
          scope.workspaceId,
          scope.workspaceKind,
          scope.workspacePlan,
        );
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const grid = c.req.query('grid');
        const upload = async () => {
          const stored = await uploadRawImage(deps.assetStore, bytes, quota);
          if (grid === undefined) return stored;
          const tiles = await splitAssetIntoGrid(deps.assetStore, stored, Number(grid), quota);
          return { ...stored, tiles: tiles.map((t) => t.url) };
        };
        const result = deps.agentActivity
          ? await deps.agentActivity.track(
              { toolName: 'board_references', workspaceId: scope.workspaceId },
              upload,
            )
          : await upload();
        return c.json(result, 201);
      } catch (err) {
        return handleError(c, err);
      }
    },
  );
}
