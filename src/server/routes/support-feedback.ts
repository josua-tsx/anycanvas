import { randomUUID } from 'node:crypto';
import type { Hono } from 'hono';
import type { SupportFeedbackCategory, SupportFeedbackStatus } from '../../shared/types.js';
import { validateBinaryMagicBytes } from '../asset-store.js';
import { decodeBase64DataUrl } from '../assets.js';
import { getRequestPrincipal, isAuthorizedAdminPrincipal } from '../auth-middleware.js';
import {
  extractClientIp,
  getRequestRemoteAddress,
  rateLimitExceededResponse,
  SlidingWindowRateLimiter,
} from '../rate-limit.js';
import { SqliteCanvasStore } from '../store/sqlite-canvas-store.js';
import {
  DEFAULT_FEEDBACK_LIST_LIMIT,
  getSupportFeedbackScreenshot,
  insertSupportFeedbackReport,
  listSupportFeedbackReports,
  updateSupportFeedbackStatus,
} from '../support-feedback-store.js';
import { type ApiRouteDeps, handleError, MAX_UPLOAD_JSON_BYTES, readJsonBody } from './context.js';

const SUPPORT_FEEDBACK_RATE_LIMIT = 5;
const SUPPORT_FEEDBACK_WINDOW_MS = 15 * 60_000;
const MAX_FEEDBACK_MESSAGE_CHARS = 4000;
const MAX_FEEDBACK_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const MAX_FEEDBACK_BOARD_ID_CHARS = 200;
const MAX_FEEDBACK_PAGE_URL_CHARS = 2048;
const MAX_FEEDBACK_USER_AGENT_CHARS = 512;

const ALLOWED_SCREENSHOT_MIMES: Record<string, { ext: 'png' | 'jpg' | 'webp'; mimeType: string }> =
  {
    'image/png': { ext: 'png', mimeType: 'image/png' },
    'image/jpeg': { ext: 'jpg', mimeType: 'image/jpeg' },
    'image/jpg': { ext: 'jpg', mimeType: 'image/jpeg' },
    'image/webp': { ext: 'webp', mimeType: 'image/webp' },
  };

function parseFeedbackCategory(raw: unknown): SupportFeedbackCategory | null {
  if (raw === 'bug' || raw === 'feature' || raw === 'support') {
    return raw;
  }
  return null;
}

function parseOptionalBoundedString(raw: unknown, maxLen: number): string | null | undefined {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.slice(0, maxLen);
}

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

