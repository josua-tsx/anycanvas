import {
  AlertCircle,
  Check,
  CheckCircle2,
  Lock,
  Maximize2,
  Receipt,
  ShieldCheck,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type {
  PaymentChannel,
  PaymentSubmissionStatus,
  PaymentSubmissionSummary,
} from '../../shared/types.js';
import {
  approveAdminPayment,
  listAdminPayments,
  rejectAdminPayment,
  updateAdminUserPlan,
} from '../lib/admin-api.js';
import { ApiError } from '../lib/api.js';
import { formatProExpiryDate } from './WorkspacePlanUsageSection.js';

export interface AdminPaymentsTabProps {
  onPendingCountChange?: (count: number) => void;
}

type PaymentFilter = PaymentSubmissionStatus | 'all';

const FOCUS_RING =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]';

const FILTER_OPTIONS: { value: PaymentFilter; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
];

const QUICK_REJECT_REASONS = [
  'Reference not found in Maya',
  'Blurry or cropped receipt',
  'Incorrect amount',
];

function channelLabel(channel: PaymentChannel): string {
  if (channel === 'maya') return 'Maya';
  if (channel === 'gcash') return 'GCash via QR Ph';
  return 'PH Bank via QR Ph';
}

function channelShortLabel(channel: PaymentChannel): string {
  if (channel === 'maya') return 'Maya';
  if (channel === 'gcash') return 'GCash';
  return 'Bank QR Ph';
}

function statusBadgeStyle(status: PaymentSubmissionStatus): {
  label: string;
  background: string;
  color: string;
} {
  if (status === 'approved') {
    return {
      label: 'Approved',
      background: 'var(--oc-success-bg)',
      color: 'var(--oc-success)',
    };
  }
  if (status === 'rejected') {
    return {
      label: 'Rejected',
      background: 'var(--oc-danger-bg)',
      color: 'var(--oc-danger)',
    };
  }
  return {
    label: 'Pending',
    background: 'var(--oc-warning-bg)',
    color: 'var(--oc-warning)',
  };
}

