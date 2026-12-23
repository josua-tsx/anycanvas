import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AdminTeamUser, AdminTeamUserSource } from '../../shared/types.js';
import { listAdminTeamUsers, updateAdminUserPlan } from '../lib/admin-api.js';
import { ApiError } from '../lib/api.js';
import { formatProExpiryDate } from './WorkspacePlanUsageSection.js';

export interface AdminTeamAccessTabProps {
  onCountsChange?: (counts: { total: number; envAllowlisted: number }) => void;
}

type TeamFilter = 'all' | AdminTeamUserSource;

const FOCUS_RING =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]';

const FILTER_OPTIONS: { value: TeamFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'admin_grant', label: 'Admin grant' },
  { value: 'env_allowlist', label: 'Env allowlist' },
  { value: 'legacy_timed', label: 'Legacy timed' },
];

function initialsFor(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function sourceBadge(source: AdminTeamUserSource): {
  label: string;
  background: string;
  color: string;
} {
  if (source === 'env_allowlist') {
    return {
      label: 'Env allowlist',
      background: 'var(--oc-accent-soft)',
      color: 'var(--oc-accent)',
    };
  }
  if (source === 'admin_grant') {
    return {
      label: 'Admin grant',
      background: 'var(--oc-success-bg)',
      color: 'var(--oc-success-text)',
    };
  }
  return {
    label: 'Legacy timed',
    background: 'var(--oc-warning-bg)',
    color: 'var(--oc-warning-text)',
  };
}

export function AdminTeamAccessTab({ onCountsChange }: AdminTeamAccessTabProps) {
  const [users, setUsers] = useState<AdminTeamUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<TeamFilter>('all');

  const [emailInput, setEmailInput] = useState('');
  const [actionBusy, setActionBusy] = useState<'grant' | 'revoke' | null>(null);
  const [rowBusyEmail, setRowBusyEmail] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await listAdminTeamUsers();
      setUsers(next);
      onCountsChange?.({
        total: next.length,
        envAllowlisted: next.filter((u) => u.source === 'env_allowlist').length,
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load Team access list.');
    } finally {
      setLoading(false);
    }
  }, [onCountsChange]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const counts = useMemo(() => {
    let adminGrant = 0;
    let envAllowlist = 0;
    let legacyTimed = 0;
    for (const user of users) {
      if (user.source === 'admin_grant') adminGrant += 1;
      else if (user.source === 'env_allowlist') envAllowlist += 1;
      else legacyTimed += 1;
    }
    return {
      all: users.length,
      admin_grant: adminGrant,
      env_allowlist: envAllowlist,
      legacy_timed: legacyTimed,
    };
  }, [users]);

  const filteredUsers = useMemo(
    () => (filter === 'all' ? users : users.filter((user) => user.source === filter)),
    [filter, users],
  );

  const handlePlanUpdate = async (
    targetEmail: string,
    action: 'grant' | 'revoke',
    fromRow = false,
  ) => {
    setActionError(null);
    setActionNotice(null);

    const trimmedEmail = targetEmail.trim();
    if (!trimmedEmail) {
      setActionError('Enter a verified user email address first.');
      return;
    }

    if (fromRow) {
      setRowBusyEmail(trimmedEmail);
    } else {
      setActionBusy(action);
    }

    try {
      const result = await updateAdminUserPlan(trimmedEmail, action);
      if (action === 'grant') {
        if (result.source === 'env_allowlist') {
          setActionNotice(
            `${result.email} is already allowlisted in OPEN_CANVAS_PRO_EMAILS (no DB change needed).`,
          );
        } else {
          setActionNotice(`Granted permanent Team access to ${result.email}.`);
        }
      } else {
        setActionNotice(`Revoked Team access for ${result.email}.`);
      }
      if (!fromRow) {
        setEmailInput('');
      }
      await loadUsers();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ENV_PRO_LOCKED') {
        setActionError(
          'This user is allowlisted in OPEN_CANVAS_PRO_EMAILS and cannot be revoked here.',
        );
      } else if (err instanceof ApiError && err.status === 404) {
        setActionError(`No verified user found for ${trimmedEmail}.`);
      } else {
        setActionError(err instanceof Error ? err.message : 'Could not update Team access.');
      }
    } finally {
      if (fromRow) {
        setRowBusyEmail(null);
      } else {
        setActionBusy(null);
      }
    }
  };

  return (
    <main
      data-testid="admin-team-access-tab"
      className="flex-1 max-w-[980px] w-full mx-auto px-4 sm:px-6 py-8 flex flex-col gap-6"
    >
      <section
        data-testid="admin-manage-team-section"
        className="rounded-2xl border p-6 space-y-4"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border-strong)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldCheck
              className="w-[18px] h-[18px] shrink-0"
              style={{ color: 'var(--oc-accent)' }}
              aria-hidden="true"
            />
            <h1 className="m-0 text-[15px] font-semibold">Manage Team Access</h1>
          </div>
          <span className="text-[12px]" style={{ color: 'var(--oc-text-subtle)' }}>
            Verified OAuth email required
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="email"
            value={emailInput}
            onChange={(e) => {
              setEmailInput(e.target.value);
              setActionError(null);
              setActionNotice(null);
            }}
            placeholder="user@example.com"
            aria-label="User email for Team access update"
            data-testid="admin-team-email-input"
            className={`flex-1 h-[40px] px-3.5 rounded-xl border text-[13px] ${FOCUS_RING}`}
            style={{
              background: 'var(--oc-bg)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          />
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={actionBusy !== null}
              data-testid="admin-grant-team-btn"
              onClick={() => void handlePlanUpdate(emailInput, 'grant')}
              className={`h-[40px] px-4 rounded-xl text-[13px] font-semibold text-white cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_RING}`}
              style={{ background: 'var(--oc-brand)' }}
            >
              {actionBusy === 'grant' ? 'Granting...' : 'Grant Team'}
            </button>
            <button
              type="button"
              disabled={actionBusy !== null}
              data-testid="admin-revoke-team-btn"
              onClick={() => void handlePlanUpdate(emailInput, 'revoke')}
              className={`h-[40px] px-4 rounded-xl border text-[13px] font-semibold cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_RING}`}
              style={{
                background: 'var(--oc-danger-bg)',
                borderColor: 'color-mix(in srgb, var(--oc-danger) 35%, transparent)',
                color: 'var(--oc-danger-text)',
              }}
            >
              {actionBusy === 'revoke' ? 'Revoking...' : 'Revoke Team'}
            </button>
          </div>
        </div>

        <p className="m-0 text-[12px]" style={{ color: 'var(--oc-text-subtle)' }}>
          Grants permanent Team access across personal and owned team workspaces. Env-allowlisted
          emails cannot be revoked here.
        </p>

        {actionError && (
          <div
            role="alert"
            data-testid="admin-team-action-error"
            className="rounded-xl border px-3 py-2 flex items-start gap-2 text-[12px]"
            style={{
              background: 'var(--oc-danger-bg)',
              color: 'var(--oc-danger-text)',
              borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
            }}
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {actionNotice && (
          <div
            role="status"
            data-testid="admin-team-action-notice"
            className="rounded-xl border px-3 py-2 flex items-start gap-2 text-[12px]"
            style={{
              background: 'var(--oc-success-bg)',
              color: 'var(--oc-success-text)',
              borderColor: 'color-mix(in srgb, var(--oc-success) 30%, transparent)',
            }}
          >
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{actionNotice}</span>
          </div>
        )}
      </section>

      <section
        data-testid="admin-team-accounts-section"
        className="rounded-2xl border overflow-hidden"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border-strong)' }}
      >
        <div
          className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-4"
          style={{ borderColor: 'var(--oc-border)' }}
        >
          <div className="flex items-center gap-2.5">
            <h2 className="m-0 text-[15px] font-semibold">Active Team Accounts</h2>
            <span
              data-testid="admin-team-total-count"
              className="oc-font-mono text-[11.5px] font-semibold px-2 py-0.5 rounded-md tabular-nums"
              style={{ background: 'var(--oc-surface-2)', color: 'var(--oc-text-muted)' }}
            >
              {users.length}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Filter Team accounts by source"
            className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-lg border text-[11.5px]"
            style={{ background: 'var(--oc-seg-track)', borderColor: 'var(--oc-border-strong)' }}
          >
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.value;
              const count = counts[opt.value];
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`admin-team-filter-${opt.value}`}
                  onClick={() => setFilter(opt.value)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${active ? 'font-semibold' : 'font-medium'} ${FOCUS_RING}`}
                  style={{
                    background: active ? 'var(--oc-seg-active-bg)' : 'transparent',
                    color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    boxShadow: active ? 'var(--oc-seg-active-shadow)' : undefined,
                  }}
                >
                  {opt.label} ({count})
                </button>
              );
            })}
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
            Loading Team accounts...
          </div>
        ) : loadError ? (
          <div className="p-6">
            <div
              role="alert"
              className="rounded-xl border p-3.5 text-[12.5px] flex items-center justify-between gap-3"
              style={{
                background: 'var(--oc-danger-bg)',
                color: 'var(--oc-danger-text)',
                borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
              }}
            >
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void loadUsers()}
                className={`text-[12px] font-semibold underline cursor-pointer shrink-0 ${FOCUS_RING}`}
              >
                Retry
              </button>
            </div>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div
            data-testid="admin-team-empty"
            className="py-12 px-4 text-center space-y-1.5"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            <div className="text-[13px] font-medium" style={{ color: 'var(--oc-text)' }}>
              No Team accounts
            </div>
            <p className="text-[12px]">No active Team accounts match the selected filter.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th
                    className="text-left font-semibold text-[11.5px] px-[18px] py-[11px] border-b"
                    style={{ color: 'var(--oc-text-subtle)', borderColor: 'var(--oc-border)' }}
                  >
                    User
                  </th>
                  <th
                    className="text-left font-semibold text-[11.5px] px-[18px] py-[11px] border-b"
                    style={{ color: 'var(--oc-text-subtle)', borderColor: 'var(--oc-border)' }}
                  >
                    Email
                  </th>
                  <th
                    className="text-left font-semibold text-[11.5px] px-[18px] py-[11px] border-b"
                    style={{ color: 'var(--oc-text-subtle)', borderColor: 'var(--oc-border)' }}
                  >
                    Source
                  </th>
                  <th
                    className="text-right font-semibold text-[11.5px] px-[18px] py-[11px] border-b"
                    style={{ color: 'var(--oc-text-subtle)', borderColor: 'var(--oc-border)' }}
                  >
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((user, idx) => {
                  const badge = sourceBadge(user.source);
                  const rowKey = user.userId ?? `env:${user.email}`;
                  const isLast = idx === filteredUsers.length - 1;
                  const canRevoke = user.source !== 'env_allowlist' && user.email.trim().length > 0;
                  const isEnv = user.source === 'env_allowlist';
                  const rowBusy = rowBusyEmail !== null && rowBusyEmail === user.email;

                  return (
                    <tr key={rowKey} data-testid={`admin-team-row-${user.email || user.userId}`}>
                      <td
                        className={`px-[18px] py-[14px] text-[13px] align-middle ${isLast ? '' : 'border-b'}`}
                        style={isLast ? undefined : { borderColor: 'var(--oc-border)' }}
                      >
                        <div className="flex items-center gap-2.5">
                          <div
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[11.5px] font-bold shrink-0"
                            style={
                              isEnv
                                ? {
                                    background: 'var(--oc-accent-soft)',
                                    color: 'var(--oc-accent)',
                                  }
                                : {
                                    background: 'var(--oc-surface-2)',
                                    color: 'var(--oc-text)',
                                  }
                            }
                          >
                            {initialsFor(user.name || user.email)}
                          </div>
                          <span className="font-semibold">{user.name}</span>
                        </div>
                      </td>

                      <td
                        className={`px-[18px] py-[14px] oc-font-mono text-[12.5px] align-middle ${isLast ? '' : 'border-b'}`}
                        style={{
                          color: 'var(--oc-text-muted)',
                          ...(isLast ? {} : { borderColor: 'var(--oc-border)' }),
                        }}
                      >
                        {user.email || '—'}
                      </td>

                      <td
                        className={`px-[18px] py-[14px] text-[13px] align-middle ${isLast ? '' : 'border-b'}`}
                        style={isLast ? undefined : { borderColor: 'var(--oc-border)' }}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="text-[11.5px] font-medium px-2.5 py-0.5 rounded-md"
                            style={{ background: badge.background, color: badge.color }}
                          >
                            {badge.label}
                          </span>
                          {user.source === 'admin_grant' && (
                            <span
                              className="text-[12px]"
                              style={{ color: 'var(--oc-text-subtle)' }}
                            >
                              Permanent
                            </span>
                          )}
                          {user.source === 'legacy_timed' && user.expiresAt && (
                            <span
                              className="text-[12px]"
                              style={{ color: 'var(--oc-text-subtle)' }}
                            >
                              Until {formatProExpiryDate(user.expiresAt)}
                            </span>
                          )}
                        </div>
                      </td>

                      <td
                        className={`px-[18px] py-[14px] text-right align-middle ${isLast ? '' : 'border-b'}`}
                        style={isLast ? undefined : { borderColor: 'var(--oc-border)' }}
                      >
                        {isEnv ? (
                          <span className="text-[12px]" style={{ color: 'var(--oc-text-subtle)' }}>
                            Managed by env
                          </span>
                        ) : canRevoke ? (
                          <button
                            type="button"
                            disabled={rowBusy || actionBusy !== null}
                            data-testid={`admin-team-revoke-${user.email}`}
                            onClick={() => void handlePlanUpdate(user.email, 'revoke', true)}
                            className={`h-7 px-3 rounded-lg border text-[12px] font-medium bg-transparent cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_RING}`}
                            style={{
                              borderColor: 'color-mix(in srgb, var(--oc-danger) 40%, transparent)',
                              color: 'var(--oc-danger-text)',
                            }}
                          >
                            {rowBusy ? 'Revoking...' : 'Revoke'}
                          </button>
                        ) : (
                          <span className="text-[12px]" style={{ color: 'var(--oc-text-subtle)' }}>
                            No verified email
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
