import { AlertTriangle, ArrowLeft } from 'lucide-react';
import type { DesignSystemApplyMode } from '../../../shared/types.js';
import type {
  PendingDesignSystemSource,
  PendingReviewSummary,
} from '../../hooks/useDesignSystemWorkspace.js';
import { checkDesignSystemContrast } from '../../lib/design-system-tokens.js';

export interface DesignSystemReviewViewProps {
  summary: PendingReviewSummary;
  draftTokensCss: string;
  pendingSource: PendingDesignSystemSource | null;
  isBoardPopulated: boolean;
  saving: boolean;
  readOnly?: boolean;
  onChangeApplyMode: (mode: DesignSystemApplyMode) => void;
  onKeepEditing: () => void;
  onApply: () => void;
}

export function DesignSystemReviewView({
  summary,
  draftTokensCss,
  pendingSource,
  isBoardPopulated,
  saving,
  readOnly = false,
  onChangeApplyMode,
  onKeepEditing,
  onApply,
}: DesignSystemReviewViewProps) {
  const contrast = checkDesignSystemContrast(draftTokensCss);
  const showMergeReplace =
    pendingSource !== null &&
    (pendingSource.kind === 'blueprint' || pendingSource.kind === 'scan') &&
    isBoardPopulated;

  const affectedCount = summary.affectedArtboards.length;

  return (
    <div data-testid="ds-review-view" className="space-y-4">
      <button
        type="button"
        onClick={onKeepEditing}
        className="inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer"
        style={{ color: 'var(--oc-accent)' }}
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Keep editing</span>
      </button>

      <div>
        <h2 className="text-[15px] font-semibold">
          {pendingSource ? `Review ${pendingSource.label}` : 'Review changes'}
        </h2>
        <p className="text-[12px] mt-0.5" style={{ color: 'var(--oc-text-muted)' }}>
          Drag the divider across the preview or pick a thumbnail to compare screens.
        </p>
      </div>

      {showMergeReplace && (
        <div
          role="group"
          aria-label="Apply mode"
          className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
          style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
        >
          {(
            [
              { id: 'merge', label: 'Merge' },
              { id: 'replace', label: 'Replace' },
            ] as const
          ).map((opt) => {
            const active = pendingSource.applyMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`ds-review-mode-${opt.id}`}
                aria-pressed={active}
                onClick={() => onChangeApplyMode(opt.id)}
                className="h-7 rounded-lg text-[11.5px] font-medium cursor-pointer"
                style={{
                  background: active ? 'var(--oc-active-row-bg)' : 'transparent',
                  color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {contrast.detected && !contrast.passes && (
        <div
          role="status"
          className="rounded-xl border p-2.5 text-[11.5px] flex items-start gap-2"
          style={{
            background: 'var(--oc-warning-bg)',
            borderColor: 'var(--oc-warning)',
            color: 'var(--oc-warning)',
          }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {contrast.foreground.name} on {contrast.background.name} is {contrast.ratio.toFixed(2)}
            :1 (below 4.5:1).
          </span>
        </div>
      )}

      {summary.diffs.length === 0 ? (
        <p className="text-xs" style={{ color: 'var(--oc-text-muted)' }}>
          {pendingSource?.designMd
            ? 'Guidelines and structural notes will be updated.'
            : 'No CSS variable value differences detected.'}
        </p>
      ) : (
        <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
          {summary.diffs.map((diff) => (
            <div
              key={diff.name}
              className="rounded-xl border px-3 py-2 text-[11.5px] space-y-0.5"
              style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
            >
              <div className="font-mono font-semibold truncate">{diff.name}</div>
              <div className="font-mono text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                {diff.before ?? '(none)'} → {diff.after ?? '(removed)'}
              </div>
            </div>
          ))}
        </div>
      )}

      <div
        className="rounded-xl border p-3 text-[11.5px] space-y-1"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <div className="font-semibold">Affected screens</div>
        <div style={{ color: 'var(--oc-text-muted)' }}>
          {affectedCount > 0
            ? summary.affectedArtboards.map((a) => a.title).join(', ')
            : 'All screens on this board'}
        </div>
      </div>

      <button
        type="button"
        data-testid="ds-review-apply-btn"
        disabled={saving || readOnly}
        onClick={onApply}
        className="oc-sky-cta w-full h-9 rounded-full text-[12.5px] font-semibold cursor-pointer disabled:opacity-40"
      >
        {saving
          ? 'Applying...'
          : affectedCount > 0
            ? `Apply to ${affectedCount} ${affectedCount === 1 ? 'screen' : 'screens'}`
            : 'Apply changes'}
      </button>
    </div>
  );
}