function initialsFor(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatAmountPhp(amountPhp: number): string {
  return `₱${amountPhp.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AdminPaymentsTab({ onPendingCountChange }: AdminPaymentsTabProps) {
  const [filter, setFilter] = useState<PaymentFilter>('pending');
  const [submissions, setSubmissions] = useState<PaymentSubmissionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [rejectReason, setRejectReason] = useState('');
  const [actionBusy, setActionBusy] = useState<'approve' | 'reject' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const [manualEmail, setManualEmail] = useState('');
  const [manualBusy, setManualBusy] = useState<'grant_30d' | 'revoke' | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualNotice, setManualNotice] = useState<string | null>(null);

  const loadPayments = useCallback(
    async (nextFilter: PaymentFilter) => {
      setLoading(true);
      setLoadError(null);
      try {
        const items = await listAdminPayments(nextFilter);
        setSubmissions(items);
        if (nextFilter === 'pending') {
          onPendingCountChange?.(items.length);
        } else if (nextFilter === 'all') {
          onPendingCountChange?.(items.filter((item) => item.status === 'pending').length);
        }
        setSelectedId((prev) => {
          if (prev && items.some((item) => item.id === prev)) {
            return prev;
          }
          return items[0]?.id ?? null;
        });
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Could not load payment submissions.');
      } finally {
        setLoading(false);
      }
    },
    [onPendingCountChange],
  );

  useEffect(() => {
    void loadPayments(filter);
  }, [filter, loadPayments]);

  useEffect(() => {
    if (!lightboxUrl) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightboxUrl(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxUrl]);

  const selected = submissions.find((item) => item.id === selectedId) ?? null;

  const handleSelectSubmission = (id: string) => {
    setSelectedId(id);
    setRejectReason('');
    setActionError(null);
    setActionNotice(null);
  };

  const applyReviewedSubmission = (updated: PaymentSubmissionSummary, notice: string) => {
    setSubmissions((prev) => {
      const next = prev.map((item) => (item.id === updated.id ? updated : item));
      const filtered = filter === 'all' ? next : next.filter((item) => item.status === filter);
      if (filter === 'pending' || filter === 'all') {
        onPendingCountChange?.(next.filter((item) => item.status === 'pending').length);
      }
      setSelectedId((current) => {
        if (filter === 'all') {
          return current;
        }
        return filtered[0]?.id ?? null;
      });
      return filtered;
    });
    setRejectReason('');
    setActionNotice(notice);
  };

  const handleApprove = async (submission: PaymentSubmissionSummary) => {
    setActionError(null);
    setActionNotice(null);
    setActionBusy('approve');
    try {
      const updated = await approveAdminPayment(submission.id);
      const grantedLabel = updated.grantedUntil
        ? ` Pro active until ${formatProExpiryDate(updated.grantedUntil)}.`
        : '';
      applyReviewedSubmission(
        updated,
        `Approved payment ${updated.referenceNumber}.${grantedLabel}`,
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_REVIEWED') {
        setActionError('This submission was already reviewed.');
        void loadPayments(filter);
      } else {
        setActionError(err instanceof Error ? err.message : 'Could not approve submission.');
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleReject = async (submission: PaymentSubmissionSummary, event: FormEvent) => {
    event.preventDefault();
    setActionError(null);
    setActionNotice(null);

    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setActionError('Please enter a rejection reason before rejecting.');
      return;
    }
    if (trimmed.length > 500) {
      setActionError('Rejection reason must be 500 characters or fewer.');
      return;
    }

    setActionBusy('reject');
    try {
      const updated = await rejectAdminPayment(submission.id, trimmed);
      applyReviewedSubmission(updated, `Rejected payment ${updated.referenceNumber}.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_REVIEWED') {
        setActionError('This submission was already reviewed.');
        void loadPayments(filter);
      } else {
        setActionError(err instanceof Error ? err.message : 'Could not reject submission.');
      }
    } finally {
      setActionBusy(null);
    }
  };

  const handleManualPlan = async (action: 'grant_30d' | 'revoke') => {
    setManualError(null);
    setManualNotice(null);

    const trimmedEmail = manualEmail.trim();
    if (!trimmedEmail) {
      setManualError('Enter a verified user email address first.');
      return;
    }

    setManualBusy(action);
    try {
      const result = await updateAdminUserPlan(trimmedEmail, action);
      if (action === 'grant_30d') {
        const until = result.proExpiresAt ? formatProExpiryDate(result.proExpiresAt) : '30 days';
        setManualNotice(`Granted 30 days of Pro to ${result.email} (active until ${until}).`);
      } else {
        setManualNotice(`Revoked DB-backed Pro for ${result.email}.`);
      }
      setManualEmail('');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ENV_PRO_LOCKED') {
        setManualError(
          'This user is allowlisted in OPEN_CANVAS_PRO_EMAILS and cannot be revoked here.',
        );
      } else if (err instanceof ApiError && err.status === 404) {
        setManualError(`No verified user found for ${trimmedEmail}.`);
      } else {
        setManualError(err instanceof Error ? err.message : 'Could not update user plan.');
      }
    } finally {
      setManualBusy(null);
    }
  };

  const manualSection = (
    <section
      data-testid="admin-manual-plan-section"
      className="rounded-2xl border p-5 space-y-3"
      style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck
            className="w-4 h-4 shrink-0"
            style={{ color: 'var(--oc-accent)' }}
            aria-hidden="true"
          />
          <h2 className="text-[13.5px] font-semibold">Manual Pro Plan Management</h2>
        </div>
        <span className="text-[11px]" style={{ color: 'var(--oc-text-subtle)' }}>
          Verified OAuth email required
        </span>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <input
          type="email"
          value={manualEmail}
          onChange={(e) => {
            setManualEmail(e.target.value);
            setManualError(null);
            setManualNotice(null);
          }}
          placeholder="user@example.com"
          aria-label="User email for manual Pro plan update"
          data-testid="admin-manual-email-input"
          className={`flex-1 h-9 px-3 rounded-xl border text-[12.5px] ${FOCUS_RING}`}
          style={{
            background: 'var(--oc-bg)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        />
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={manualBusy !== null}
            data-testid="admin-grant-pro-btn"
            onClick={() => void handleManualPlan('grant_30d')}
            className={`h-9 px-3.5 rounded-xl text-[12px] font-semibold text-white cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_RING}`}
            style={{ background: 'var(--oc-brand)' }}
          >
            {manualBusy === 'grant_30d' ? 'Granting...' : 'Grant 30d Pro'}
          </button>
          <button
            type="button"
            disabled={manualBusy !== null}
            data-testid="admin-revoke-pro-btn"
            onClick={() => void handleManualPlan('revoke')}
            className={`h-9 px-3.5 rounded-xl border text-[12px] font-semibold cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_RING}`}
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'color-mix(in srgb, var(--oc-danger) 35%, transparent)',
              color: 'var(--oc-danger)',
            }}
          >
            {manualBusy === 'revoke' ? 'Revoking...' : 'Revoke Pro'}
          </button>
        </div>
      </div>

      {manualError && (
        <div
          role="alert"
          data-testid="admin-manual-plan-error"
          className="rounded-xl border px-3 py-2 flex items-start gap-2 text-[12px]"
          style={{
            background: 'var(--oc-danger-bg)',
            color: 'var(--oc-danger)',
            borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
          }}
        >
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{manualError}</span>
        </div>
      )}

      {manualNotice && (
        <div
          role="status"
          data-testid="admin-manual-plan-notice"
          className="rounded-xl border px-3 py-2 flex items-start gap-2 text-[12px]"
          style={{
            background: 'var(--oc-success-bg)',
            color: 'var(--oc-success)',
            borderColor: 'color-mix(in srgb, var(--oc-success) 30%, transparent)',
          }}
        >
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{manualNotice}</span>
        </div>
      )}
    </section>
  );

  return (
    <div data-testid="admin-payments-tab" className="flex-1 flex flex-col lg:flex-row min-h-0">
      <aside
        className="w-full lg:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r flex flex-col"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <div className="p-3.5 border-b" style={{ borderColor: 'var(--oc-border)' }}>
          <div
            role="tablist"
            aria-label="Filter payments by status"
            className="inline-flex items-center gap-1 p-0.5 rounded-lg border text-[11px] w-full"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`admin-payments-filter-${opt.value}`}
                  onClick={() => {
                    setFilter(opt.value);
                    setActionError(null);
                    setActionNotice(null);
                  }}
                  className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${active ? 'font-semibold' : 'font-medium'} ${FOCUS_RING}`}
                  style={{
                    background: active ? 'var(--oc-surface-2)' : 'transparent',
                    color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  }}
                >
                  {opt.label}
                  {active && !loading ? ` (${submissions.length})` : ''}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-3 space-y-2 flex-1 overflow-y-auto max-h-[320px] lg:max-h-none">
          {loading ? (
            <div
              className="py-10 text-center text-[12.5px]"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Loading payment submissions...
            </div>
          ) : loadError ? (
            <div
              role="alert"
              className="rounded-xl border p-3 text-[12px] space-y-2"
              style={{
                background: 'var(--oc-danger-bg)',
                color: 'var(--oc-danger)',
                borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
              }}
            >
              <div>{loadError}</div>
              <button
                type="button"
                onClick={() => void loadPayments(filter)}
                className={`text-[12px] font-semibold underline cursor-pointer ${FOCUS_RING}`}
              >
                Retry
              </button>
            </div>
          ) : submissions.length === 0 ? (
            <div data-testid="admin-payments-empty" className="py-12 px-4 text-center space-y-1.5">
              <Receipt
                className="w-5 h-5 mx-auto"
                style={{ color: 'var(--oc-text-subtle)' }}
                aria-hidden="true"
              />
              <div className="text-[12.5px] font-medium">No submissions</div>
              <p className="text-[11.5px]" style={{ color: 'var(--oc-text-subtle)' }}>
                No payment proofs match the selected filter.
              </p>
            </div>
          ) : (
            submissions.map((item) => {
              const isSelected = item.id === selectedId;
              const badge = statusBadgeStyle(item.status);
              const accountLabel = item.userEmail ?? `No email (${item.userId})`;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`admin-payment-item-${item.id}`}
                  onClick={() => handleSelectSubmission(item.id)}
                  className={`w-full text-left rounded-xl border p-3.5 space-y-2.5 cursor-pointer transition-colors ${FOCUS_RING}`}
                  style={{
                    background: isSelected ? 'var(--oc-soft)' : 'var(--oc-bg)',
                    borderColor: isSelected
                      ? 'color-mix(in srgb, var(--oc-sky-bright) 48%, transparent)'
                      : 'var(--oc-border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-bold shrink-0"
                        style={
                          isSelected
                            ? { background: 'var(--oc-brand)', color: '#ffffff' }
                            : {
                                background: 'var(--oc-surface-2)',
                                color: 'var(--oc-text-muted)',
                                border: '1px solid var(--oc-border-strong)',
                              }
                        }
                      >
                        {initialsFor(item.userName || item.senderName)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold truncate">{item.userName}</div>
                        <div
                          className="text-[11px] truncate"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          {accountLabel}
                        </div>
                      </div>
                    </div>
                    <span className="oc-font-mono text-[11.5px] font-semibold tabular-nums shrink-0">
                      ₱{item.amountPhp}
                    </span>
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 pt-2 border-t text-[11px] oc-font-mono tabular-nums"
                    style={{
                      borderColor: isSelected
                        ? 'color-mix(in srgb, var(--oc-sky-bright) 22%, transparent)'
                        : 'var(--oc-border)',
                      color: 'var(--oc-text-muted)',
                    }}
                  >
                    <span className="truncate">
                      {channelShortLabel(item.paymentChannel)} | #{item.referenceNumber}
                    </span>
                    <span
                      className="text-[10.5px] font-sans font-medium px-1.5 py-0.5 rounded-md shrink-0"
                      style={{ background: badge.background, color: badge.color }}
                    >
                      {badge.label}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <main className="flex-1 p-5 sm:p-7 flex flex-col gap-6 overflow-y-auto">
        {actionNotice && (
          <div
            role="status"
            data-testid="admin-payment-action-notice"
            className="rounded-xl border px-3.5 py-2.5 flex items-start gap-2 text-[12.5px]"
            style={{
              background: 'var(--oc-success-bg)',
              color: 'var(--oc-success)',
              borderColor: 'color-mix(in srgb, var(--oc-success) 30%, transparent)',
            }}
          >
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{actionNotice}</span>
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            data-testid="admin-payment-action-error"
            className="rounded-xl border px-3.5 py-2.5 flex items-start gap-2 text-[12.5px]"
            style={{
              background: 'var(--oc-danger-bg)',
              color: 'var(--oc-danger)',
              borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
            }}
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {!selected ? (
          <div
            className="rounded-2xl border py-14 px-6 flex flex-col items-center justify-center text-center gap-2"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text-subtle)',
            }}
          >
            <Receipt className="w-6 h-6" aria-hidden="true" />
            <p className="text-[13px]">
              Select a payment submission to inspect its receipt and review status.
            </p>
          </div>
        ) : (
          <>
            <div
              className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b"
              style={{ borderColor: 'var(--oc-border)' }}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div
                  className="w-11 h-11 rounded-2xl flex items-center justify-center text-[15px] font-bold shrink-0"
                  style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                >
                  {initialsFor(selected.userName || selected.senderName)}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-[20px] font-semibold tracking-[-0.02em] truncate">
                      {selected.userName}
                    </h1>
                    {(() => {
                      const badge = statusBadgeStyle(selected.status);
                      return (
                        <span
                          data-testid="admin-payment-detail-status"
                          className="text-[11px] font-medium px-2 py-0.5 rounded-md"
                          style={{ background: badge.background, color: badge.color }}
                        >
                          {badge.label}
                        </span>
                      );
                    })()}
                  </div>
                  <p
                    className="text-[12.5px] mt-0.5 truncate"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    {selected.userEmail ?? selected.userId} | Submitted{' '}
                    {formatDateTime(selected.createdAt)}
                  </p>
                </div>
              </div>

              {selected.status === 'pending' && (
                <button
                  type="button"
                  disabled={actionBusy !== null}
                  data-testid="admin-approve-payment-btn"
                  onClick={() => void handleApprove(selected)}
                  className={`h-10 px-4 rounded-xl text-[13px] font-semibold text-white inline-flex items-center gap-2 cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed shrink-0 ${FOCUS_RING}`}
                  style={{ background: 'var(--oc-brand)' }}
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {actionBusy === 'approve' ? 'Approving...' : 'Approve & Grant 30d Pro'}
                  </span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              <section
                className="xl:col-span-6 rounded-2xl border flex flex-col overflow-hidden"
                style={{
                  background: 'var(--oc-surface)',
                  borderColor: 'var(--oc-border-strong)',
                }}
              >
                <div
                  className="px-4 py-3 border-b flex items-center justify-between text-[11.5px]"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Lock
                      className="w-3.5 h-3.5"
                      style={{ color: 'var(--oc-accent)' }}
                      aria-hidden="true"
                    />
                    <span>Receipt Screenshot</span>
                  </span>
                  <button
                    type="button"
                    data-testid="admin-receipt-fullsize-btn"
                    onClick={() =>
                      setLightboxUrl(
                        `/api/billing/submissions/${encodeURIComponent(selected.id)}/receipt`,
                      )
                    }
                    className={`inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-md border text-[11px] cursor-pointer hover:bg-[var(--oc-surface-2)] ${FOCUS_RING}`}
                    style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                  >
                    <Maximize2 className="w-3 h-3" aria-hidden="true" />
                    <span>Full size</span>
                  </button>
                </div>

                <div
                  className="p-6 flex items-center justify-center min-h-[280px]"
                  style={{ background: 'var(--oc-stage-bg)' }}
                >
                  <img
                    src={`/api/billing/submissions/${encodeURIComponent(selected.id)}/receipt`}
                    alt={`Payment receipt for ${selected.referenceNumber}`}
                    data-testid="admin-receipt-preview-img"
                    className="max-h-[360px] w-auto rounded-xl border object-contain"
                    style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-surface)' }}
                  />
                </div>

                <div
                  className="px-4 py-2.5 border-t flex items-center justify-between text-[11px] oc-font-mono"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-subtle)' }}
                >
                  <span>{selected.receiptMime}</span>
                  <span>Private BLOB</span>
                </div>
              </section>

              <div className="xl:col-span-6 flex flex-col gap-5">
                <section
                  className="rounded-2xl border p-5 space-y-3.5"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border-strong)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13.5px] font-semibold">Submission Details</h2>
                    <span
                      className="oc-font-mono text-[11px]"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      {selected.planCode}
                    </span>
                  </div>

                  <div className="divide-y divide-[var(--oc-border)] text-[12.5px]">
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <span style={{ color: 'var(--oc-text-subtle)' }}>Amount</span>
                      <span className="oc-font-mono font-bold tabular-nums">
                        {formatAmountPhp(selected.amountPhp)} (30 days)
                      </span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <span style={{ color: 'var(--oc-text-subtle)' }}>Reference number</span>
                      <span className="oc-font-mono font-semibold">{selected.referenceNumber}</span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <span style={{ color: 'var(--oc-text-subtle)' }}>Payment channel</span>
                      <span className="font-medium">{channelLabel(selected.paymentChannel)}</span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <span style={{ color: 'var(--oc-text-subtle)' }}>Sender name</span>
                      <span className="font-medium">{selected.senderName}</span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <span style={{ color: 'var(--oc-text-subtle)' }}>Account</span>
                      <span className="oc-font-mono text-[11.5px] truncate">
                        {selected.userEmail ?? selected.userId}
                      </span>
                    </div>
                    {selected.grantedUntil && (
                      <div className="py-2.5 flex items-center justify-between gap-3">
                        <span style={{ color: 'var(--oc-text-subtle)' }}>Pro granted until</span>
                        <span
                          className="oc-font-mono font-medium"
                          style={{ color: 'var(--oc-success)' }}
                        >
                          {formatProExpiryDate(selected.grantedUntil)}
                        </span>
                      </div>
                    )}
                    {selected.rejectionReason && (
                      <div className="pt-2.5">
                        <div className="text-[11px] mb-1" style={{ color: 'var(--oc-danger)' }}>
                          Rejection reason
                        </div>
                        <div
                          className="rounded-lg px-3 py-2 text-[12px] border"
                          style={{
                            background: 'var(--oc-danger-bg)',
                            borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
                            color: 'var(--oc-danger)',
                          }}
                        >
                          {selected.rejectionReason}
                        </div>
                      </div>
                    )}
                    {selected.note && (
                      <div className="pt-2.5">
                        <div
                          className="text-[11px] mb-1"
                          style={{ color: 'var(--oc-text-subtle)' }}
                        >
                          User note
                        </div>
                        <div
                          className="rounded-lg px-3 py-2 text-[12px] border"
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text-muted)',
                          }}
                        >
                          {selected.note}
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                {selected.status === 'pending' && (
                  <form
                    onSubmit={(e) => void handleReject(selected, e)}
                    data-testid="admin-reject-form"
                    className="rounded-2xl border p-5 space-y-3"
                    style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[13px] font-semibold">Reject Submission</h2>
                      <span className="text-[11px]" style={{ color: 'var(--oc-text-subtle)' }}>
                        Shown to user on /upgrade
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_REJECT_REASONS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setRejectReason(preset);
                            setActionError(null);
                          }}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer hover:bg-[var(--oc-surface-2)] ${FOCUS_RING}`}
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text-muted)',
                          }}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={rejectReason}
                        maxLength={500}
                        onChange={(e) => {
                          setRejectReason(e.target.value);
                          setActionError(null);
                        }}
                        placeholder="Enter rejection reason..."
                        aria-label="Rejection reason"
                        data-testid="admin-reject-reason-input"
                        className={`flex-1 h-9 px-3 rounded-xl border text-[12px] ${FOCUS_RING}`}
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      />
                      <button
                        type="submit"
                        disabled={actionBusy !== null}
                        data-testid="admin-reject-payment-btn"
                        className={`h-9 px-4 rounded-xl border text-[12.5px] font-semibold shrink-0 cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed ${FOCUS_RING}`}
                        style={{
                          background: 'var(--oc-danger-bg)',
                          borderColor: 'color-mix(in srgb, var(--oc-danger) 35%, transparent)',
                          color: 'var(--oc-danger)',
                        }}
                      >
                        {actionBusy === 'reject' ? 'Rejecting...' : 'Reject'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </>
        )}

        {manualSection}
      </main>

      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Receipt screenshot full size"
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
          style={{ background: 'rgba(10, 12, 16, 0.82)' }}
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            aria-label="Close receipt preview"
            onClick={() => setLightboxUrl(null)}
            className={`fixed top-5 right-5 h-9 w-9 rounded-lg border flex items-center justify-center cursor-pointer ${FOCUS_RING}`}
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
          <img
            src={lightboxUrl}
            alt="Payment receipt full size"
            className="max-h-[90vh] max-w-[90vw] rounded-xl border object-contain"
            style={{ borderColor: 'var(--oc-border-strong)', background: 'var(--oc-surface)' }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
