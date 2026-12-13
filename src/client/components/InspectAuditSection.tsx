import { CheckCircle2, ShieldAlert, Wand2 } from 'lucide-react';
import { useMemo } from 'react';
import type { CssTokenEntry } from '../../shared/types.js';
import { analyzeTokenContrast } from '../lib/contrast-fix.js';

export interface InspectAuditSectionProps {
  effectiveTokens: readonly CssTokenEntry[];
  draftOverrides: Readonly<Record<string, string>>;
  previewFixApplied: boolean;
  onPreviewFix: (tokenName: string, fixedHex: string) => void;
}

export function InspectAuditSection({
  effectiveTokens,
  draftOverrides,
  previewFixApplied,
  onPreviewFix,
}: InspectAuditSectionProps) {
  const contrast = useMemo(
    () => analyzeTokenContrast(effectiveTokens, draftOverrides),
    [effectiveTokens, draftOverrides],
  );

  if (!contrast.detected) {
    return (
      <div
        data-testid="audit-no-hex-pair"
        className="rounded-lg border p-2.5 text-[11.5px]"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-text-muted)',
        }}
      >
        {contrast.reason}
      </div>
    );
  }

  return (
    <div
      data-testid="audit-contrast-card"
      className="rounded-lg border p-2.5 space-y-2"
      style={{
        background: 'var(--oc-surface)',
        borderColor: contrast.passes ? 'var(--oc-border)' : 'var(--oc-danger)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold">
          {contrast.passes ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-success)' }} />
          ) : (
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-danger)' }} />
          )}
          <span>WCAG 4.5:1 Contrast</span>
        </div>
        <span
          data-testid="audit-contrast-ratio"
          className="oc-font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded"
          style={
            contrast.passes
              ? { background: 'var(--oc-success-bg)', color: 'var(--oc-success)' }
              : { background: 'var(--oc-danger-bg)', color: 'var(--oc-danger)' }
          }
        >
          {contrast.ratio.toFixed(2)}:1
        </span>
      </div>

      <div
        data-testid="audit-contrast-specimen"
        className="rounded-md border px-2.5 py-2 text-[12px] font-medium"
        style={{
          background: contrast.background.hex,
          color: contrast.foreground.hex,
          borderColor: 'var(--oc-border)',
        }}
      >
        <div>Readable body copy specimen</div>
        <div className="oc-font-mono text-[10px] opacity-85 mt-0.5">
          {contrast.foreground.name} ({contrast.foreground.hex}) on {contrast.background.name} (
          {contrast.background.hex})
        </div>
      </div>

      {!contrast.passes && contrast.suggestedFix && (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="oc-font-mono text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
            Fix {contrast.suggestedFix.tokenName} → {contrast.suggestedFix.fixedHex} (
            {contrast.suggestedFix.fixedRatio.toFixed(2)}:1)
          </span>
          <button
            type="button"
            data-testid="audit-preview-fix-btn"
            onClick={() =>
              onPreviewFix(contrast.suggestedFix!.tokenName, contrast.suggestedFix!.fixedHex)
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-white cursor-pointer shrink-0"
            style={{ background: 'var(--oc-brand)' }}
          >
            <Wand2 className="w-3 h-3" />
            <span>Preview fix</span>
          </button>
        </div>
      )}

      {previewFixApplied && (
        <p
          data-testid="audit-preview-fix-notice"
          className="text-[11px] font-medium"
          style={{ color: 'var(--oc-accent)' }}
        >
          Previewing fix. Save in Tweaks to keep this change.
        </p>
      )}
    </div>
  );
}
