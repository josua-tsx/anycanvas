import { randomBytes } from 'node:crypto';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  MAX_BINARY_ASSET_BYTES,
  StoreError,
  type WorkspacePlan,
  type WorkspaceRole,
} from '../shared/types.js';
import { projectReferenceSummary, type ResolvedCanvasMcpDeps } from './mcp/helpers.js';
import { ingestRawBoardReference, splitAssetIntoGrid, uploadRawImage } from './quality-service.js';
import { rateLimitExceededResponse } from './rate-limit.js';
import { handleError } from './routes/context.js';
import { isAllowedLocalhostOrigin } from './security.js';
import {
  createWorkspaceAssetQuotaContext,
  type RuntimeWorkspaceKind,
  resolveWorkspaceLimits,
} from './workspace-quota.js';

const UPLOAD_LINK_TTL_MS = 10 * 60_000;
const UPLOAD_LINK_TTL_SEC = UPLOAD_LINK_TTL_MS / 1000;

interface UploadLinkShared {
  workspaceId: string;
  workspaceKind: RuntimeWorkspaceKind;
  workspacePlan: WorkspacePlan;
  workspaceRole: WorkspaceRole;
  sessionId: string | null;
  agentName: string | null;
}

export type UploadLinkSpec =
  | { mode: 'asset'; grid?: number }
  | { mode: 'reference'; boardId: string; filename: string; role?: string };

export type UploadLinkRecord = UploadLinkShared & UploadLinkSpec & { expiresAt: number };

const uploadLinks = new Map<string, UploadLinkRecord>();

function validateOptionalGrid(grid: unknown): number | undefined {
  if (grid === undefined) return undefined;
  if (typeof grid !== 'number' || !Number.isInteger(grid) || grid < 2 || grid > 4) {
    throw new StoreError('VALIDATION_ERROR', 'grid must be an integer from 2 to 4');
  }
  return grid;
}

export function createUploadLink(
  input: UploadLinkShared & UploadLinkSpec,
  now = Date.now(),
): string {
  for (const [token, link] of uploadLinks) {
    if (link.expiresAt <= now) uploadLinks.delete(token);
  }
  const token = randomBytes(24).toString('base64url');
  uploadLinks.set(token, { ...input, expiresAt: now + UPLOAD_LINK_TTL_MS });
  return token;
}

function resolveUploadLink(token: string, now = Date.now()): UploadLinkRecord | null {
  const link = uploadLinks.get(token);
  if (!link || link.expiresAt <= now) return null;
  return link;
}

function buildUploadCommand(uploadUrl: string): string {
  const origin = new URL(uploadUrl).origin;
  const proxyFlag = isAllowedLocalhostOrigin(origin) ? " --noproxy '*'" : '';
  return `curl${proxyFlag} -sS --data-binary @FILE '${uploadUrl}'`;
}

function mintUploadLinkPayload(
  deps: ResolvedCanvasMcpDeps,
  spec: UploadLinkSpec,
  uploadHint: string,
) {
  const token = createUploadLink({
    workspaceId: deps.workspaceId,
    workspaceKind: deps.workspaceKind,
    workspacePlan: deps.workspacePlan,
    workspaceRole: deps.workspaceRole,
    sessionId: deps.requestSessionId,
    agentName: deps.requestClientName,
    ...spec,
  });
  const uploadUrl = `${deps.getBaseUrl()}/mcp/upload/${token}`;
  return {
    uploadUrl,
    uploadCommand: buildUploadCommand(uploadUrl),
    expiresInSec: UPLOAD_LINK_TTL_SEC,
    uploadHint,
  };
}

/**
 * Short-lived upload link for asset uploads, so agents send raw bytes with
 * curl instead of typing base64.
 */
export function mintAssetUploadLink(deps: ResolvedCanvasMcpDeps, options: { grid?: number } = {}) {
  const grid = validateOptionalGrid(options.grid);
  return mintUploadLinkPayload(
    deps,
    { mode: 'asset', ...(grid !== undefined ? { grid } : {}) },
    'Prefer this to a base64 dataUrl: run uploadCommand with the image path in place of FILE, adding ?grid=N to split a sheet. The short-lived link works for 10 minutes and returns the same JSON as upload_asset.',
  );
}

/**
 * Short-lived upload link for board references, bound to a single board and
 * filename.
 */
export function mintReferenceUploadLink(
  deps: ResolvedCanvasMcpDeps,
  options: { boardId: string; filename: string; role?: string },
) {
  return mintUploadLinkPayload(
    deps,
    {
      mode: 'reference',
      boardId: options.boardId,
      filename: options.filename,
      ...(options.role !== undefined ? { role: options.role } : {}),
    },
    'Prefer this to a base64 dataUrl: run uploadCommand with the file path in place of FILE. The short-lived link works for 10 minutes and returns the stored reference summary.',
  );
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
      const record = resolveUploadLink(c.req.param('token'));
      if (!record) {
        return c.json(
          {
            error: 'Upload link is invalid or expired. Call board_references again for a new one.',
            code: 'UNAUTHORIZED',
          },
          401,
        );
      }
      if (deps.runtimeConfig.mode === 'cloud' && deps.rateLimiter) {
        const { writesPerMin } = resolveWorkspaceLimits(
          deps.runtimeConfig,
          record.workspaceKind,
          record.workspacePlan,
        );
        const rl = deps.rateLimiter.consume(`mcp:${record.workspaceId}`, writesPerMin);
        if (!rl.allowed) {
          return rateLimitExceededResponse(c, rl.retryAfterSec);
        }
      }
      try {
        const quota = createWorkspaceAssetQuotaContext(
          deps.runtimeConfig,
          deps.authStore,
          record.workspaceId,
          record.workspaceKind,
          record.workspacePlan,
        );
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const rawGrid = c.req.query('grid');
        const upload = async () => {
          if (record.mode === 'reference') {
            if (rawGrid !== undefined) {
              throw new StoreError(
                'VALIDATION_ERROR',
                'grid query parameter is not supported for reference uploads',
              );
            }
            await deps.store.assertEntityInWorkspace('board', record.boardId, record.workspaceId);
            const reference = await ingestRawBoardReference(
              deps.store,
              deps.assetStore,
              deps.screenshotRenderer,
              record.boardId,
              { bytes, filename: record.filename, role: record.role },
              deps.runtimeConfig,
              quota,
              {
                visionContext: {
                  workspaceId: record.workspaceId,
                  workspaceKind: record.workspaceKind,
                  workspacePlan: record.workspacePlan,
                  workspaceRole: record.workspaceRole,
                },
                visionRateLimiter: deps.rateLimiter,
              },
            );
            return { reference: projectReferenceSummary(reference) };
          }

          const effectiveGrid =
            rawGrid !== undefined ? validateOptionalGrid(Number(rawGrid)) : record.grid;
          const stored = await uploadRawImage(deps.assetStore, bytes, quota);
          if (effectiveGrid === undefined) return stored;
          const tiles = await splitAssetIntoGrid(deps.assetStore, stored, effectiveGrid, quota);
          return { ...stored, tiles: tiles.map((t) => t.url) };
        };
        const result = deps.agentActivity
          ? await deps.agentActivity.track(
              {
                toolName: 'board_references',
                workspaceId: record.workspaceId,
                sessionId: record.sessionId,
                agentName: record.agentName,
                boardId: record.mode === 'reference' ? record.boardId : null,
              },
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
