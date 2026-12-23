import type {
  AdminTeamUser,
  SupportFeedbackStatus,
  SupportFeedbackSummary,
  WorkspacePlan,
} from '../../shared/types.js';
import { requestJson } from './api.js';

export interface AdminUserPlanResult {
  userId: string;
  email: string;
  plan: WorkspacePlan;
  source: 'admin_grant' | 'env_allowlist' | null;
}

export interface AdminFeedbackListResponse {
  reports: SupportFeedbackSummary[];
  total: number;
}

export async function listAdminTeamUsers(): Promise<AdminTeamUser[]> {
  const data = await requestJson<{ users: AdminTeamUser[] }>('/api/admin/users/team');
  return data.users;
}

export async function updateAdminUserPlan(
  email: string,
  action: 'grant' | 'revoke',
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
