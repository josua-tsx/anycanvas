import type { Context, Hono } from 'hono';
import type { PaymentChannel } from '../../shared/types.js';
import { isVerifiedAdminUser } from '../admin-auth.js';
import { validateBinaryMagicBytes } from '../asset-store.js';
import { decodeBase64DataUrl } from '../assets.js';
import { getRequestPrincipal } from '../auth-middleware.js';
import {
  createBillingSubmission,
  getBillingSubmissionReceipt,
  getPersonalWorkspacePlanForUser,
  getUserActiveProExpiresAt,
  listBillingSubmissionsForUser,
  PRO_MONTHLY_PRICE_LABEL,
  PRO_MONTHLY_PRICE_PHP,
} from '../billing-store.js';
import { rateLimitExceededResponse, SlidingWindowRateLimiter } from '../rate-limit.js';
import { type ApiRouteDeps, handleError, MAX_UPLOAD_JSON_BYTES, readJsonBody } from './context.js';

const BILLING_SUBMISSION_RATE_LIMIT = 5;
const BILLING_SUBMISSION_WINDOW_MS = 3_600_000;
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;
const MAX_SENDER_NAME_CHARS = 120;
const MAX_REFERENCE_NUMBER_CHARS = 80;
const MAX_NOTE_CHARS = 500;

const ALLOWED_RECEIPT_MIMES: Record<string, { ext: 'png' | 'jpg' | 'webp'; mimeType: string }> = {
  'image/png': { ext: 'png', mimeType: 'image/png' },
  'image/jpeg': { ext: 'jpg', mimeType: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mimeType: 'image/jpeg' },
  'image/webp': { ext: 'webp', mimeType: 'image/webp' },
};

function parsePaymentChannel(raw: unknown): PaymentChannel | null {
  if (raw === 'maya' || raw === 'gcash' || raw === 'bank_qrph') {
    return raw;
  }
  return null;
}

function requireCloudSignedInNonGuest(
  c: Context,
  deps: ApiRouteDeps,
  principal: ReturnType<typeof getRequestPrincipal>,
): Response | null {
  if (deps.runtimeConfig.mode !== 'cloud' || !deps.authStore) {
    return c.json({ error: 'Not Found', code: 'NOT_FOUND' }, 404);
  }
  if (principal.authKind === 'local') {
    return c.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, 401);
  }
  if (principal.workspaceKind === 'guest') {
    return c.json(
      { error: 'Please sign in with GitHub or Google to upgrade.', code: 'FORBIDDEN' },
      403,
    );
  }
  return null;
}