export function mountSupportFeedbackRoutes(app: Hono, deps: ApiRouteDeps): void {
  const feedbackLimiter =
    deps.feedbackRateLimiter ??
    new SlidingWindowRateLimiter({ windowMs: SUPPORT_FEEDBACK_WINDOW_MS });

  app.post('/api/support-feedback', async (c) => {
    const principal = getRequestPrincipal(c);
    const clientIp = extractClientIp(getRequestRemoteAddress(c), c.req.header('x-forwarded-for'));

    if (deps.runtimeConfig.mode === 'cloud') {
      const userLimit = feedbackLimiter.consume(
        `feedback:user:${principal.userId}`,
        SUPPORT_FEEDBACK_RATE_LIMIT,
      );
      if (!userLimit.allowed) {
        return rateLimitExceededResponse(c, userLimit.retryAfterSec);
      }
    }

    const ipLimit = feedbackLimiter.consume(`feedback:ip:${clientIp}`, SUPPORT_FEEDBACK_RATE_LIMIT);
    if (!ipLimit.allowed) {
      return rateLimitExceededResponse(c, ipLimit.retryAfterSec);
    }

    try {
      const body = await readJsonBody<{
        category?: unknown;
        message?: unknown;
        boardId?: unknown;
        pageUrl?: unknown;
        screenshotDataUrl?: unknown;
      }>(c, { maxBytes: MAX_UPLOAD_JSON_BYTES });

      const category = parseFeedbackCategory(body.category);
      if (!category) {
        return c.json(
          { error: 'category must be "bug", "feature", or "support".', code: 'VALIDATION_ERROR' },
          400,
        );
      }

      if (typeof body.message !== 'string') {
        return c.json({ error: 'message is required.', code: 'VALIDATION_ERROR' }, 400);
      }
      const message = body.message.trim();
      if (message.length === 0) {
        return c.json({ error: 'message must not be empty.', code: 'VALIDATION_ERROR' }, 400);
      }
      if (message.length > MAX_FEEDBACK_MESSAGE_CHARS) {
        return c.json(
          {
            error: `message must be ${MAX_FEEDBACK_MESSAGE_CHARS} characters or fewer.`,
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }

      const boardId = parseOptionalBoundedString(body.boardId, MAX_FEEDBACK_BOARD_ID_CHARS);
      if (boardId === undefined) {
        return c.json({ error: 'boardId must be a string.', code: 'VALIDATION_ERROR' }, 400);
      }

      const pageUrl = parseOptionalBoundedString(body.pageUrl, MAX_FEEDBACK_PAGE_URL_CHARS);
      if (pageUrl === undefined) {
        return c.json({ error: 'pageUrl must be a string.', code: 'VALIDATION_ERROR' }, 400);
      }

      let screenshotMime: string | null = null;
      let screenshotBytes: Uint8Array | null = null;
      if (body.screenshotDataUrl !== undefined && body.screenshotDataUrl !== null) {
        if (typeof body.screenshotDataUrl !== 'string') {
          return c.json(
            {
              error: 'screenshotDataUrl must be a base64 data URL string.',
              code: 'VALIDATION_ERROR',
            },
            400,
          );
        }
        const trimmedShot = body.screenshotDataUrl.trim();
        if (trimmedShot.length > 0) {
          const decoded = decodeBase64DataUrl(trimmedShot, {
            maxBytes: MAX_FEEDBACK_SCREENSHOT_BYTES,
          });
          const allowed = ALLOWED_SCREENSHOT_MIMES[decoded.mime];
          if (!allowed) {
            return c.json(
              {
                error: 'Screenshot must be a PNG, JPEG, or WebP image.',
                code: 'VALIDATION_ERROR',
              },
              400,
            );
          }
          validateBinaryMagicBytes(decoded.bytes, allowed.ext);
          screenshotMime = allowed.mimeType;
          screenshotBytes = decoded.bytes;
        }
      }

      if (
        deps.runtimeConfig.mode === 'cloud' &&
        deps.runtimeConfig.guest.mode === 'open' &&
        principal.workspaceKind === 'guest'
      ) {
        return c.json(
          {
            report: {
              id: randomUUID(),
              category,
              status: 'open' as const,
              hasScreenshot: screenshotBytes !== null,
              createdAt: new Date().toISOString(),
            },
          },
          201,
        );
      }

      const db =
        deps.authStore?.getDatabase() ??
        (deps.store instanceof SqliteCanvasStore ? deps.store.getDatabase() : null);
      if (!db) {
        return c.json({ error: 'Database unavailable', code: 'INTERNAL_ERROR' }, 500);
      }

      let userEmail: string | null = null;
      if (
        deps.runtimeConfig.mode === 'cloud' &&
        deps.authStore &&
        principal.workspaceKind !== 'guest'
      ) {
        const userRow = deps.authStore
          .getDatabase()
          .prepare('SELECT email FROM users WHERE id = ?')
          .get(principal.userId) as { email: string | null } | undefined;
        userEmail = userRow?.email ?? null;
      }

      const rawUserAgent = c.req.header('user-agent');
      const userAgent =
        rawUserAgent && rawUserAgent.trim().length > 0
          ? rawUserAgent.trim().slice(0, MAX_FEEDBACK_USER_AGENT_CHARS)
          : null;

      const created = insertSupportFeedbackReport(db, {
        userId: deps.runtimeConfig.mode === 'cloud' ? principal.userId : null,
        userEmail,
        workspaceId: principal.workspaceId ?? null,
        workspaceKind: principal.workspaceKind ?? null,
        workspaceRole: principal.workspaceRole ?? null,
        boardId,
        category,
        message,
        pageUrl,
        userAgent,
        screenshotMime,
        screenshotBytes,
      });

      return c.json(
        {
          report: {
            id: created.id,
            category: created.category,
            status: created.status,
            hasScreenshot: created.hasScreenshot,
            createdAt: created.createdAt,
          },
        },
        201,
      );
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/admin/feedback', (c) => {
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, getRequestPrincipal(c))) {
      return c.text('404 Not Found', 404);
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
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, getRequestPrincipal(c))) {
      return c.text('404 Not Found', 404);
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
    if (!isAuthorizedAdminPrincipal(deps.runtimeConfig, deps.authStore, getRequestPrincipal(c))) {
      return c.text('404 Not Found', 404);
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
