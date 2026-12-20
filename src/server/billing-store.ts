import { randomUUID } from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type {
  LatestPaymentSubmission,
  PaymentChannel,
  PaymentSubmissionStatus,
  PaymentSubmissionSummary,
  WorkspacePlan,
} from '../shared/types.js';
import type { SqliteAuthStore } from './auth-store.js';
import { isLinkableVerifiedEmail, normalizeEmail } from './oauth.js';

export const PRO_PLAN_CODE = 'pro_monthly_php';
export const PRO_MONTHLY_PRICE_PHP = 499;
export const PRO_MONTHLY_PRICE_LABEL = '₱499/mo';
export const PRO_DURATION_DAYS = 30;
export const PRO_DURATION_MS = PRO_DURATION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_PAYMENT_REJECTION_REASON_CHARS = 500;

export type BillingErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'PENDING_SUBMISSION_EXISTS'
  | 'DUPLICATE_REFERENCE'
  | 'ALREADY_REVIEWED'
  | 'ENV_PRO_LOCKED';

export class BillingError extends Error {
  readonly code: BillingErrorCode;
  readonly status: 400 | 404 | 409;

  constructor(code: BillingErrorCode, message: string, status: 400 | 404 | 409) {
    super(message);
    this.name = 'BillingError';
    this.code = code;
    this.status = status;
  }
}

