import type {
  PaymentSubmissionStatus,
  PaymentSubmissionSummary,
  SupportFeedbackStatus,
  SupportFeedbackSummary,
  WorkspacePlan,
} from '../../shared/types.js';
import { requestJson } from './api.js';

export interface AdminUserPlanResult {
  userId: string;
  email: string;
  plan: WorkspacePlan;
  proExpiresAt: string | null;
  proSource: 'manual_payment' | 'admin_grant' | null;
}

export interface AdminFeedbackListResponse {
  reports: SupportFeedbackSummary[];
  total: number;
}

export async function listAdminPayments(
  status: PaymentSubmissionStatus | 'all',
): Promise<PaymentSubmissionSummary[]> {
  const query = new URLSearchParams({ status });
  const data = await requestJson<{ submissions: PaymentSubmissionSummary[] }>(
    `/api/admin/payments?${query.toString()}`,
  );
  return data.submissions;
}

export async function approveAdminPayment(id: string): Promise<PaymentSubmissionSummary> {
  const data = await requestJson<{ submission: PaymentSubmissionSummary }>(
    `/api/admin/payments/${encodeURIComponent(id)}/approve`,
    { method: 'POST' },
  );
  return data.submission;
}

export async function rejectAdminPayment(
  id: string,
  reason: string,
): Promise<PaymentSubmissionSummary> {
  const data = await requestJson<{ submission: PaymentSubmissionSummary }>(
    `/api/admin/payments/${encodeURIComponent(id)}/reject`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
  );
  return data.submission;
}

export async function updateAdminUserPlan(
  email: string,
  action: 'grant_30d' | 'revoke',
): Promise<AdminUserPlanResult> {
  return requestJson<AdminUserPlanResult>('/api/admin/users/plan', {
    method: 'POST',
    body: JSON.stringify({ email, action }),
  });
}

export async function listAdminFeedback(
  status: SupportFeedbackStatus | 'all' = 'all',
  limit = 50,
  offset = 0,
): Promise<AdminFeedbackListResponse> {
  const query = new URLSearchParams({
    status,
    limit: String(limit),
    offset: String(offset),
  });
  return requestJson<AdminFeedbackListResponse>(`/api/admin/feedback?${query.toString()}`);
}

export async function updateAdminFeedbackStatus(
  id: string,
  status: SupportFeedbackStatus,
): Promise<SupportFeedbackSummary> {
  const data = await requestJson<{ report: SupportFeedbackSummary }>(
    `/api/admin/feedback/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
  );
  return data.report;
}
