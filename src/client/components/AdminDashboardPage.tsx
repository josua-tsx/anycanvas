import { ArrowLeft, MessageSquare, Receipt, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import type { AuthState } from '../hooks/useAuth.js';
import { AdminFeedbackTab } from './AdminFeedbackTab.js';
import { AdminPaymentsTab } from './AdminPaymentsTab.js';
import { CloudEmblem } from './CloudEmblem.js';

export interface AdminDashboardPageProps {
  auth: AuthState;
  onBackToWorkspace?: () => void;
}

type AdminTab = 'payments' | 'feedback';

const FOCUS_RING =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]';

export function AdminDashboardPage({ auth, onBackToWorkspace }: AdminDashboardPageProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('payments');
  const [pendingPaymentsCount, setPendingPaymentsCount] = useState<number | null>(null);
  const [openFeedbackCount, setOpenFeedbackCount] = useState<number | null>(null);

  const handleBack = () => {
    if (onBackToWorkspace) {
      onBackToWorkspace();
    } else {
      window.location.href = '/';
    }
  };

  if (!auth.isAdmin) {
    return (
      <div
        data-testid="admin-access-denied"
        className="min-h-screen w-full flex flex-col items-center justify-center p-6"
        style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
      >
        <div
          className="max-w-[440px] w-full rounded-2xl border p-7 text-center space-y-4"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border-strong)',
            boxShadow: 'var(--oc-shadow-lg)',
          }}
        >
          <div
            className="w-11 h-11 rounded-2xl mx-auto flex items-center justify-center border"
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'color-mix(in srgb, var(--oc-danger) 30%, transparent)',
              color: 'var(--oc-danger)',
            }}
          >
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <div
              className="oc-font-mono text-[11px] font-semibold uppercase tracking-[0.06em]"
              style={{ color: 'var(--oc-danger)' }}
            >
              403 Access Denied
            </div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Admin access required</h1>
            <p className="text-[13px] leading-relaxed" style={{ color: 'var(--oc-text-muted)' }}>
              Your account does not have permission to view the AnyCanvas admin dashboard.
            </p>
          </div>
          <button
            type="button"
            data-testid="admin-back-to-workspace-btn"
            onClick={handleBack}
            className={`h-9 px-4 rounded-xl border text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--oc-surface-2)] ${FOCUS_RING}`}
            style={{
              background: 'var(--oc-bg)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to workspace</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="admin-dashboard-page"
      className="min-h-screen w-full flex flex-col"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <header
        className="h-[58px] px-4 sm:px-6 border-b flex items-center justify-between gap-3 shrink-0"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <CloudEmblem variant="tile" size={24} />
            <span className="text-[14px] font-semibold tracking-[-0.02em]">AnyCanvas</span>
            <span
              className="text-[11px] font-medium px-2 py-0.5 rounded-md border"
              style={{
                background: 'var(--oc-soft)',
                borderColor: 'color-mix(in srgb, var(--oc-sky-bright) 32%, transparent)',
                color: 'var(--oc-accent)',
              }}
            >
              Admin
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Admin sections"
            className="inline-flex items-center gap-1 p-1 rounded-xl border"
            style={{ background: 'var(--oc-seg-track)', borderColor: 'var(--oc-border)' }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'payments'}
              data-testid="admin-tab-payments"
              onClick={() => setActiveTab('payments')}
              className={`h-7 px-3 rounded-lg text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${activeTab === 'payments' ? 'font-semibold' : 'font-medium'} ${FOCUS_RING}`}
              style={{
                background: activeTab === 'payments' ? 'var(--oc-surface-2)' : 'transparent',
                color: activeTab === 'payments' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              <Receipt
                className="w-3.5 h-3.5"
                style={{ color: activeTab === 'payments' ? 'var(--oc-accent)' : undefined }}
                aria-hidden="true"
              />
              <span>Payments</span>
              {pendingPaymentsCount !== null && (
                <span
                  className="oc-font-mono text-[10.5px] px-1.5 rounded font-semibold tabular-nums"
                  style={{
                    background:
                      pendingPaymentsCount > 0 ? 'var(--oc-warning-bg)' : 'var(--oc-surface-2)',
                    color: pendingPaymentsCount > 0 ? 'var(--oc-warning)' : 'var(--oc-text-muted)',
                  }}
                >
                  {pendingPaymentsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'feedback'}
              data-testid="admin-tab-feedback"
              onClick={() => setActiveTab('feedback')}
              className={`h-7 px-3 rounded-lg text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${activeTab === 'feedback' ? 'font-semibold' : 'font-medium'} ${FOCUS_RING}`}
              style={{
                background: activeTab === 'feedback' ? 'var(--oc-surface-2)' : 'transparent',
                color: activeTab === 'feedback' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              <MessageSquare
                className="w-3.5 h-3.5"
                style={{ color: activeTab === 'feedback' ? 'var(--oc-accent)' : undefined }}
                aria-hidden="true"
              />
              <span>Feedback</span>
              {openFeedbackCount !== null && (
                <span
                  className="oc-font-mono text-[10.5px] px-1.5 rounded font-semibold tabular-nums"
                  style={{
                    background:
                      openFeedbackCount > 0 ? 'var(--oc-warning-bg)' : 'var(--oc-surface-2)',
                    color: openFeedbackCount > 0 ? 'var(--oc-warning)' : 'var(--oc-text-muted)',
                  }}
                >
                  {openFeedbackCount}
                </span>
              )}
            </button>
          </div>
        </div>

        <button
          type="button"
          data-testid="admin-back-to-studio-btn"
          onClick={handleBack}
          className={`h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--oc-surface-2)] shrink-0 ${FOCUS_RING}`}
          style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Studio</span>
        </button>
      </header>

      <div
        className="px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 text-[12px] shrink-0"
        style={{ background: 'var(--oc-stage-bg)', borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span style={{ color: 'var(--oc-text-subtle)' }}>Pending payments</span>
            <span
              className="oc-font-mono font-semibold tabular-nums px-2 py-0.5 rounded-md"
              style={{
                background:
                  (pendingPaymentsCount ?? 0) > 0 ? 'var(--oc-warning-bg)' : 'var(--oc-surface-2)',
                color:
                  (pendingPaymentsCount ?? 0) > 0 ? 'var(--oc-warning)' : 'var(--oc-text-muted)',
              }}
            >
              {pendingPaymentsCount ?? '--'}
            </span>
          </div>
          {openFeedbackCount !== null && (
            <>
              <div className="w-px h-4" style={{ background: 'var(--oc-border-strong)' }} />
              <div className="flex items-center gap-2">
                <span style={{ color: 'var(--oc-text-subtle)' }}>Open feedback</span>
                <span className="oc-font-mono font-semibold tabular-nums">{openFeedbackCount}</span>
              </div>
            </>
          )}
        </div>
        <div
          className="oc-font-mono text-[11px] truncate"
          style={{ color: 'var(--oc-text-subtle)' }}
        >
          Signed in as {auth.user?.email ?? auth.user?.name ?? 'Admin'}
        </div>
      </div>

      {activeTab === 'payments' ? (
        <AdminPaymentsTab onPendingCountChange={setPendingPaymentsCount} />
      ) : (
        <AdminFeedbackTab onOpenCountChange={setOpenFeedbackCount} />
      )}
    </div>
  );
}