export function mountBillingRoutes(app: Hono, deps: ApiRouteDeps): void {
  const billingLimiter =
    deps.billingRateLimiter ??
    new SlidingWindowRateLimiter({ windowMs: BILLING_SUBMISSION_WINDOW_MS });

  app.get('/api/billing/status', (c) => {
    const principal = getRequestPrincipal(c);
    const guard = requireCloudSignedInNonGuest(c, deps, principal);
    if (guard) {
      return guard;
    }

    const authStore = deps.authStore!;
    const plan = getPersonalWorkspacePlanForUser(
      authStore,
      principal.userId,
      deps.runtimeConfig.plans.proEmails,
    );
    const proExpiresAt = getUserActiveProExpiresAt(
      authStore,
      principal.userId,
      deps.runtimeConfig.plans.proEmails,
    );
    const submissions = listBillingSubmissionsForUser(authStore, principal.userId);

    return c.json({
      plan,
      proExpiresAt,
      mayaQrUrl: deps.runtimeConfig.plans.mayaQrUrl,
      pricePhp: PRO_MONTHLY_PRICE_PHP,
      priceLabel: PRO_MONTHLY_PRICE_LABEL,
      submissions,
    });
  });

  app.post('/api/billing/submissions', async (c) => {
    const principal = getRequestPrincipal(c);
    const guard = requireCloudSignedInNonGuest(c, deps, principal);
    if (guard) {
      return guard;
    }

    const userLimit = billingLimiter.consume(
      `billing:submit:${principal.userId}`,
      BILLING_SUBMISSION_RATE_LIMIT,
    );
    if (!userLimit.allowed) {
      return rateLimitExceededResponse(c, userLimit.retryAfterSec);
    }

    try {
      const body = await readJsonBody<{
        senderName?: unknown;
        paymentChannel?: unknown;
        referenceNumber?: unknown;
        receiptDataUrl?: unknown;
        note?: unknown;
      }>(c, { maxBytes: MAX_UPLOAD_JSON_BYTES });

      if (typeof body.senderName !== 'string') {
        return c.json({ error: 'senderName is required.', code: 'VALIDATION_ERROR' }, 400);
      }
      const senderName = body.senderName.trim();
      if (senderName.length === 0 || senderName.length > MAX_SENDER_NAME_CHARS) {
        return c.json(
          {
            error: `senderName must be between 1 and ${MAX_SENDER_NAME_CHARS} characters.`,
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }

      const paymentChannel = parsePaymentChannel(body.paymentChannel);
      if (!paymentChannel) {
        return c.json(
          {
            error: 'paymentChannel must be "maya", "gcash", or "bank_qrph".',
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }

      if (typeof body.referenceNumber !== 'string') {
        return c.json({ error: 'referenceNumber is required.', code: 'VALIDATION_ERROR' }, 400);
      }
      const referenceNumber = body.referenceNumber.trim();
      if (referenceNumber.length === 0 || referenceNumber.length > MAX_REFERENCE_NUMBER_CHARS) {
        return c.json(
          {
            error: `referenceNumber must be between 1 and ${MAX_REFERENCE_NUMBER_CHARS} characters.`,
            code: 'VALIDATION_ERROR',
          },
          400,
        );
      }

      let note: string | null = null;
      if (body.note !== undefined && body.note !== null) {
        if (typeof body.note !== 'string') {
          return c.json({ error: 'note must be a string.', code: 'VALIDATION_ERROR' }, 400);
        }
        const trimmedNote = body.note.trim();
        if (trimmedNote.length > MAX_NOTE_CHARS) {
          return c.json(
            {
              error: `note must be ${MAX_NOTE_CHARS} characters or fewer.`,
              code: 'VALIDATION_ERROR',
            },
            400,
          );
        }
        note = trimmedNote.length > 0 ? trimmedNote : null;
      }

      if (typeof body.receiptDataUrl !== 'string' || body.receiptDataUrl.trim().length === 0) {
        return c.json({ error: 'receiptDataUrl is required.', code: 'VALIDATION_ERROR' }, 400);
      }

      const decoded = decodeBase64DataUrl(body.receiptDataUrl.trim(), {
        maxBytes: MAX_RECEIPT_BYTES,
      });
      const allowed = ALLOWED_RECEIPT_MIMES[decoded.mime];
      if (!allowed) {
        return c.json(
          { error: 'Receipt must be a PNG, JPEG, or WebP image.', code: 'VALIDATION_ERROR' },
          400,
        );
      }
      validateBinaryMagicBytes(decoded.bytes, allowed.ext);

      const submission = createBillingSubmission(deps.authStore!, {
        userId: principal.userId,
        senderName,
        paymentChannel,
        referenceNumber,
        note,
        receiptMime: allowed.mimeType,
        receiptBytes: decoded.bytes,
      });

      return c.json({ submission }, 201);
    } catch (err) {
      return handleError(c, err);
    }
  });

  app.get('/api/billing/submissions/:id/receipt', (c) => {
    const principal = getRequestPrincipal(c);
    const guard = requireCloudSignedInNonGuest(c, deps, principal);
    if (guard) {
      return guard;
    }

    const authStore = deps.authStore!;
    const receipt = getBillingSubmissionReceipt(authStore, c.req.param('id'));
    if (!receipt) {
      return c.json({ error: 'Receipt not found', code: 'NOT_FOUND' }, 404);
    }

    const isOwner = receipt.userId === principal.userId;
    const isAdmin = isVerifiedAdminUser(
      authStore,
      principal.userId,
      deps.runtimeConfig.adminEmails,
    );
    if (!isOwner && !isAdmin) {
      return c.json({ error: 'Forbidden', code: 'FORBIDDEN' }, 403);
    }

    return new Response(new Uint8Array(receipt.bytes), {
      status: 200,
      headers: {
        'Content-Type': receipt.mimeType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
}
