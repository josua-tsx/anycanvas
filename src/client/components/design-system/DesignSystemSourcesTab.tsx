import { FolderSearch, Layers, RefreshCw, Unlink } from 'lucide-react';
import { DESIGN_PRESETS } from '../../../shared/design-presets.js';

export interface DesignSystemSourcesTabProps {
  hasScanCodebase: boolean;
  hasApplyPreset: boolean;
  localFsEnabled?: boolean;
  scanPath: string;
  onScanPathChange: (value: string) => void;
  onScanCodebase: () => void;
  linkedPath: string;
  boardLinkedDesignMdPath: string | null;
  onLinkedPathChange: (value: string) => void;
  onRefreshFromDisk: () => void;
  onUnlinkPath: () => void;
  selectedPresetId: string;
  onSelectedPresetIdChange: (value: string) => void;
  onApplyPreset: () => void;
  busyAction: boolean;
  refreshing: boolean;
}

export function DesignSystemSourcesTab({
  hasScanCodebase,
  hasApplyPreset,
  localFsEnabled = true,
  scanPath,
  onScanPathChange,
  onScanCodebase,
  linkedPath,
  boardLinkedDesignMdPath,
  onLinkedPathChange,
  onRefreshFromDisk,
  onUnlinkPath,
  selectedPresetId,
  onSelectedPresetIdChange,
  onApplyPreset,
  busyAction,
  refreshing,
}: DesignSystemSourcesTabProps) {
  return (
    <div data-testid="ds-panel-sources" className="space-y-4">
      {hasScanCodebase && localFsEnabled && (
        <div
          data-testid="codebase-scan-section"
          className="space-y-1.5 pb-3.5"
          style={{ borderBottom: '1px solid var(--oc-border)' }}
        >
          <label
            className="flex items-center gap-1.5 text-xs font-medium"
            htmlFor="codebase-scan-path"
          >
            <FolderSearch className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
            Scan Local Codebase
          </label>
          <div className="flex items-center gap-2">
            <input
              id="codebase-scan-path"
              data-testid="codebase-scan-path"
              type="text"
              value={scanPath}
              onChange={(e) => onScanPathChange(e.target.value)}
              placeholder="/path/to/your/app"
              className="flex-1 rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
            <button
              type="button"
              data-testid="scan-codebase-btn"
              disabled={busyAction || !scanPath.trim()}
              onClick={onScanCodebase}
              className="rounded-md border px-2.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text)',
              }}
            >
              Scan
            </button>
          </div>
          <p className="text-[11px]" style={{ color: 'var(--oc-text-subtle)' }}>
            Reads DESIGN.md, CSS :root/@theme, *tokens.json, and package.json without executing JS.
          </p>
        </div>
      )}

      {localFsEnabled && (
        <div className="space-y-1.5 pb-3.5" style={{ borderBottom: '1px solid var(--oc-border)' }}>
          <label className="block text-xs font-medium" htmlFor="linked-design-md-path">
            Linked local DESIGN.md path
          </label>
          <input
            id="linked-design-md-path"
            type="text"
            value={linkedPath}
            onChange={(e) => onLinkedPathChange(e.target.value)}
            placeholder="/path/to/repo/DESIGN.md"
            className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={refreshing || (!linkedPath.trim() && !boardLinkedDesignMdPath)}
              onClick={onRefreshFromDisk}
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text)',
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh from Disk
            </button>
            {boardLinkedDesignMdPath && (
              <button
                type="button"
                onClick={onUnlinkPath}
                className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs cursor-pointer"
                style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
              >
                <Unlink className="w-3.5 h-3.5" />
                Unlink
              </button>
            )}
          </div>
        </div>
      )}

      {hasApplyPreset && (
        <div data-testid="output-blueprints-section" className="space-y-1.5">
          <label
            className="flex items-center gap-1.5 text-xs font-medium"
            htmlFor="design-preset-select"
          >
            <Layers className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
            Output-Type Blueprints
          </label>
          <div className="flex items-center gap-2">
            <select
              id="design-preset-select"
              data-testid="design-preset-select"
              value={selectedPresetId}
              onChange={(e) => onSelectedPresetIdChange(e.target.value)}
              className="flex-1 rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              {DESIGN_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="apply-preset-btn"
              disabled={busyAction}
              onClick={onApplyPreset}
              className="rounded-md border px-2.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border-strong)',
                color: 'var(--oc-text)',
              }}
            >
              Apply
            </button>
          </div>
          <p className="text-[11px]" style={{ color: 'var(--oc-text-subtle)' }}>
            {DESIGN_PRESETS.find((p) => p.id === selectedPresetId)?.summary}
          </p>
        </div>
      )}
    </div>
  );
}
