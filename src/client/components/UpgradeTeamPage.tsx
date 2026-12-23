import { ArrowLeft, ArrowUpRight, Check, Copy, Mail } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AuthState } from '../hooks/useAuth.js';
import { useHelpFeedback } from '../hooks/useHelpFeedback.js';
import { CloudEmblem } from './CloudEmblem.js';
import { HelpFeedbackModal } from './HelpFeedbackModal.js';
import { formatProExpiryDate } from './WorkspacePlanUsageSection.js';

export interface UpgradeTeamPageProps {
  auth: AuthState;
  supportEmail: string | null;
  onBackToStudio: () => void;
}

const FREE_FEATURES = [
  { strong: '20 boards', rest: ' per workspace' },
  { strong: '100 artboards', rest: ' per board (unlimited pages)' },
  { strong: '150 MiB', rest: ' asset storage' },
  { strong: null, rest: '3 MCP access tokens (240 writes/min)' },
  { strong: null, rest: 'Shareable /s/:token review links' },
  { strong: null, rest: 'Static HTML & CSS audits' },
] as const;

const TEAM_FEATURES = [
  { strong: '100 boards', rest: ' per workspace' },
  { strong: '250 artboards', rest: ' per board (unlimited pages)' },
  { strong: '5 GiB', rest: ' asset storage' },
  { strong: null, rest: '20 MCP access tokens (240 writes/min)' },
  { strong: 'Cloud AI Vision', rest: ' (Chromium QA & PDFs)' },
  { strong: 'Up to 5 Team workspaces', rest: ' (25 members each)' },
] as const;

function buildUpgradeMailto(supportEmail: string, userEmail: string | null | undefined): string {
  const subject = encodeURIComponent('AnyCanvas Team Access Request');
  const bodyLines = [
    'Hi AnyCanvas,',
    '',
    'I would like to request Team access for my account.',
    ...(userEmail ? [`Account email: ${userEmail}`] : []),
    '',
    'Thanks!',
  ];
  const body = encodeURIComponent(bodyLines.join('\n'));
  return `mailto:${supportEmail}?subject=${subject}&body=${body}`;
}

