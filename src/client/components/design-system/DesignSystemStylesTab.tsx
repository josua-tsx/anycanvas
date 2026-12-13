import { AlertTriangle, Code2 } from 'lucide-react';
import { useMemo } from 'react';
import type { Artboard } from '../../../shared/types.js';
import {
  checkDesignSystemContrast,
  findTokenUsageArtboardIds,
  groupDesignTokens,
  toColorPickerHex,
} from '../../lib/design-system-tokens.js';

export interface DesignSystemStylesTabProps {
  boardName: string;
  artboards: Artboard[];
  tokensCss: string;
  rawCssMode: boolean;
  readOnly?: boolean;
  onToggleRawCss: () => void;
  onUpdateToken: (name: string, value: string) => void;
  onChangeRawCss: (value: string) => void;
}

export function DesignSystemStylesTab({
  boardName,
  artboards,
  tokensCss,
  rawCssMode,
  readOnly = false,
  onToggleRawCss,
  onUpdateToken,
  onChangeRawCss,
}: DesignSystemStylesTabProps) {
  const grouped = useMemo(() => groupDesignTokens(tokensCss), [tokensCss]);
  const contrastCheck = useMemo(() => checkDesignSystemContrast(tokensCss), [tokensCss]);
  const totalTokens = grouped.colors.length + grouped.sizes.length + grouped.other.length;

  return (
    <div data-testid="ds-panel-styles" className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em] truncate">{boardName}</h2>
          <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
            Shared styles across {artboards.length} {artboards.length === 1 ? 'screen' : 'screens'}
          </p>
        </div>
        <button
          type="button"
          data-testid="ds-toggle-raw-css"
          aria-pressed={rawCssMode}
          onClick={onToggleRawCss}
          className="h-7 px-2.5 rounded-full border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          style={{
            background: rawCssMode ? 'var(--oc-active-row-bg)' : 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>Edit raw CSS</span>
        </button>
      </div>

      {contrastCheck.detected && !contrastCheck.passes && (
        <div
          data-testid="ds-contrast-warning"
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
            {contrastCheck.foreground.name} on {contrastCheck.background.name} is{' '}
            {contrastCheck.ratio.toFixed(2)}:1 (below 4.5:1 WCAG AA).
          </span>
        </div>
      )}

      {rawCssMode ? (
        <div className="space-y-1.5">
          <label className="block text-xs font-medium" htmlFor="board-tokens-css">
            Shared `:root` CSS Tokens
          </label>
          <textarea
            id="board-tokens-css"
            data-testid="ds-raw-css-textarea"
            rows={12}
            disabled={readOnly}
            value={tokensCss}
            onChange={(e) => onChangeRawCss(e.target.value)}
            placeholder=":root { --oc-brand: #0369a1; }"
            className="w-full rounded-xl border p-3 text-xs font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] disabled:opacity-60"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
        </div>
      ) : totalTokens === 0 ? (
        <div
          className="rounded-xl border p-4 text-xs space-y-2"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          <p>No shared `:root` CSS variables defined yet.</p>
          <p>
            Pick a Blueprint or Import tokens in <strong>Sources</strong>, or switch to{' '}
            <strong>Edit raw CSS</strong>.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.colors.length > 0 && (
            <section className="space-y-2">
              <h3
                className="text-[11px] font-bold uppercase tracking-[0.06em]"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                Colors ({grouped.colors.length})
              </h3>
              <div className="space-y-1.5">
                {grouped.colors.map((entry) => {
                  const usedCount = findTokenUsageArtboardIds(entry.name, artboards).length;
                  return (
                    <div
                      key={entry.name}
                      data-testid={`ds-token-row-${entry.name}`}
                      className="rounded-xl border px-2.5 py-2 flex items-center justify-between gap-2"
                      style={{
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border)',
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="color"
                          disabled={readOnly}
                          aria-label={`${entry.name} color picker`}
                          value={toColorPickerHex(entry.value)}
                          onChange={(e) => onUpdateToken(entry.name, e.target.value)}
                          className="w-6 h-6 rounded border cursor-pointer shrink-0 disabled:opacity-50"
                          style={{ borderColor: 'var(--oc-border-strong)' }}
                        />
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-mono font-medium truncate">
                            {entry.name}
                          </div>
                          <div className="text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                            Used on {usedCount} {usedCount === 1 ? 'screen' : 'screens'}
                          </div>
                        </div>
                      </div>
                      <input
                        type="text"
                        disabled={readOnly}
                        aria-label={`${entry.name} value`}
                        value={entry.value}
                        onChange={(e) => onUpdateToken(entry.name, e.target.value)}
                        className="w-24 rounded-lg border px-2 py-1 text-[11px] font-mono text-right outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] disabled:opacity-60"
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {grouped.sizes.length > 0 && (
            <section className="space-y-2">
              <h3
                className="text-[11px] font-bold uppercase tracking-[0.06em]"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                Sizes &amp; numbers ({grouped.sizes.length})
              </h3>
              <div className="space-y-1.5">
                {grouped.sizes.map((entry) => {
                  const usedCount = findTokenUsageArtboardIds(entry.name, artboards).length;
                  return (
                    <div
                      key={entry.name}
                      data-testid={`ds-token-row-${entry.name}`}
                      className="rounded-xl border px-2.5 py-2 flex items-center justify-between gap-2"
                      style={{
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-mono font-medium truncate">
                          {entry.name}
                        </div>
                        <div className="text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                          Used on {usedCount} {usedCount === 1 ? 'screen' : 'screens'}
                        </div>
                      </div>
                      <input
                        type="text"
                        disabled={readOnly}
                        aria-label={`${entry.name} value`}
                        value={entry.value}
                        onChange={(e) => onUpdateToken(entry.name, e.target.value)}
                        className="w-24 rounded-lg border px-2 py-1 text-[11px] font-mono text-right outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] disabled:opacity-60"
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {grouped.other.length > 0 && (
            <section className="space-y-2">
              <h3
                className="text-[11px] font-bold uppercase tracking-[0.06em]"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                Fonts &amp; other ({grouped.other.length})
              </h3>
              <div className="space-y-1.5">
                {grouped.other.map((entry) => {
                  const usedCount = findTokenUsageArtboardIds(entry.name, artboards).length;
                  return (
                    <div
                      key={entry.name}
                      data-testid={`ds-token-row-${entry.name}`}
                      className="rounded-xl border px-2.5 py-2 space-y-1"
                      style={{
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-mono font-medium truncate">
                          {entry.name}
                        </span>
                        <span className="text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
                          Used on {usedCount} {usedCount === 1 ? 'screen' : 'screens'}
                        </span>
                      </div>
                      <input
                        type="text"
                        disabled={readOnly}
                        aria-label={`${entry.name} value`}
                        value={entry.value}
                        onChange={(e) => onUpdateToken(entry.name, e.target.value)}
                        className="w-full rounded-lg border px-2 py-1 text-[11px] font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] disabled:opacity-60"
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border)',
                          color: 'var(--oc-text)',
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
