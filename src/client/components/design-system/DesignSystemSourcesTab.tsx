import { FileCode2, FolderSearch, Layers, RefreshCw, Unlink, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { extractRootCssVariables, serializeRootTokensCss } from '../../../shared/css-tokens.js';
import { DESIGN_PRESETS } from '../../../shared/design-presets.js';
import { parseDesignTokens, TokenImportError } from '../../../shared/token-importer.js';
import { SAMPLE_IMPORT_CSS } from '../../lib/design-system-tokens.js';

export interface DesignSystemSourcesTabProps {
  savedTokensCss?: string;
  readOnly?: boolean;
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
  onStageImportTokens?: (tokensCss: string) => void;
  busyAction: boolean;
  refreshing: boolean;
}

export function DesignSystemSourcesTab({
  savedTokensCss = '',
  readOnly = false,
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
  onStageImportTokens,
  busyAction,
  refreshing,
}: DesignSystemSourcesTabProps) {
  const [importText, setImportText] = useState(SAMPLE_IMPORT_CSS);

  const savedMap = useMemo(
    () =>
      new Map(
        extractRootCssVariables(savedTokensCss, 'board-tokens').map((e) => [e.name, e.value]),
      ),
    [savedTokensCss],
  );

  const parsedImport = useMemo(() => {
    const trimmed = importText.trim();
    if (!trimmed) {
      return { tokens: null as Record<string, string> | null, error: null as string | null };
    }
    try {
      const tokens = parseDesignTokens(trimmed, 'auto');
      return { tokens, error: null };
    } catch (err) {
      return {
        tokens: null,
        error:
          err instanceof TokenImportError || err instanceof Error
            ? err.message
            : 'Invalid token input',
      };
    }
  }, [importText]);

  const selectedPreset =
    DESIGN_PRESETS.find((p) => p.id === selectedPresetId) ?? DESIGN_PRESETS[0]!;

  return (
    <div data-testid="ds-panel-sources" className="space-y-5">
      <div>
        <h2 className="text-[15px] font-semibold">Style sources</h2>
        <p className="text-[12px] mt-0.5" style={{ color: 'var(--oc-text-muted)' }}>
          Start with a blueprint, import tokens, or sync from a local project.
        </p>
      </div>

      {hasApplyPreset && !readOnly && (
        <section data-testid="output-blueprints-section" className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Layers className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
            <span>Choose a blueprint</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {DESIGN_PRESETS.map((preset) => {
              const active = preset.id === selectedPresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`ds-blueprint-card-${preset.id}`}
                  aria-pressed={active}
                  onClick={() => onSelectedPresetIdChange(preset.id)}
                  className="rounded-xl border p-2.5 text-left space-y-1.5 cursor-pointer transition-colors"
                  style={{
                    background: active ? 'var(--oc-active-row-bg)' : 'var(--oc-surface)',
                    borderColor: active ? 'var(--oc-accent)' : 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                >
                  <div
                    className="h-8 rounded-lg border px-2 flex items-center gap-1"
                    style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
                  >
                    <span
                      className="w-2.5 h-4 rounded-sm"
                      style={{ background: 'var(--oc-accent)', opacity: 0.45 }}
                    />
                    <span
                      className="flex-1 h-4 rounded-sm"
                      style={{ background: 'var(--oc-border-strong)' }}
                    />
                  </div>
                  <div className="text-[11.5px] font-semibold truncate">{preset.name}</div>
                </button>
              );
            })}
          </div>
          <p className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
            {selectedPreset.summary}
          </p>
          <button
            type="button"
            data-testid="apply-preset-btn"
            disabled={busyAction}
            onClick={onApplyPreset}
            className="oc-sky-cta w-full h-8 rounded-full text-[12px] font-semibold cursor-pointer disabled:opacity-40"
          >
            Preview {selectedPreset.name}
          </button>
        </section>
      )}

      {!readOnly && onStageImportTokens && (
        <section
          data-testid="ds-import-tokens-section"
          className="space-y-2 pt-3"
          style={{ borderTop: '1px solid var(--oc-border)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="ds-import-tokens-textarea"
              className="flex items-center gap-1.5 text-xs font-semibold"
            >
              <FileCode2 className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
              <span>Import tokens</span>
            </label>
            <label
              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] cursor-pointer"
              style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
            >
              <Upload className="w-3 h-3" />
              <span>Choose file</span>
              <input
                data-testid="import-tokens-file"
                type="file"
                accept=".css,.json,.txt"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setImportText(await file.text());
                  }
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          <textarea
            id="ds-import-tokens-textarea"
            data-testid="ds-import-tokens-textarea"
            rows={4}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder=":root { --oc-brand: #0369a1; }"
            className="w-full rounded-xl border p-2.5 text-[11.5px] font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
          {parsedImport.error && (
            <div
              data-testid="ds-import-error"
              role="alert"
              className="rounded-xl border px-2.5 py-2 text-[11px]"
              style={{
                background: 'var(--oc-danger-bg)',
                borderColor: 'var(--oc-danger)',
                color: 'var(--oc-danger)',
              }}
            >
              {parsedImport.error}
            </div>
          )}
          {parsedImport.tokens && (
            <div
              data-testid="ds-import-matches"
              className="rounded-xl border p-2.5 space-y-1 max-h-32 overflow-y-auto text-[11px]"
              style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
            >
              {Object.entries(parsedImport.tokens).map(([name, val]) => (
                <div key={name} className="flex items-center justify-between gap-2 font-mono">
                  <span className="truncate font-medium">{name}</span>
                  <span className="truncate" style={{ color: 'var(--oc-text-muted)' }}>
                    {savedMap.get(name) ? `${savedMap.get(name)} → ${val}` : val}
                  </span>
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            data-testid="ds-import-compare-btn"
            disabled={!parsedImport.tokens || busyAction}
            onClick={() => {
              if (parsedImport.tokens) {
                onStageImportTokens(serializeRootTokensCss(parsedImport.tokens));
              }
            }}
            className="w-full h-8 rounded-full border text-[12px] font-semibold cursor-pointer disabled:opacity-40"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border-strong)',
              color: 'var(--oc-text)',
            }}
          >
            Compare tokens
          </button>
        </section>
      )}

      {localFsEnabled && !readOnly && (
        <section
          data-testid="ds-local-project-section"
          className="space-y-3 pt-3"
          style={{ borderTop: '1px solid var(--oc-border)' }}
        >
          {hasScanCodebase && (
            <div data-testid="codebase-scan-section" className="space-y-1.5">
              <label
                className="flex items-center gap-1.5 text-xs font-semibold"
                htmlFor="codebase-scan-path"
              >
                <FolderSearch className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
                <span>Local project scan</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="codebase-scan-path"
                  data-testid="codebase-scan-path"
                  type="text"
                  value={scanPath}
                  onChange={(e) => onScanPathChange(e.target.value)}
                  placeholder="/path/to/your/app"
                  className="flex-1 rounded-lg border px-2.5 py-1.5 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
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
                  className="rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border-strong)',
                    color: 'var(--oc-text)',
                  }}
                >
                  Scan project
                </button>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold" htmlFor="linked-design-md-path">
              Linked DESIGN.md
            </label>
            <input
              id="linked-design-md-path"
              type="text"
              value={linkedPath}
              onChange={(e) => onLinkedPathChange(e.target.value)}
              placeholder="/path/to/repo/DESIGN.md"
              className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                data-testid="ds-refresh-disk-btn"
                disabled={refreshing || (!linkedPath.trim() && !boardLinkedDesignMdPath)}
                onClick={onRefreshFromDisk}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text)',
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh from disk</span>
              </button>
              {boardLinkedDesignMdPath && (
                <button
                  type="button"
                  data-testid="ds-unlink-disk-btn"
                  onClick={onUnlinkPath}
                  className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>Unlink document</span>
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {readOnly && (
        <p className="text-xs" style={{ color: 'var(--oc-text-muted)' }}>
          Viewers can inspect styles and guidelines, but cannot modify board sources.
        </p>
      )}
    </div>
  );
}
