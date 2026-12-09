import { Upload } from 'lucide-react';
import type { CssTokenEntry } from '../../../shared/types.js';

export interface DesignSystemTokensTabProps {
  tokensCss: string;
  onTokensCssChange: (value: string) => void;
  parsedTokens: CssTokenEntry[];
  hasImportTokens: boolean;
  onImportTokenFile: (file: File | undefined) => void;
}

export function DesignSystemTokensTab({
  tokensCss,
  onTokensCssChange,
  parsedTokens,
  hasImportTokens,
  onImportTokenFile,
}: DesignSystemTokensTabProps) {
  return (
    <div data-testid="ds-panel-tokens" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium" htmlFor="board-tokens-css">
          Shared CSS Tokens ({parsedTokens.length})
        </label>
        {hasImportTokens && (
          <label
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer"
            style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
            title="Import CSS :root, Tailwind @theme, or W3C/Figma JSON tokens"
          >
            <Upload className="w-3 h-3" />
            Import Tokens
            <input
              data-testid="import-tokens-file"
              type="file"
              accept=".css,.json,.txt"
              className="hidden"
              onChange={(e) => {
                onImportTokenFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </div>

      {parsedTokens.length > 0 && (
        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
          {parsedTokens.map((entry) => (
            <div
              key={entry.name}
              className="h-8 px-2.5 rounded-md border flex items-center justify-between gap-2 text-[11px]"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
              }}
            >
              <span className="flex items-center gap-2 min-w-0">
                {entry.kind === 'color' && (
                  <span
                    className="w-3.5 h-3.5 rounded border shrink-0"
                    style={{
                      background: entry.value,
                      borderColor: 'var(--oc-border-strong)',
                    }}
                  />
                )}
                <span className="font-mono truncate">{entry.name}</span>
              </span>
              <span
                className="font-mono truncate max-w-[110px]"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                {entry.value}
              </span>
            </div>
          ))}
        </div>
      )}

      <textarea
        id="board-tokens-css"
        rows={9}
        value={tokensCss}
        onChange={(e) => onTokensCssChange(e.target.value)}
        placeholder=":root { --oc-brand: #e85d04; }"
        className="w-full rounded-md border p-2.5 text-xs font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-text)',
        }}
      />
    </div>
  );
}
