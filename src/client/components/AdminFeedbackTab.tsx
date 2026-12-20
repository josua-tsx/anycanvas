import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Maximize2,
  MessageSquare,
  RotateCcw,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { SupportFeedbackStatus, SupportFeedbackSummary } from '../../shared/types.js';
import { listAdminFeedback, updateAdminFeedbackStatus } from '../lib/admin-api.js';
import { formatProExpiryDate } from './WorkspacePlanUsageSection.js';

export interface AdminFeedbackTabProps {
  onOpenCountChange?: (count: number) => void;
}

type FeedbackFilter = SupportFeedbackStatus | 'all';

const FOCUS_RING =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]';

const FILTER_OPTIONS: { value: FeedbackFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'all', label: 'All' },
];

function categoryLabel(category: SupportFeedbackSummary['category']): string {
  if (category === 'bug') return 'Bug';
  if (category === 'feature') return 'Feature';
  return 'Support';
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

export function AdminFeedbackTab({ onOpenCountChange }: AdminFeedbackTabProps) {
  const [filter, setFilter] = useState<FeedbackFilter>('open');
  const [reports, setReports] = useState<SupportFeedbackSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const loadReports = useCallback(
    async (nextFilter: FeedbackFilter) => {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdminFeedback(nextFilter, 50, 0);
        setReports(res.reports);
        setTotal(res.total);
        if (nextFilter === 'open') {
          onOpenCountChange?.(res.total);
        }
        setSelectedId((prev) => {
          if (prev && res.reports.some((item) => item.id === prev)) {
            return prev;
          }
          return res.reports[0]?.id ?? null;
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load feedback reports.');
      } finally {
        setLoading(false);
      }
    },
    [onOpenCountChange],
  );

  useEffect(() => {
    void loadReports(filter);
  }, [filter, loadReports]);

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

  const selected = reports.find((item) => item.id === selectedId) ?? null;

  const handleToggleStatus = async (report: SupportFeedbackSummary) => {
    const nextStatus: SupportFeedbackStatus = report.status === 'resolved' ? 'open' : 'resolved';
    setActionError(null);
    setUpdatingId(report.id);
    try {
      const updated = await updateAdminFeedbackStatus(report.id, nextStatus);
      setReports((prev) => {
        const mapped = prev.map((item) => (item.id === updated.id ? updated : item));
        if (filter === 'all') {
          return mapped;
        }
        return mapped.filter((item) => item.status === filter);
      });
      if (filter === 'open' && nextStatus === 'resolved') {
        setTotal((prev) => {
          const next = Math.max(0, prev - 1);
          onOpenCountChange?.(next);
          return next;
        });
      } else if (filter === 'resolved' && nextStatus === 'open') {
        setTotal((prev) => Math.max(0, prev - 1));
      } else if (filter === 'all') {
        const openCount = reports.filter((r) =>
          r.id === updated.id ? updated.status === 'open' : r.status === 'open',
        ).length;
        onOpenCountChange?.(openCount);
      }
      if (filter !== 'all') {
        setSelectedId((prev) => {
          if (prev !== updated.id) return prev;
          const remaining = reports.filter((r) => r.id !== updated.id);
          return remaining[0]?.id ?? null;
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update feedback status.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div data-testid="admin-feedback-tab" className="flex-1 flex flex-col lg:flex-row min-h-0">
      <aside
        className="w-full lg:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r flex flex-col"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <div className="p-3.5 border-b" style={{ borderColor: 'var(--oc-border)' }}>
          <div
            role="tablist"
            aria-label="Filter feedback by status"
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
                  data-testid={`admin-feedback-filter-${opt.value}`}
                  onClick={() => setFilter(opt.value)}
                  className={`flex-1 py-1.5 rounded-md cursor-pointer transition-colors ${active ? 'font-semibold' : 'font-medium'} ${FOCUS_RING}`}
                  style={{
                    background: active ? 'var(--oc-surface-2)' : 'transparent',
                    color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  }}
                >
                  {opt.label}
                  {active && !loading ? ` (${total})` : ''}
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
              Loading feedback reports...
            </div>
          ) : error ? (
            <div
              role="alert"
              className="rounded-xl border p-3 text-[12px] space-y-2"
              style={{
                background: 'var(--oc-danger-bg)',
                color: 'var(--oc-danger)',
                borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
              }}
            >
              <div>{error}</div>
              <button
                type="button"
                onClick={() => void loadReports(filter)}
                className={`text-[12px] font-semibold underline cursor-pointer ${FOCUS_RING}`}
              >
                Retry
              </button>
            </div>
          ) : reports.length === 0 ? (
            <div data-testid="admin-feedback-empty" className="py-12 px-4 text-center space-y-1.5">
              <MessageSquare
                className="w-5 h-5 mx-auto"
                style={{ color: 'var(--oc-text-subtle)' }}
                aria-hidden="true"
              />
              <div className="text-[12.5px] font-medium">No feedback reports</div>
              <p className="text-[11.5px]" style={{ color: 'var(--oc-text-subtle)' }}>
                Nothing matches the current filter.
              </p>
            </div>
          ) : (
            reports.map((report) => {
              const isSelected = report.id === selectedId;
              const isResolved = report.status === 'resolved';
              return (
                <button
                  key={report.id}
                  type="button"
                  data-testid={`admin-feedback-item-${report.id}`}
                  onClick={() => {
                    setSelectedId(report.id);
                    setActionError(null);
                  }}
                  className={`w-full text-left rounded-xl border p-3.5 space-y-2 cursor-pointer transition-colors ${FOCUS_RING}`}
                  style={{
                    background: isSelected ? 'var(--oc-soft)' : 'var(--oc-bg)',
                    borderColor: isSelected
                      ? 'color-mix(in srgb, var(--oc-sky-bright) 48%, transparent)'
                      : 'var(--oc-border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-[10.5px] font-semibold uppercase tracking-[0.04em] px-2 py-0.5 rounded-md border"
                      style={{
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text-muted)',
                      }}
                    >
                      {categoryLabel(report.category)}
                    </span>
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-md"
                      style={{
                        background: isResolved ? 'var(--oc-success-bg)' : 'var(--oc-warning-bg)',
                        color: isResolved ? 'var(--oc-success)' : 'var(--oc-warning)',
                      }}
                    >
                      {isResolved ? 'Resolved' : 'Open'}
                    </span>
                  </div>
                  <p className="text-[12.5px] line-clamp-2" style={{ color: 'var(--oc-text)' }}>
                    {report.message}
                  </p>
                  <div
                    className="flex items-center justify-between gap-2 pt-1.5 border-t text-[11px] oc-font-mono tabular-nums"
                    style={{
                      borderColor: isSelected
                        ? 'color-mix(in srgb, var(--oc-sky-bright) 22%, transparent)'
                        : 'var(--oc-border)',
                      color: 'var(--oc-text-subtle)',
                    }}
                  >
                    <span className="truncate">
                      {report.userEmail ?? report.userId ?? 'Anonymous'}
                    </span>
                    <span className="shrink-0">{formatProExpiryDate(report.createdAt)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <main className="flex-1 p-5 sm:p-7 overflow-y-auto">
        {!selected ? (
          <div
            className="h-full min-h-[260px] flex flex-col items-center justify-center text-center gap-2"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            <MessageSquare className="w-6 h-6" aria-hidden="true" />
            <p className="text-[13px]">
              Select a feedback report to inspect and update its status.
            </p>
          </div>
        ) : (
          <div className="max-w-[820px] space-y-5">
            <div
              className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b"
              style={{ borderColor: 'var(--oc-border)' }}
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-[20px] font-semibold tracking-[-0.02em]">
                    {categoryLabel(selected.category)} report
                  </h1>
                  <span
                    data-testid="admin-feedback-detail-status"
                    className="text-[11px] font-medium px-2 py-0.5 rounded-md"
                    style={{
                      background:
                        selected.status === 'resolved'
                          ? 'var(--oc-success-bg)'
                          : 'var(--oc-warning-bg)',
                      color:
                        selected.status === 'resolved' ? 'var(--oc-success)' : 'var(--oc-warning)',
                    }}
                  >
                    {selected.status === 'resolved' ? 'Resolved' : 'Open'}
                  </span>
                </div>
                <p className="text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                  {selected.userEmail ?? selected.userId ?? 'Anonymous'} | Submitted{' '}
                  {formatDateTime(selected.createdAt)}
                </p>
              </div>

              <button
                type="button"
                data-testid={
                  selected.status === 'resolved'
                    ? 'admin-feedback-reopen-btn'
                    : 'admin-feedback-resolve-btn'
                }
                disabled={updatingId === selected.id}
                onClick={() => void handleToggleStatus(selected)}
                className={`h-9 px-4 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-2 cursor-pointer transition-opacity disabled:opacity-60 disabled:cursor-not-allowed ${selected.status === 'resolved' ? 'border' : 'text-white'} ${FOCUS_RING}`}
                style={
                  selected.status === 'resolved'
                    ? {
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border-strong)',
                        color: 'var(--oc-text)',
                      }
                    : { background: 'var(--oc-brand)' }
                }
              >
                {selected.status === 'resolved' ? (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{updatingId === selected.id ? 'Updating...' : 'Reopen report'}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{updatingId === selected.id ? 'Resolving...' : 'Mark resolved'}</span>
                  </>
                )}
              </button>
            </div>

            {actionError && (
              <div
                role="alert"
                className="rounded-xl border px-3.5 py-2.5 flex items-start gap-2 text-[12px]"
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

            <section
              className="rounded-2xl border p-5 space-y-2.5"
              style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border-strong)' }}
            >
              <h2 className="text-[13px] font-semibold">Message</h2>
              <p
                className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words"
                style={{ color: 'var(--oc-text)' }}
              >
                {selected.message}
              </p>
            </section>

            <section
              className="rounded-2xl border p-5 space-y-3"
              style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
            >
              <h2 className="text-[13px] font-semibold">Context</h2>
              <div className="divide-y divide-[var(--oc-border)] text-[12.5px]">
                <div className="py-2 flex items-center justify-between gap-4">
                  <span style={{ color: 'var(--oc-text-subtle)' }}>Report ID</span>
                  <span className="oc-font-mono text-[11.5px] truncate">{selected.id}</span>
                </div>
                <div className="py-2 flex items-center justify-between gap-4">
                  <span style={{ color: 'var(--oc-text-subtle)' }}>Workspace</span>
                  <span className="oc-font-mono text-[11.5px] truncate">
                    {selected.workspaceKind ?? 'n/a'}
                    {selected.workspaceRole ? ` (${selected.workspaceRole})` : ''}
                  </span>
                </div>
                {selected.boardId && (
                  <div className="py-2 flex items-center justify-between gap-4">
                    <span style={{ color: 'var(--oc-text-subtle)' }}>Board ID</span>
                    <span className="oc-font-mono text-[11.5px] truncate">{selected.boardId}</span>
                  </div>
                )}
                {selected.pageUrl && (
                  <div className="py-2 flex items-center justify-between gap-4">
                    <span style={{ color: 'var(--oc-text-subtle)' }}>Page URL</span>
                    <a
                      href={selected.pageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={`inline-flex items-center gap-1 oc-font-mono text-[11.5px] truncate hover:underline ${FOCUS_RING}`}
                      style={{ color: 'var(--oc-accent)' }}
                    >
                      <span className="truncate max-w-[360px]">{selected.pageUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>
            </section>

            {selected.hasScreenshot && (
              <section
                className="rounded-2xl border overflow-hidden"
                style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border-strong)' }}
              >
                <div
                  className="px-4 py-3 border-b flex items-center justify-between text-[12px]"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <ImageIcon
                      className="w-3.5 h-3.5"
                      style={{ color: 'var(--oc-accent)' }}
                      aria-hidden="true"
                    />
                    <span>Attached Screenshot</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxUrl(
                        `/api/admin/feedback/${encodeURIComponent(selected.id)}/screenshot`,
                      )
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium cursor-pointer hover:bg-[var(--oc-surface-2)] ${FOCUS_RING}`}
                    style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                  >
                    <Maximize2 className="w-3 h-3" aria-hidden="true" />
                    <span>Full size</span>
                  </button>
                </div>
                <div
                  className="p-4 flex items-center justify-center"
                  style={{ background: 'var(--oc-stage-bg)' }}
                >
                  <img
                    src={`/api/admin/feedback/${encodeURIComponent(selected.id)}/screenshot`}
                    alt="Feedback screenshot"
                    className="max-h-[320px] w-auto rounded-xl border object-contain"
                    style={{ borderColor: 'var(--oc-border)' }}
                  />
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Feedback screenshot full size"
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
          style={{ background: 'rgba(10, 12, 16, 0.82)' }}
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            aria-label="Close preview"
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
            alt="Feedback screenshot full size"
            className="max-h-[90vh] max-w-[90vw] rounded-xl border object-contain"
            style={{ borderColor: 'var(--oc-border-strong)', background: 'var(--oc-surface)' }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
