import { ExternalLink, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { AuthWorkspace, WorkspaceUsage } from '../../shared/types.js';

export interface WorkspacePlanUsageSectionProps {
  plan: 'free' | 'pro';
  workspace: AuthWorkspace | null | undefined;
  userId: string | null | undefined;
  usage: WorkspaceUsage | null;
  proUpgradeUrl?: string | null;
  chromiumVisionEnabled?: boolean;
  /** Prefix for data-testid attributes (e.g. 'account' or 'workspace-account'). */
  testIdPrefix: string;
  /** Optional override for the upgrade CTA button's data-testid. */
  upgradeButtonTestId?: string;
}

export function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function WorkspacePlanUsageSection({
  plan,
  workspace,
  userId,
  usage,
  proUpgradeUrl = null,
  chromiumVisionEnabled = false,
  testIdPrefix,
  upgradeButtonTestId,
}: WorkspacePlanUsageSectionProps) {
  const [upgradeNotice, setUpgradeNotice] = useState(false);

  // A team's plan follows its owner's, so a member buying Pro would only upgrade their own
  // personal workspace. Point them at the owner instead of a self-serve CTA.
  const needsOwnerUpgrade =
    Boolean(userId) &&
    plan === 'free' &&
    workspace?.kind === 'team' &&
    workspace.ownerUserId !== userId;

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

      {needsOwnerUpgrade && (
        <p
          data-testid={`${testIdPrefix}-upgrade-owner-only`}
          className="text-[11px] leading-snug px-1"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          This team is on Free. Its owner can upgrade to Pro to raise limits for everyone.
        </p>
      )}

      {plan === 'free' && !needsOwnerUpgrade && (
        <div className="space-y-1.5">
          {proUpgradeUrl ? (
            <a
              href={proUpgradeUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid={upgradeTestId}
              className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Upgrade to Pro ($9/mo)</span>
              <ExternalLink className="w-3 h-3 opacity-80" />
            </a>
          ) : (
            <button
              type="button"
              data-testid={upgradeTestId}
              onClick={() => setUpgradeNotice((prev) => !prev)}
              className="oc-sky-cta h-8 px-3 rounded-xl text-[12px] font-semibold text-white flex items-center justify-center gap-1.5 w-full cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Upgrade to Pro ($9/mo)</span>
            </button>
          )}
          {upgradeNotice && !proUpgradeUrl && (
            <p
              data-testid={`${testIdPrefix}-upgrade-notice`}
              className="text-[11px] leading-snug px-1"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              {chromiumVisionEnabled
                ? 'Pro upgrades coming soon (100 boards, 5 GB assets, Cloud AI Vision).'
                : 'Pro upgrades coming soon (100 boards, 5 GB assets).'}
            </p>
          )}
        </div>
      )}
    </>
  );
}
