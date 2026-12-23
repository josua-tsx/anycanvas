import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { TokenImportError } from '../../shared/token-importer.js';
import { StoreError } from '../../shared/types.js';
import type { AgentActivityTracker } from '../agent-activity.js';
import type { AssetStore, SupportedBinaryExt } from '../asset-store.js';
import { AssetError } from '../assets.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import type { SqliteAuthStore } from '../auth-store.js';
import { BillingError } from '../billing-store.js';
import { CodebaseScanError } from '../codebase-scanner.js';
import { DesignMdFileError } from '../design-md-file.js';
import { InlineTextPatchError } from '../inline-text-patch.js';
import { PdfError } from '../pdf.js';
import type { SlidingWindowRateLimiter } from '../rate-limit.js';
import { CapabilityDisabledError, type ServerRuntimeConfig } from '../runtime-config.js';
import type { ScreenshotRenderer } from '../screenshot-renderer.js';
import type { CanvasStore } from '../store/canvas-store.js';
import { TeamAccessError } from '../team-access-store.js';
import type { ThumbnailService } from '../thumbnail-service.js';
import { formatFreeQuotaUpgradeMessage } from '../workspace-quota.js';

export const MAX_JSON_BODY_BYTES = 1024 * 1024;
export const MAX_UPLOAD_JSON_BYTES = 16 * 1024 * 1024;

export const IMAGE_ASSET_MIME_MAP: Record<string, { ext: SupportedBinaryExt; mimeType: string }> = {
  'image/png': { ext: 'png', mimeType: 'image/png' },
  'image/jpeg': { ext: 'jpg', mimeType: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mimeType: 'image/jpeg' },
  'image/webp': { ext: 'webp', mimeType: 'image/webp' },
  'image/gif': { ext: 'gif', mimeType: 'image/gif' },
};

export interface ApiRouteDeps {
  store: CanvasStore;
  getPort: () => number;
  assetsDir: string;
  assetStore: AssetStore;
  screenshotRenderer: ScreenshotRenderer;
  thumbnailService?: ThumbnailService;
  agentActivity?: AgentActivityTracker;
  runtimeConfig: ServerRuntimeConfig;
  authStore?: SqliteAuthStore;
  rateLimiter?: SlidingWindowRateLimiter;
  feedbackRateLimiter?: SlidingWindowRateLimiter;
  billingRateLimiter?: SlidingWindowRateLimiter;
  startedAt: string;
  onWorkspaceSessionsChanged?: (sessionIds: readonly string[]) => void;
  onWorkspaceMembersRevoked?: (sessionIds: readonly string[], workspaceName: string) => void;
}

export class InvalidJsonError extends Error {
  readonly code = 'INVALID_JSON';
  constructor() {
    super('Request body must be valid JSON');
    this.name = 'InvalidJsonError';
  }
}

export class PayloadTooLargeError extends Error {
  readonly code = 'PAYLOAD_TOO_LARGE';
  constructor(maxBytes: number) {
    super(`Request body exceeds ${maxBytes} bytes`);
    this.name = 'PayloadTooLargeError';
  }
}

async function readUtf8BodyWithLimit(c: Context, maxBytes: number): Promise<string> {
  const contentLengthHeader = c.req.header('content-length');
  if (contentLengthHeader !== undefined) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  const stream = c.req.raw.body;
  if (!stream) {
    return '';
  }

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

export async function readJsonBody<T extends Record<string, unknown>>(
  c: Context,
  options: { allowEmpty?: boolean; maxBytes?: number } = {},
): Promise<T> {
  const allowEmpty = options.allowEmpty ?? false;
  const maxBytes = options.maxBytes ?? MAX_JSON_BODY_BYTES;
  const raw = await readUtf8BodyWithLimit(c, maxBytes);
  if (raw.trim().length === 0) {
    if (allowEmpty) {
      return {} as T;
    }
    throw new InvalidJsonError();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InvalidJsonError();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InvalidJsonError();
  }
  return parsed as T;
}

export function storeErrorStatus(code: StoreError['code']): ContentfulStatusCode {
  switch (code) {
    case 'VALIDATION_ERROR':
      return 400;
    case 'NOT_FOUND':
      return 404;
    case 'PAYLOAD_TOO_LARGE':
      return 413;
    case 'QUOTA_EXCEEDED':
      return 403;
    case 'RATE_LIMITED':
      return 429;
    case 'FORBIDDEN':
      return 403;
  }
}

export function handleError(c: Context, err: unknown): Response {
  if (err instanceof InvalidJsonError) {
    return c.json({ error: err.message, code: err.code }, 400);
  }
  if (err instanceof PayloadTooLargeError) {
    return c.json({ error: err.message, code: err.code }, 413);
  }
  if (err instanceof CapabilityDisabledError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof StoreError) {
    const message =
      err.code === 'QUOTA_EXCEEDED'
        ? formatFreeQuotaUpgradeMessage(err.message, getRequestPrincipal(c))
        : err.message;
    return c.json({ error: message, code: err.code }, storeErrorStatus(err.code));
  }
  if (err instanceof BillingError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof TeamAccessError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof DesignMdFileError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof CodebaseScanError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof InlineTextPatchError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof AssetError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof TokenImportError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  if (err instanceof PdfError) {
    return c.json({ error: err.message, code: err.code }, err.status as ContentfulStatusCode);
  }
  const message = err instanceof Error ? err.message : 'Internal Server Error';
  return c.json({ error: message, code: 'INTERNAL_ERROR' }, 500);
}