interface PaymentSubmissionRow {
  id: string;
  user_id: string;
  user_name: string | null;
  user_email: string | null;
  plan_code: string;
  amount_php: number;
  sender_name: string;
  payment_channel: string;
  reference_number: string;
  reference_number_norm: string;
  note: string | null;
  receipt_mime: string;
  status: string;
  rejection_reason: string | null;
  reviewed_by_user_id: string | null;
  reviewed_at: string | null;
  granted_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateBillingSubmissionInput {
  userId: string;
  senderName: string;
  paymentChannel: PaymentChannel;
  referenceNumber: string;
  note: string | null;
  receiptMime: string;
  receiptBytes: Uint8Array;
}

export interface BillingReceipt {
  userId: string;
  mimeType: string;
  bytes: Buffer;
}

export interface AdminUserPlanResult {
  userId: string;
  email: string;
  plan: WorkspacePlan;
  proExpiresAt: string | null;
  proSource: 'admin_grant' | null;
}

const SUBMISSION_SELECT = `
  SELECT
    p.id,
    p.user_id,
    u.name AS user_name,
    p.user_email,
    p.plan_code,
    p.amount_php,
    p.sender_name,
    p.payment_channel,
    p.reference_number,
    p.reference_number_norm,
    p.note,
    p.receipt_mime,
    p.status,
    p.rejection_reason,
    p.reviewed_by_user_id,
    p.reviewed_at,
    p.granted_until,
    p.created_at,
    p.updated_at
  FROM pro_payment_submissions p
  LEFT JOIN users u ON u.id = p.user_id
`;

function mapPaymentChannel(raw: string): PaymentChannel {
  if (raw === 'gcash' || raw === 'bank_qrph') {
    return raw;
  }
  return 'maya';
}

function mapPaymentStatus(raw: string): PaymentSubmissionStatus {
  if (raw === 'approved' || raw === 'rejected') {
    return raw;
  }
  return 'pending';
}

function mapSubmissionRow(row: PaymentSubmissionRow): PaymentSubmissionSummary {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name ?? row.user_id,
    userEmail: row.user_email,
    planCode: row.plan_code,
    amountPhp: Number(row.amount_php),
    senderName: row.sender_name,
    paymentChannel: mapPaymentChannel(row.payment_channel),
    referenceNumber: row.reference_number,
    referenceNumberNorm: row.reference_number_norm,
    note: row.note,
    receiptMime: row.receipt_mime,
    status: mapPaymentStatus(row.status),
    rejectionReason: row.rejection_reason,
    reviewedByUserId: row.reviewed_by_user_id,
    reviewedAt: row.reviewed_at,
    grantedUntil: row.granted_until,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function normalizeReferenceNumber(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

function withImmediateTransaction<T>(db: DatabaseSyncType, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already closed.
    }
    throw err;
  }
}

function isUserAllowlistedPro(
  db: DatabaseSyncType,
  userId: string,
  proEmails: ReadonlySet<string>,
): boolean {
  if (proEmails.size === 0) {
    return false;
  }
  const userRow = db.prepare('SELECT email, email_verified FROM users WHERE id = ?').get(userId) as
    | { email: string | null; email_verified: number }
    | undefined;
  if (
    userRow &&
    isLinkableVerifiedEmail(userRow.email, userRow.email_verified === 1) &&
    userRow.email &&
    proEmails.has(normalizeEmail(userRow.email) ?? '')
  ) {
    return true;
  }
  const oauthRows = db
    .prepare('SELECT email, email_verified FROM oauth_accounts WHERE user_id = ?')
    .all(userId) as Array<{ email: string | null; email_verified: number }>;
  for (const row of oauthRows) {
    if (
      isLinkableVerifiedEmail(row.email, row.email_verified === 1) &&
      row.email &&
      proEmails.has(normalizeEmail(row.email) ?? '')
    ) {
      return true;
    }
  }
  return false;
}

function stackProExpiryIso(currentExpiresAt: string | null, nowMs: number): string {
  const currentMs = currentExpiresAt ? Date.parse(currentExpiresAt) : Number.NaN;
  const baseMs = Number.isFinite(currentMs) && currentMs > nowMs ? currentMs : nowMs;
  return new Date(baseMs + PRO_DURATION_MS).toISOString();
}

function setOwnerWorkspacesPlanTx(
  db: DatabaseSyncType,
  ownerUserId: string,
  plan: WorkspacePlan,
  nowIso: string,
): void {
  db.prepare(
    `UPDATE workspaces
     SET plan = ?, updated_at = ?
     WHERE owner_user_id = ? AND kind IN ('personal', 'team')`,
  ).run(plan, nowIso, ownerUserId);
}

export function getUserActiveProExpiresAt(
  authStore: SqliteAuthStore,
  userId: string,
  proEmails: ReadonlySet<string>,
): string | null {
  const db = authStore.getDatabase();
  if (isUserAllowlistedPro(db, userId, proEmails)) {
    return null;
  }
  const row = db.prepare('SELECT pro_expires_at FROM users WHERE id = ?').get(userId) as
    | { pro_expires_at: string | null }
    | undefined;
  if (!row?.pro_expires_at) {
    return null;
  }
  const expiresMs = Date.parse(row.pro_expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs <= authStore.nowMs()) {
    return null;
  }
  return row.pro_expires_at;
}

export function getLatestPaymentSubmissionForUser(
  authStore: SqliteAuthStore,
  userId: string,
): LatestPaymentSubmission | null {
  const db = authStore.getDatabase();
  const row = db
    .prepare(
      `SELECT id, status, rejection_reason, created_at
       FROM pro_payment_submissions
       WHERE user_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`,
    )
    .get(userId) as
    | { id: string; status: string; rejection_reason: string | null; created_at: string }
    | undefined;

  if (!row || row.status === 'approved') {
    return null;
  }
  if (row.status !== 'pending' && row.status !== 'rejected') {
    return null;
  }
  return {
    id: row.id,
    status: row.status,
    rejectionReason: row.status === 'rejected' ? row.rejection_reason : null,
    createdAt: row.created_at,
  };
}

export function getPersonalWorkspacePlanForUser(
  authStore: SqliteAuthStore,
  userId: string,
  proEmails: ReadonlySet<string>,
): WorkspacePlan {
  const db = authStore.getDatabase();
  const ws = db
    .prepare(
      "SELECT id, plan FROM workspaces WHERE owner_user_id = ? AND kind = 'personal' LIMIT 1",
    )
    .get(userId) as { id: string; plan: string } | undefined;
  if (!ws) {
    return getUserActiveProExpiresAt(authStore, userId, proEmails) !== null ||
      isUserAllowlistedPro(db, userId, proEmails)
      ? 'pro'
      : 'free';
  }
  return authStore.reconcileWorkspacePlan(ws.id, proEmails);
}

export function listBillingSubmissionsForUser(
  authStore: SqliteAuthStore,
  userId: string,
  limit = 20,
): PaymentSubmissionSummary[] {
  const db = authStore.getDatabase();
  const rows = db
    .prepare(
      `${SUBMISSION_SELECT}
       WHERE p.user_id = ?
       ORDER BY p.created_at DESC, p.rowid DESC
       LIMIT ?`,
    )
    .all(userId, Math.max(1, Math.min(limit, 50))) as unknown as PaymentSubmissionRow[];
  return rows.map(mapSubmissionRow);
}

export function createBillingSubmission(
  authStore: SqliteAuthStore,
  input: CreateBillingSubmissionInput,
): PaymentSubmissionSummary {
  const db = authStore.getDatabase();
  const referenceNumberNorm = normalizeReferenceNumber(input.referenceNumber);
  if (referenceNumberNorm.length === 0) {
    throw new BillingError('VALIDATION_ERROR', 'Reference number must not be empty.', 400);
  }

  return withImmediateTransaction(db, () => {
    const existingPending = db
      .prepare("SELECT id FROM pro_payment_submissions WHERE user_id = ? AND status = 'pending'")
      .get(input.userId) as { id: string } | undefined;
    if (existingPending) {
      throw new BillingError(
        'PENDING_SUBMISSION_EXISTS',
        'You already have a payment submission under review.',
        409,
      );
    }

    const existingRef = db
      .prepare(
        `SELECT id FROM pro_payment_submissions
         WHERE reference_number_norm = ? AND status IN ('pending', 'approved')`,
      )
      .get(referenceNumberNorm) as { id: string } | undefined;
    if (existingRef) {
      throw new BillingError(
        'DUPLICATE_REFERENCE',
        'This reference number has already been submitted.',
        409,
      );
    }

    const userRow = db.prepare('SELECT name, email FROM users WHERE id = ?').get(input.userId) as
      | { name: string; email: string | null }
      | undefined;
    if (!userRow) {
      throw new BillingError('NOT_FOUND', 'User not found.', 404);
    }

    const id = randomUUID();
    const nowIso = authStore.nowIso();

    try {
      db.prepare(
        `INSERT INTO pro_payment_submissions (
          id,
          user_id,
          user_email,
          plan_code,
          amount_php,
          sender_name,
          payment_channel,
          reference_number,
          reference_number_norm,
          note,
          receipt_mime,
          receipt_bytes,
          status,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      ).run(
        id,
        input.userId,
        userRow.email,
        PRO_PLAN_CODE,
        PRO_MONTHLY_PRICE_PHP,
        input.senderName,
        input.paymentChannel,
        input.referenceNumber,
        referenceNumberNorm,
        input.note,
        input.receiptMime,
        input.receiptBytes,
        nowIso,
        nowIso,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed') && msg.includes('reference_number_norm')) {
        throw new BillingError(
          'DUPLICATE_REFERENCE',
          'This reference number has already been submitted.',
          409,
        );
      }
      if (msg.includes('UNIQUE constraint failed') && msg.includes('user_id')) {
        throw new BillingError(
          'PENDING_SUBMISSION_EXISTS',
          'You already have a payment submission under review.',
          409,
        );
      }
      throw err;
    }

    const created = db
      .prepare(`${SUBMISSION_SELECT} WHERE p.id = ?`)
      .get(id) as unknown as PaymentSubmissionRow;
    return mapSubmissionRow(created);
  });
}

export function getBillingSubmissionReceipt(
  authStore: SqliteAuthStore,
  submissionId: string,
): BillingReceipt | null {
  const row = authStore
    .getDatabase()
    .prepare(
      'SELECT user_id, receipt_mime, receipt_bytes FROM pro_payment_submissions WHERE id = ?',
    )
    .get(submissionId) as
    | { user_id: string; receipt_mime: string; receipt_bytes: Uint8Array }
    | undefined;
  if (!row) {
    return null;
  }
  return {
    userId: row.user_id,
    mimeType: row.receipt_mime,
    bytes: Buffer.from(row.receipt_bytes),
  };
}

export function listAdminPaymentSubmissions(
  authStore: SqliteAuthStore,
  status: PaymentSubmissionStatus | 'all' = 'all',
  limit = 100,
): PaymentSubmissionSummary[] {
  const db = authStore.getDatabase();
  const safeLimit = Math.max(1, Math.min(limit, 200));
  if (status === 'all') {
    const rows = db
      .prepare(
        `${SUBMISSION_SELECT}
         ORDER BY p.created_at DESC, p.rowid DESC
         LIMIT ?`,
      )
      .all(safeLimit) as unknown as PaymentSubmissionRow[];
    return rows.map(mapSubmissionRow);
  }
  const rows = db
    .prepare(
      `${SUBMISSION_SELECT}
       WHERE p.status = ?
       ORDER BY p.created_at DESC, p.rowid DESC
       LIMIT ?`,
    )
    .all(status, safeLimit) as unknown as PaymentSubmissionRow[];
  return rows.map(mapSubmissionRow);
}

export function approvePaymentSubmission(
  authStore: SqliteAuthStore,
  submissionId: string,
  reviewerUserId: string,
): PaymentSubmissionSummary {
  const db = authStore.getDatabase();
  const nowMs = authStore.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  return withImmediateTransaction(db, () => {
    const existing = db
      .prepare('SELECT id, user_id, status FROM pro_payment_submissions WHERE id = ?')
      .get(submissionId) as { id: string; user_id: string; status: string } | undefined;
    if (!existing) {
      throw new BillingError('NOT_FOUND', 'Payment submission not found.', 404);
    }
    if (existing.status !== 'pending') {
      throw new BillingError(
        'ALREADY_REVIEWED',
        'This payment submission has already been reviewed.',
        409,
      );
    }

    const userRow = db
      .prepare('SELECT pro_expires_at FROM users WHERE id = ?')
      .get(existing.user_id) as { pro_expires_at: string | null } | undefined;
    if (!userRow) {
      throw new BillingError('NOT_FOUND', 'Submitting user not found.', 404);
    }

    const grantedUntil = stackProExpiryIso(userRow.pro_expires_at, nowMs);
    const updateInfo = db
      .prepare(
        `UPDATE pro_payment_submissions
         SET status = 'approved',
             reviewed_by_user_id = ?,
             reviewed_at = ?,
             granted_until = ?,
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(reviewerUserId, nowIso, grantedUntil, nowIso, submissionId);

    if (updateInfo.changes === 0) {
      throw new BillingError(
        'ALREADY_REVIEWED',
        'This payment submission has already been reviewed.',
        409,
      );
    }

    db.prepare(
      `UPDATE users
       SET pro_expires_at = ?, pro_source = 'manual_payment', updated_at = ?
       WHERE id = ?`,
    ).run(grantedUntil, nowIso, existing.user_id);

    setOwnerWorkspacesPlanTx(db, existing.user_id, 'pro', nowIso);

    const updated = db
      .prepare(`${SUBMISSION_SELECT} WHERE p.id = ?`)
      .get(submissionId) as unknown as PaymentSubmissionRow;
    return mapSubmissionRow(updated);
  });
}

export function rejectPaymentSubmission(
  authStore: SqliteAuthStore,
  submissionId: string,
  reviewerUserId: string,
  reason: string,
): PaymentSubmissionSummary {
  const trimmedReason = reason.trim();
  if (trimmedReason.length === 0) {
    throw new BillingError('VALIDATION_ERROR', 'Rejection reason is required.', 400);
  }
  if (trimmedReason.length > MAX_PAYMENT_REJECTION_REASON_CHARS) {
    throw new BillingError(
      'VALIDATION_ERROR',
      `Rejection reason must be ${MAX_PAYMENT_REJECTION_REASON_CHARS} characters or fewer.`,
      400,
    );
  }

  const db = authStore.getDatabase();
  const nowIso = authStore.nowIso();

  return withImmediateTransaction(db, () => {
    const existing = db
      .prepare('SELECT id, status FROM pro_payment_submissions WHERE id = ?')
      .get(submissionId) as { id: string; status: string } | undefined;
    if (!existing) {
      throw new BillingError('NOT_FOUND', 'Payment submission not found.', 404);
    }
    if (existing.status !== 'pending') {
      throw new BillingError(
        'ALREADY_REVIEWED',
        'This payment submission has already been reviewed.',
        409,
      );
    }

    const updateInfo = db
      .prepare(
        `UPDATE pro_payment_submissions
         SET status = 'rejected',
             rejection_reason = ?,
             reviewed_by_user_id = ?,
             reviewed_at = ?,
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(trimmedReason, reviewerUserId, nowIso, nowIso, submissionId);

    if (updateInfo.changes === 0) {
      throw new BillingError(
        'ALREADY_REVIEWED',
        'This payment submission has already been reviewed.',
        409,
      );
    }

    const updated = db
      .prepare(`${SUBMISSION_SELECT} WHERE p.id = ?`)
      .get(submissionId) as unknown as PaymentSubmissionRow;
    return mapSubmissionRow(updated);
  });
}

function findUserIdByVerifiedEmailTx(db: DatabaseSyncType, emailNorm: string): string | null {
  const userRow = db
    .prepare(
      `SELECT id, email, email_verified
       FROM users
       WHERE LOWER(email) = ? AND email_verified = 1
       LIMIT 1`,
    )
    .get(emailNorm) as { id: string; email: string | null; email_verified: number } | undefined;
  if (userRow && isLinkableVerifiedEmail(userRow.email, userRow.email_verified === 1)) {
    return userRow.id;
  }

  const oauthRow = db
    .prepare(
      `SELECT user_id, email, email_verified
       FROM oauth_accounts
       WHERE LOWER(email) = ? AND email_verified = 1
       LIMIT 1`,
    )
    .get(emailNorm) as
    | { user_id: string; email: string | null; email_verified: number }
    | undefined;
  if (oauthRow && isLinkableVerifiedEmail(oauthRow.email, oauthRow.email_verified === 1)) {
    return oauthRow.user_id;
  }
  return null;
}

export function adminUpdateUserPlan(
  authStore: SqliteAuthStore,
  emailRaw: string,
  action: 'grant_30d' | 'revoke',
  proEmails: ReadonlySet<string>,
): AdminUserPlanResult {
  const normalized = normalizeEmail(emailRaw);
  if (!normalized) {
    throw new BillingError('VALIDATION_ERROR', 'A valid email address is required.', 400);
  }

  const db = authStore.getDatabase();
  const nowMs = authStore.nowMs();
  const nowIso = new Date(nowMs).toISOString();

  return withImmediateTransaction(db, () => {
    const userId = findUserIdByVerifiedEmailTx(db, normalized);
    if (!userId) {
      throw new BillingError('NOT_FOUND', `No verified user found for ${normalized}.`, 404);
    }

    if (action === 'grant_30d') {
      const userRow = db.prepare('SELECT pro_expires_at FROM users WHERE id = ?').get(userId) as
        | { pro_expires_at: string | null }
        | undefined;
      const nextExpiresAt = stackProExpiryIso(userRow?.pro_expires_at ?? null, nowMs);
      db.prepare(
        `UPDATE users
         SET pro_expires_at = ?, pro_source = 'admin_grant', updated_at = ?
         WHERE id = ?`,
      ).run(nextExpiresAt, nowIso, userId);
      setOwnerWorkspacesPlanTx(db, userId, 'pro', nowIso);
      return {
        userId,
        email: normalized,
        plan: 'pro',
        proExpiresAt: nextExpiresAt,
        proSource: 'admin_grant',
      };
    }

    if (isUserAllowlistedPro(db, userId, proEmails)) {
      throw new BillingError(
        'ENV_PRO_LOCKED',
        'Cannot revoke Pro for a user allowlisted in OPEN_CANVAS_PRO_EMAILS.',
        409,
      );
    }

    db.prepare(
      `UPDATE users
       SET pro_expires_at = NULL, pro_source = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(nowIso, userId);
    setOwnerWorkspacesPlanTx(db, userId, 'free', nowIso);

    return {
      userId,
      email: normalized,
      plan: 'free',
      proExpiresAt: null,
      proSource: null,
    };
  });
}
