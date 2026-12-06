import { SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { resolveEffectiveTokens, upsertRootCssVariables } from '../../shared/css-tokens.js';
import type { Artboard, Board, CssTokenEntry } from '../../shared/types.js';

export interface TweakPanelProps {
  board: Board;
  artboards: Artboard[];
  selectedArtboardId: string | null;
  onSelectArtboard: (artboardId: string) => void;
  onPreviewTokens: (artboardId: string, artboardTokensCss: string) => void;
  onSaveArtboardTokens: (artboardId: string, tokensCss: string) => Promise<void>;
  onSaveBoardTokens: (tokensCss: string) => Promise<void>;
  onClose: () => void;
}

const HEX6_RE = /^#[0-9a-f]{6}$/i;
const HEX3_RE = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const LENGTH_PARTS_RE = /^(-?\d+(?:\.\d+)?)(px|rem|em|%|vw|vh|ch|ex|vmin|vmax|pt)$/i;

function toColorPickerHex(value: string): string {
  const trimmed = value.trim();
  if (HEX6_RE.test(trimmed)) {
    return trimmed;
  }
  const m3 = HEX3_RE.exec(trimmed);
  if (m3) {
    return `#${m3[1]}${m3[1]}${m3[2]}${m3[2]}${m3[3]}${m3[3]}`;
  }
  return '#6366f1';
}

function getSliderConfig(
  token: CssTokenEntry,
  currentValue: string,
): {
  min: number;
  max: number;
  step: number;
  num: number;
  unit: string;
} | null {
  if (token.kind === 'length') {
    const match = LENGTH_PARTS_RE.exec(currentValue.trim());
    if (!match) {
      return null;
    }
    const num = Number(match[1]);
    const unit = match[2]!;
    if (unit === 'rem' || unit === 'em') {
      return { min: 0, max: Math.max(4, Math.ceil(num * 2)), step: 0.1, num, unit };
    }
    if (unit === '%') {
      return { min: 0, max: 100, step: 1, num, unit };
    }
    return { min: 0, max: Math.max(64, Math.ceil(num * 2)), step: 1, num, unit };
  }
  if (token.kind === 'number') {
    const num = Number(currentValue.trim());
    if (!Number.isFinite(num)) {
      return null;
    }
    return { min: 0.25, max: Math.max(3, Math.ceil(num * 2)), step: 0.05, num, unit: '' };
  }
  return null;
}

export function TweakPanel({
  board,
  artboards,
  selectedArtboardId,
  onSelectArtboard,
  onPreviewTokens,
  onSaveArtboardTokens,
  onSaveBoardTokens,
  onClose,
}: TweakPanelProps) {
  const selectedArtboard = useMemo(
    () => artboards.find((a) => a.id === selectedArtboardId) ?? artboards[0] ?? null,
    [artboards, selectedArtboardId],
  );

  const effectiveTokens = useMemo(() => {
    if (!selectedArtboard) {
      return resolveEffectiveTokens('', board.tokensCss, null);
    }
    return resolveEffectiveTokens(
      selectedArtboard.html,
      board.tokensCss,
      selectedArtboard.tokensCss,
    );
  }, [selectedArtboard, board.tokensCss]);

  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [dirtyValues, setDirtyValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset dirty token drafts when selected artboard changes
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const token of effectiveTokens) {
      next[token.name] = token.value;
    }
    setDraftValues(next);
    setDirtyValues({});
  }, [effectiveTokens, selectedArtboard?.id]);

  const handleTokenChange = (name: string, nextVal: string) => {
    setDraftValues((prev) => ({ ...prev, [name]: nextVal }));
    const nextDirty = { ...dirtyValues, [name]: nextVal };
    setDirtyValues(nextDirty);
    setStatusMessage(null);

    if (selectedArtboard) {
      const previewCss = upsertRootCssVariables(selectedArtboard.tokensCss ?? '', nextDirty);
      onPreviewTokens(selectedArtboard.id, previewCss);
    }
  };

  const handleSaveArtboard = async () => {
    if (!selectedArtboard) {
      return;
    }
    setSaving(true);
    try {
      const nextCss = upsertRootCssVariables(selectedArtboard.tokensCss ?? '', dirtyValues);
      await onSaveArtboardTokens(selectedArtboard.id, nextCss);
      setDirtyValues({});
      setStatusMessage(`Saved overrides to ${selectedArtboard.title}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBoard = async () => {
    setSaving(true);
    try {
      const nextCss = upsertRootCssVariables(board.tokensCss, dirtyValues);
      await onSaveBoardTokens(nextCss);
      setDirtyValues({});
      setStatusMessage('Saved tokens to board.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <aside
      data-testid="tweak-panel"
      className="w-[340px] shrink-0 flex flex-col h-full"
      style={{ borderLeft: '1px solid var(--oc-hair)', background: 'var(--oc-panel)' }}
    >
      <div
        className="px-3 h-10 flex items-center justify-between"
        style={{ borderBottom: '1px solid var(--oc-hair)' }}
      >
        <div className="flex items-center gap-3 text-[12px]">
          <span>Tokens</span>
          <SlidersHorizontal className="w-3.5 h-3.5" style={{ color: 'var(--oc-mute)' }} />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Close Tweak Panel"
            onClick={onClose}
            className="p-1 rounded cursor-pointer"
            style={{ color: 'var(--oc-mute)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {artboards.length > 0 && selectedArtboard && (
          <div className="space-y-1">
            <label
              htmlFor="tweak-artboard-select"
              className="block text-xs font-medium text-slate-300"
            >
              Target Artboard
            </label>
            <select
              id="tweak-artboard-select"
              value={selectedArtboard.id}
              onChange={(e) => onSelectArtboard(e.target.value)}
              className="w-full rounded-md bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
            >
              {artboards.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {statusMessage && (
          <div className="rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-2 text-xs text-emerald-200">
            {statusMessage}
          </div>
        )}

        {effectiveTokens.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            No `:root` CSS variables detected on this board or artboard.
          </p>
        ) : (
          <div className="space-y-3">
            {effectiveTokens.map((token) => {
              const currentValue = draftValues[token.name] ?? token.value;
              const slider = getSliderConfig(token, currentValue);

              return (
                <div
                  key={token.name}
                  data-testid={`tweak-token-${token.name}`}
                  className="rounded-md border border-slate-800 bg-slate-950/60 p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-medium text-slate-200 truncate">
                      {token.name}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">{currentValue}</span>
                  </div>

                  {token.kind === 'color' ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label={`Color picker for ${token.name}`}
                        value={toColorPickerHex(currentValue)}
                        onChange={(e) => handleTokenChange(token.name, e.target.value)}
                        className="h-7 w-9 rounded border border-slate-700 bg-transparent cursor-pointer"
                      />
                      <input
                        type="text"
                        aria-label={`Value for ${token.name}`}
                        value={currentValue}
                        onChange={(e) => handleTokenChange(token.name, e.target.value)}
                        className="flex-1 min-w-0 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs font-mono text-slate-100"
                      />
                    </div>
                  ) : slider ? (
                    <input
                      type="range"
                      aria-label={`Slider for ${token.name}`}
                      min={slider.min}
                      max={slider.max}
                      step={slider.step}
                      value={slider.num}
                      onChange={(e) =>
                        handleTokenChange(token.name, `${e.target.value}${slider.unit}`)
                      }
                      className="w-full accent-indigo-500 cursor-pointer"
                    />
                  ) : (
                    <input
                      type="text"
                      aria-label={`Value for ${token.name}`}
                      value={currentValue}
                      onChange={(e) => handleTokenChange(token.name, e.target.value)}
                      className="w-full rounded bg-slate-900 border border-slate-700 px-2 py-1 text-xs font-mono text-slate-100"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="p-4 border-t border-slate-800 flex flex-col gap-2">
        <button
          type="button"
          disabled={saving || !selectedArtboard || Object.keys(dirtyValues).length === 0}
          onClick={() => void handleSaveArtboard()}
          className="w-full rounded-md disabled:opacity-40 py-2 text-xs font-semibold text-white cursor-pointer"
          style={{ background: 'var(--oc-brand)' }}
        >
          Save to Artboard
        </button>
        <button
          type="button"
          disabled={saving || Object.keys(dirtyValues).length === 0}
          onClick={() => void handleSaveBoard()}
          className="w-full rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 py-2 text-xs font-semibold text-slate-100 cursor-pointer"
        >
          Save to Board
        </button>
      </div>
    </aside>
  );
}
