import { randomUUID } from 'node:crypto';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type {
  SupportFeedbackCategory,
  SupportFeedbackStatus,
  SupportFeedbackSummary,
} from '../shared/types.js';

export const DEFAULT_FEEDBACK_LIST_LIMIT = 50;
export const MAX_FEEDBACK_LIST_LIMIT = 100;

export interface SupportFeedbackReportRow {
  id: string;
  user_id: string | null;
  user_email: string | null;
  workspace_id: string | null;
  workspace_kind: string | null;
  workspace_role: string | null;
  board_id: string | null;
  category: string;
  message: string;
  page_url: string | null;
  user_agent: string | null;
  screenshot_mime: string | null;
  has_screenshot: number;
  status: string;
  created_at: string;
}

export interface InsertSupportFeedbackInput {
  id?: string;
  userId: string | null;
  userEmail: string | null;
  workspaceId: string | null;
  workspaceKind: string | null;
  workspaceRole: string | null;
  boardId: string | null;
  category: SupportFeedbackCategory;
  message: string;
  pageUrl: string | null;
  userAgent: string | null;
  screenshotMime: string | null;
  screenshotBytes: Uint8Array | null;
  createdAt?: string;
}

export interface ListSupportFeedbackOptions {
  status?: SupportFeedbackStatus | 'all';
  limit?: number;
  offset?: number;
}

export interface ListSupportFeedbackResult {
  reports: SupportFeedbackSummary[];
  total: number;
}

export interface SupportFeedbackScreenshot {
  mimeType: string;
  bytes: Buffer;
}

function mapSummary(row: SupportFeedbackReportRow): SupportFeedbackSummary {
  const category =
    row.category === 'bug' || row.category === 'feature' || row.category === 'support'
      ? row.category
      : 'support';
  const status: SupportFeedbackStatus = row.status === 'resolved' ? 'resolved' : 'open';
  return {
    id: row.id,
    userId: row.user_id,
    userEmail: row.user_email,
    workspaceId: row.workspace_id,
    workspaceKind: row.workspace_kind,
    workspaceRole: row.workspace_role,
    boardId: row.board_id,
    category,
    message: row.message,
    pageUrl: row.page_url,
    userAgent: row.user_agent,
    hasScreenshot: row.has_screenshot === 1,
    screenshotMime: row.screenshot_mime,
    status,
    createdAt: row.created_at,
  };
}

const SUMMARY_SELECT = `
  SELECT
    id,
    user_id,
    user_email,
    workspace_id,
    workspace_kind,
    workspace_role,
    board_id,
    category,
    message,
    page_url,
    user_agent,
    screenshot_mime,
    CASE WHEN screenshot_bytes IS NOT NULL THEN 1 ELSE 0 END AS has_screenshot,
    status,
    created_at
  FROM support_feedback_reports
`;

export function clampFeedbackLimit(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_FEEDBACK_LIST_LIMIT;
  }
  const intVal = Math.floor(raw);
  if (intVal < 1) {
    return 1;
  }
  return Math.min(intVal, MAX_FEEDBACK_LIST_LIMIT);
}

export function clampFeedbackOffset(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return 0;
  }
  return Math.max(0, Math.floor(raw));
}

export function insertSupportFeedbackReport(
  db: DatabaseSyncType,
  input: InsertSupportFeedbackInput,
): SupportFeedbackSummary {
  const id = input.id ?? randomUUID();
  const createdAt = input.createdAt ?? new Date().toISOString();
  const hasScreenshot = input.screenshotBytes !== null && input.screenshotMime !== null;

  db.prepare(
    `INSERT INTO support_feedback_reports (
      id,
      user_id,
      user_email,
      workspace_id,
      workspace_kind,
      workspace_role,
      board_id,
      category,
      message,
      page_url,
      user_agent,
      screenshot_mime,
      screenshot_bytes,
      status,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
  ).run(
    id,
    input.userId,
    input.userEmail,
    input.workspaceId,
    input.workspaceKind,
    input.workspaceRole,
    input.boardId,
    input.category,
    input.message,
    input.pageUrl,
    input.userAgent,
    hasScreenshot ? input.screenshotMime : null,
    hasScreenshot ? input.screenshotBytes : null,
    createdAt,
  );

  return {
    id,
    userId: input.userId,
    userEmail: input.userEmail,
    workspaceId: input.workspaceId,
    workspaceKind: input.workspaceKind,
    workspaceRole: input.workspaceRole,
    boardId: input.boardId,
    category: input.category,
    message: input.message,
    pageUrl: input.pageUrl,
    userAgent: input.userAgent,
    hasScreenshot,
    screenshotMime: hasScreenshot ? input.screenshotMime : null,
    status: 'open',
    createdAt,
  };
}

export function listSupportFeedbackReports(
  db: DatabaseSyncType,
  options: ListSupportFeedbackOptions = {},
): ListSupportFeedbackResult {
  const status = options.status ?? 'all';
  const limit = clampFeedbackLimit(options.limit);
  const offset = clampFeedbackOffset(options.offset);

  if (status === 'open' || status === 'resolved') {
    const countRow = db
      .prepare('SELECT COUNT(*) AS total FROM support_feedback_reports WHERE status = ?')
      .get(status) as { total: number };
    const rows = db
      .prepare(
        `${SUMMARY_SELECT}
         WHERE status = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ? OFFSET ?`,
      )
      .all(status, limit, offset) as unknown as SupportFeedbackReportRow[];
    return {
      reports: rows.map(mapSummary),
      total: Number(countRow.total),
    };
  }

  const countRow = db.prepare('SELECT COUNT(*) AS total FROM support_feedback_reports').get() as {
    total: number;
  };
  const rows = db
    .prepare(
      `${SUMMARY_SELECT}
       ORDER BY created_at DESC, rowid DESC
       LIMIT ? OFFSET ?`,
    )
    .all(limit, offset) as unknown as SupportFeedbackReportRow[];
  return {
    reports: rows.map(mapSummary),
    total: Number(countRow.total),
  };
}

export function getSupportFeedbackScreenshot(
  db: DatabaseSyncType,
  reportId: string,
): SupportFeedbackScreenshot | null {
  const row = db
    .prepare('SELECT screenshot_mime, screenshot_bytes FROM support_feedback_reports WHERE id = ?')
    .get(reportId) as
    | { screenshot_mime: string | null; screenshot_bytes: Uint8Array | null }
    | undefined;
  if (!row?.screenshot_mime || !row.screenshot_bytes) {
    return null;
  }
  return {
    mimeType: row.screenshot_mime,
    bytes: Buffer.from(row.screenshot_bytes),
  };
}

export function updateSupportFeedbackStatus(
  db: DatabaseSyncType,
  reportId: string,
  status: SupportFeedbackStatus,
): SupportFeedbackSummary | null {
  const info = db
    .prepare('UPDATE support_feedback_reports SET status = ? WHERE id = ?')
    .run(status, reportId);
  if (info.changes === 0) {
    return null;
  }
  const row = db.prepare(`${SUMMARY_SELECT} WHERE id = ?`).get(reportId) as unknown as
    | SupportFeedbackReportRow
    | undefined;
  return row ? mapSummary(row) : null;
}