export function UpgradeTeamPage({ auth, supportEmail, onBackToStudio }: UpgradeTeamPageProps) {
  const helpFeedback = useHelpFeedback({ activeBoardId: null });
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const isTeamActive = auth.personalPlan === 'pro';
  const proExpiresAt = auth.proExpiresAt;
  const displayName = auth.user?.name || auth.user?.email || 'Account';

  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Upgrade to Team — AnyCanvas';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopyEmail = async () => {
    if (!supportEmail) {
      return;
    }
    setCopyFailed(false);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(supportEmail);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  return (
    <div
      data-testid="upgrade-team-page"
      className="min-h-screen w-full flex flex-col"
      style={{
        background: 'var(--oc-bg)',
        color: 'var(--oc-text)',
      }}
    >
      <header
        className="h-[56px] px-7 flex items-center justify-between border-b shrink-0"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-strong)',
        }}
      >
        <div className="flex items-center gap-4">
          <button
            type="button"
            data-testid="upgrade-back-btn"
            onClick={onBackToStudio}
            className="inline-flex items-center gap-1.5 text-[12.5px] font-medium px-2.5 py-1 rounded-lg border cursor-pointer transition-opacity hover:opacity-85"
            style={{
              background: 'transparent',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text-muted)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Studio</span>
          </button>
          <div className="flex items-center gap-2">
            <CloudEmblem variant="tile" size={24} />
            <span className="text-[14px] font-semibold tracking-[-0.02em]">AnyCanvas</span>
          </div>
        </div>

        <div className="text-[12.5px]" style={{ color: 'var(--oc-text-muted)' }}>
          Signed in as{' '}
          <span className="font-semibold" style={{ color: 'var(--oc-text)' }}>
            {displayName}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-[880px] w-full mx-auto px-6 py-8 flex flex-col justify-center gap-6 box-border">
        <div className="text-center max-w-[560px] mx-auto">
          <h1 className="m-0 text-[30px] font-semibold tracking-[-0.03em] leading-[1.15]">
            Upgrade to Team
          </h1>
          <p
            className="m-0 mt-2 text-[14px] leading-[1.55]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Start free with 20 boards and 100 artboards per board. Contact us when you need Cloud AI
            Vision QA, Team workspaces, and higher limits.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          <section
            data-testid="pricing-card-free"
            className="rounded-2xl border p-7 flex flex-col justify-between gap-6"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
            }}
          >
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="m-0 text-[18px] font-semibold">Free</h2>
                {!isTeamActive && (
                  <span
                    className="text-[11.5px] font-medium px-2.5 py-0.5 rounded-full border"
                    style={{
                      background: 'var(--oc-bg)',
                      borderColor: 'var(--oc-border-strong)',
                      color: 'var(--oc-text-muted)',
                    }}
                  >
                    Current plan
                  </span>
                )}
              </div>

              <div className="flex items-baseline gap-2 mb-3">
                <span className="oc-font-mono text-[32px] font-bold tracking-[-0.02em] tabular-nums">
                  Free
                </span>
                <span className="text-[13px]" style={{ color: 'var(--oc-text-subtle)' }}>
                  / forever
                </span>
              </div>

              <p
                className="m-0 text-[13px] leading-[1.5] mb-5"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Everything you need for solo UI exploration with any MCP coding agent.
              </p>

              <ul
                className="m-0 p-0 list-none space-y-2.5 pt-4 border-t text-[13px]"
                style={{
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                {FREE_FEATURES.map((feat) => (
                  <li
                    key={`${feat.strong ?? ''}${feat.rest}`}
                    className="flex items-center gap-2.5"
                  >
                    <Check
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--oc-text-subtle)' }}
                      aria-hidden="true"
                    />
                    <span>
                      {feat.strong && (
                        <strong style={{ color: 'var(--oc-text)' }}>{feat.strong}</strong>
                      )}
                      {feat.rest}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div
              className="w-full h-[40px] rounded-xl border text-[13px] font-medium flex items-center justify-center"
              style={{
                background: 'var(--oc-bg)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text-muted)',
              }}
            >
              {isTeamActive ? 'Included baseline' : 'Your current plan'}
            </div>
          </section>

          <section
            data-testid="pricing-card-team"
            className="rounded-2xl border p-7 flex flex-col justify-between gap-6"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'color-mix(in srgb, var(--oc-accent) 45%, transparent)',
              boxShadow: 'var(--oc-shadow-lg)',
            }}
          >
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="m-0 text-[18px] font-semibold">Team</h2>
                <span
                  data-testid="pricing-team-badge"
                  className="text-[11.5px] font-medium px-2.5 py-0.5 rounded-full border"
                  style={{
                    background: isTeamActive ? 'var(--oc-success-bg)' : 'var(--oc-soft)',
                    borderColor: isTeamActive
                      ? 'color-mix(in srgb, var(--oc-success) 35%, transparent)'
                      : 'color-mix(in srgb, var(--oc-accent) 30%, transparent)',
                    color: isTeamActive ? 'var(--oc-success)' : 'var(--oc-accent)',
                  }}
                >
                  {isTeamActive ? 'Active' : 'By request'}
                </span>
              </div>

              <div className="flex items-baseline gap-2 mb-3">
                <span className="text-[28px] font-bold tracking-[-0.025em]">
                  {isTeamActive ? 'Team plan active' : 'Contact owner'}
                </span>
                {!isTeamActive && (
                  <span className="text-[13px]" style={{ color: 'var(--oc-text-subtle)' }}>
                    / manual activation
                  </span>
                )}
              </div>

              <p
                className="m-0 text-[13px] leading-[1.5] mb-5"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                For teams and builders shipping multi-screen products with built-in visual QA.
              </p>

              <ul
                className="m-0 p-0 list-none space-y-2.5 pt-4 border-t text-[13px]"
                style={{
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                {TEAM_FEATURES.map((feat) => (
                  <li
                    key={`${feat.strong ?? ''}${feat.rest}`}
                    className="flex items-center gap-2.5"
                  >
                    <Check
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--oc-accent)' }}
                      aria-hidden="true"
                    />
                    <span>
                      {feat.strong && (
                        <strong style={{ color: 'var(--oc-text)' }}>{feat.strong}</strong>
                      )}
                      {feat.rest}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {isTeamActive ? (
              <div
                data-testid="team-plan-active-banner"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border text-[13px] font-semibold flex flex-col items-center justify-center gap-0.5 text-center"
                style={{
                  background: 'var(--oc-success-bg)',
                  borderColor: 'color-mix(in srgb, var(--oc-success) 35%, transparent)',
                  color: 'var(--oc-success)',
                }}
              >
                <span>Team plan active</span>
                {proExpiresAt && (
                  <span className="text-[12px] font-normal">
                    Team active until {formatProExpiryDate(proExpiresAt)}
                  </span>
                )}
              </div>
            ) : supportEmail ? (
              <div className="space-y-2.5">
                <a
                  href={buildUpgradeMailto(supportEmail, auth.user?.email)}
                  data-testid="contact-upgrade-btn"
                  className="oc-sky-cta w-full h-[40px] rounded-xl text-[13px] font-semibold text-white inline-flex items-center justify-center gap-2 no-underline"
                >
                  <Mail className="w-[15px] h-[15px]" aria-hidden="true" />
                  <span>Contact to upgrade</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </a>

                <div
                  className="h-[34px] px-3 rounded-[10px] border flex items-center justify-between gap-2"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border-strong)',
                  }}
                >
                  <span
                    data-testid="upgrade-support-email"
                    className="oc-font-mono text-[12px] truncate select-all tabular-nums"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    {supportEmail}
                  </span>
                  <button
                    type="button"
                    data-testid="copy-support-email-btn"
                    onClick={handleCopyEmail}
                    className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2 py-0.5 rounded-md cursor-pointer border-0 shrink-0"
                    style={{
                      background: 'var(--oc-surface-2)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    {copied ? (
                      <>
                        <Check className="w-3 h-3" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        <span>Copy email</span>
                      </>
                    )}
                  </button>
                </div>

                {copyFailed && (
                  <p
                    data-testid="copy-support-email-error"
                    className="m-0 text-[11.5px] text-center"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Could not copy automatically. Select and copy {supportEmail} above.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  data-testid="contact-upgrade-btn"
                  onClick={() => helpFeedback.openModal('support')}
                  className="oc-sky-cta w-full h-[40px] rounded-xl text-[13px] font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer border-0"
                >
                  <Mail className="w-[15px] h-[15px]" aria-hidden="true" />
                  <span>Contact to upgrade</span>
                </button>
                <p
                  className="m-0 text-[11.5px] text-center"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  Send a request through Help &amp; Feedback and we will enable Team access.
                </p>
              </div>
            )}
          </section>
        </div>

        <p
          className="m-0 text-[12.5px] text-center max-w-[620px] mx-auto leading-[1.5]"
          style={{ color: 'var(--oc-text-subtle)' }}
        >
          AnyCanvas is an independent side project. Reach out with your account email to request
          Team access — existing boards stay safe if downgraded.
        </p>
      </main>

      <HelpFeedbackModal
        feedback={helpFeedback}
        supportEmail={supportEmail}
        activeBoardId={null}
        workspaceKind={auth.workspace?.kind ?? null}
        workspaceRole={auth.role ?? null}
      />
    </div>
  );
}
