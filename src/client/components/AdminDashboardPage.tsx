import { ArrowLeft, MessageSquare, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { AuthState } from '../hooks/useAuth.js';
import { AdminFeedbackTab } from './AdminFeedbackTab.js';
import { AdminTeamAccessTab } from './AdminTeamAccessTab.js';
import { CloudEmblem } from './CloudEmblem.js';

export interface AdminDashboardPageProps {
  auth: AuthState;
  onBackToWorkspace?: () => void;
}

type AdminTab = 'team' | 'feedback';

const FOCUS_RING =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]';

export function AdminDashboardPage({ auth, onBackToWorkspace }: AdminDashboardPageProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('team');
  const [teamCounts, setTeamCounts] = useState<{ total: number; envAllowlisted: number } | null>(
    null,
  );
  const [openFeedbackCount, setOpenFeedbackCount] = useState<number | null>(null);

  const handleBack = () => {
    if (onBackToWorkspace) {
      onBackToWorkspace();
    } else {
      window.location.href = '/';
    }
  };

  return (
    <div
      data-testid="admin-dashboard-page"
      className="min-h-screen w-full flex flex-col"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <header
        className="h-[58px] px-4 sm:px-6 border-b flex items-center justify-between gap-3 shrink-0"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border-strong)' }}
      >
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <CloudEmblem variant="tile" size={24} />
            <span className="text-[14px] font-semibold tracking-[-0.02em]">AnyCanvas</span>
            <span
              className="text-[11px] font-medium px-2 py-0.5 rounded-md border"
              style={{
                background: 'var(--oc-accent-soft)',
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
            style={{ background: 'var(--oc-seg-track)', borderColor: 'var(--oc-border-strong)' }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'team'}
              data-testid="admin-tab-team"
              onClick={() => setActiveTab('team')}
              className={`h-7 px-3 rounded-lg text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${activeTab === 'team' ? 'font-semibold' : 'font-medium'} ${FOCUS_RING}`}
              style={{
                background: activeTab === 'team' ? 'var(--oc-seg-active-bg)' : 'transparent',
                color: activeTab === 'team' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                boxShadow: activeTab === 'team' ? 'var(--oc-seg-active-shadow)' : undefined,
              }}
            >
              <ShieldCheck
                className="w-3.5 h-3.5"
                style={{ color: activeTab === 'team' ? 'var(--oc-accent)' : undefined }}
                aria-hidden="true"
              />
              <span>Team Access</span>
              {teamCounts !== null && (
                <span
                  className="oc-font-mono text-[10.5px] px-1.5 rounded font-semibold tabular-nums"
                  style={{
                    background: 'var(--oc-accent-soft)',
                    color: 'var(--oc-accent)',
                  }}
                >
                  {teamCounts.total}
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
                background: activeTab === 'feedback' ? 'var(--oc-seg-active-bg)' : 'transparent',
                color: activeTab === 'feedback' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                boxShadow: activeTab === 'feedback' ? 'var(--oc-seg-active-shadow)' : undefined,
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
                    color:
                      openFeedbackCount > 0 ? 'var(--oc-warning-text)' : 'var(--oc-text-muted)',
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
          style={{ borderColor: 'var(--oc-border-strong)', color: 'var(--oc-text-muted)' }}
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Studio</span>
        </button>
      </header>

      <div
        className="min-h-[42px] px-4 sm:px-6 py-2 border-b flex flex-wrap items-center justify-between gap-3 text-[12px] shrink-0"
        style={{ background: 'var(--oc-stage-bg)', borderColor: 'var(--oc-border-strong)' }}
      >
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span style={{ color: 'var(--oc-text-subtle)' }}>Active Team accounts</span>
            <span
              className="oc-font-mono font-semibold tabular-nums px-2 py-0.5 rounded-md"
              style={{
                background: 'var(--oc-accent-soft)',
                color: 'var(--oc-accent)',
              }}
            >
              {teamCounts?.total ?? '--'}
            </span>
          </div>
          <div className="w-px h-4" style={{ background: 'var(--oc-border-strong)' }} />
          <div className="flex items-center gap-2">
            <span style={{ color: 'var(--oc-text-subtle)' }}>Env allowlisted</span>
            <span className="oc-font-mono font-semibold tabular-nums">
              {teamCounts?.envAllowlisted ?? '--'}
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
          className="oc-font-mono text-[11.5px] truncate"
          style={{ color: 'var(--oc-text-subtle)' }}
        >
          Signed in as {auth.user?.email ?? auth.user?.name ?? 'Admin'}
        </div>
      </div>

      {activeTab === 'team' ? (
        <AdminTeamAccessTab onCountsChange={setTeamCounts} />
      ) : (
        <AdminFeedbackTab onOpenCountChange={setOpenFeedbackCount} />
      )}
    </div>
  );
}
