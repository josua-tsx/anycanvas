import { Clock, ExternalLink, Sparkles } from 'lucide-react';
import type { AuthWorkspace, LatestPaymentSubmission, WorkspaceUsage } from '../../shared/types.js';

export interface WorkspacePlanUsageSectionProps {
  plan: 'free' | 'pro';
  workspace: AuthWorkspace | null | undefined;
  userId: string | null | undefined;
  usage: WorkspaceUsage | null;
  proUpgradeUrl?: string | null;
  proExpiresAt?: string | null;
  latestPaymentSubmission?: LatestPaymentSubmission | null;
  chromiumVisionEnabled?: boolean;
  /** Prefix for data-testid attributes (e.g. 'account' or 'workspace-account'). */
  testIdPrefix: string;
  /** Optional override for the upgrade CTA button's data-testid. */
  upgradeButtonTestId?: string;
}

export function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function formatProExpiryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function WorkspacePlanUsageSection({
  plan,
  workspace,
  userId,
  usage,
  proUpgradeUrl = null,
  proExpiresAt = null,
  latestPaymentSubmission = null,
  chromiumVisionEnabled = false,
  testIdPrefix,
  upgradeButtonTestId,
}: WorkspacePlanUsageSectionProps) {
  const isWorkspaceOwner = Boolean(userId) && workspace?.ownerUserId === userId;
  const needsOwnerUpgrade =
    Boolean(userId) && plan === 'free' && workspace?.kind === 'team' && !isWorkspaceOwner;

  const isPendingReview = latestPaymentSubmission?.status === 'pending' && isWorkspaceOwner;
  const showActiveProExpiry = plan === 'pro' && proExpiresAt !== null && isWorkspaceOwner;
  const showFreeUpgradeCta = plan === 'free' && isWorkspaceOwner && !needsOwnerUpgrade;
  const upgradeTestId = upgradeButtonTestId ?? `${testIdPrefix}-upgrade-btn`;

  return (
    <>
      {(usage || (plan === 'pro' && chromiumVisionEnabled)) && (
        <div
          data-testid={`${testIdPrefix}-usage-summary`}
          className="rounded-xl px-2.5 py-2 space-y-1 text-[11.5px]"
          style={{
            background: 'var(--oc-surface-2)',
            border: '1px solid var(--oc-border)',
          }}
        >
          {usage && (
            <>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--oc-text-muted)' }}>Boards</span>
                <span className="oc-font-mono font-medium tabular-nums">
                  {usage.boards} / {usage.maxBoards}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--oc-text-muted)' }}>Assets</span>
                <span className="oc-font-mono font-medium tabular-nums">
                  {formatMb(usage.assetBytes)} / {formatMb(usage.maxAssetBytes)} MB
                </span>
              </div>
            </>
          )}
          {plan === 'pro' && chromiumVisionEnabled && (
            <div
              data-testid={`${testIdPrefix}-vision-status`}
              className={
                usage
                  ? 'flex items-center justify-between pt-1 mt-1'
                  : 'flex items-center justify-between'
              }
              style={usage ? { borderTop: '1px solid var(--oc-border)' } : undefined}
            >
              <span style={{ color: 'var(--oc-text-muted)' }}>Cloud AI Vision</span>
              <span className="font-medium" style={{ color: 'var(--oc-accent)' }}>
                Enabled
              </span>
            </div>
          )}
        </div>
      )}

      {isPendingReview && (
        <a
          href="/upgrade"
          data-testid={`${testIdPrefix}-payment-pending-badge`}
          className="rounded-xl px-2.5 py-2 flex items-center gap-2 text-[11.5px] font-medium transition-opacity hover:opacity-90"
          style={{
            background: 'var(--oc-warning-bg)',
            color: 'var(--oc-warning)',
            border: '1px solid color-mix(in srgb, var(--oc-warning) 30%, transparent)',
          }}
        >
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Payment under review</span>
        </a>
      )}

      {showActiveProExpiry && proExpiresAt && (
        <div
          data-testid={`${testIdPrefix}-pro-active-summary`}
          className="rounded-xl px-2.5 py-2 space-y-1.5 text-[11.5px]"
          style={{
            background: 'var(--oc-success-bg)',
            border: '1px solid color-mix(in srgb, var(--oc-success) 30%, transparent)',
          }}
        >
          <div className="font-medium" style={{ color: 'var(--oc-success)' }}>
            Pro active until {formatProExpiryDate(proExpiresAt)}
          </div>
          {!isPendingReview && (
            <a
              href="/upgrade"
              data-testid={`${testIdPrefix}-renew-pro-btn`}
              className="h-7 px-2.5 rounded-lg text-[11.5px] font-semibold flex items-center justify-center gap-1.5 w-full transition-opacity hover:opacity-90"
              style={{
                background: 'var(--oc-surface)',
                color: 'var(--oc-text)',
                border: '1px solid var(--oc-border-strong)',
              }}
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span>Renew Pro</span>
            </a>
          )}
        </div>
      )}

      {needsOwnerUpgrade && (
        <p
          data-testid={`${testIdPrefix}-upgrade-owner-only`}
          className="text-[11px] leading-snug px-1"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          This team is on Free. Its owner can upgrade to Pro to raise limits for everyone.
        </p>
      )}

      {showFreeUpgradeCta && !isPendingReview && (
        <div className="space-y-1.5">
          {proUpgradeUrl ? (
            <a
              href={proUpgradeUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={upgradeTestId}
              className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upgrade to Pro</span>
              <ExternalLink className="w-3 h-3 opacity-80" aria-hidden="true" />
            </a>
          ) : (
            <a
              href="/upgrade"
              data-testid={upgradeTestId}
              className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Upgrade to Pro</span>
            </a>
          )}
        </div>
      )}
    </>
  );
}
