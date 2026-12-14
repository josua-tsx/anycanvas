import { RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { resolveEffectiveTweakValue, upsertRootCssVariables } from '../../shared/css-tokens.js';
import type { Artboard, Board, CssTokenEntry, TweakControl } from '../../shared/types.js';
import {
  type UseInspectTweaksDraftResult,
  useInspectTweaksDraft,
} from '../hooks/useInspectTweaksDraft.js';
import {
  COMMON_FONT_PRESETS,
  extractPrimaryFontName,
  groupTokensByCategory,
  humanizeCssToken,
} from '../lib/tweak-token-labels.js';

export interface TweakPreviewPayload {
  layer?: 'artboard' | 'board';
  css?: string;
  dataAttrs?: Record<string, string | null>;
}

export interface TweakPanelProps {
  embedded?: boolean;
  board: Board;
  artboards: Artboard[];
  selectedArtboardId: string | null;
  onSelectArtboard: (artboardId: string) => void;
  onPreviewTweaks: (artboardId: string, payload: TweakPreviewPayload) => void;
  onSaveArtboardTweaks: (
    artboardId: string,
    tokensCss: string | null,
    tweakControls: TweakControl[],
    label?: string,
  ) => Promise<void>;
  onSaveBoardTokens: (tokensCss: string) => Promise<void>;
  onClose: () => void;
  draftState?: UseInspectTweaksDraftResult;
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
  embedded = false,
  board,
  artboards,
  selectedArtboardId,
  onSelectArtboard,
  onPreviewTweaks,
  onSaveArtboardTweaks,
  onSaveBoardTokens,
  onClose,
  draftState,
}: TweakPanelProps) {
  const selectedArtboard = useMemo(
    () => artboards.find((a) => a.id === selectedArtboardId) ?? artboards[0] ?? null,
    [artboards, selectedArtboardId],
  );

  const fallbackDraft = useInspectTweaksDraft({
    board: draftState ? null : board,
    artboard: draftState ? null : selectedArtboard,
    onPreviewTweaks,
  });
  const activeDraft = draftState ?? fallbackDraft;
  const {
    effectiveTokens,
    effectiveTokenMap,
    customControls,
    draftValues,
    dirtyCssVars,
    draftControlValues,
    tweaksDirty: hasDirtyChanges,
    isDirtyCss,
    updateTokenDraft,
    updateCustomControlDraft,
    resetDraftToSaved,
    clearDirtyAfterSave,
  } = activeDraft;

  const ownedCssVars = useMemo(() => {
    const set = new Set<string>();
    for (const control of customControls) {
      if (control.target.type === 'css-var') {
        set.add(control.target.name);
      }
    }
    return set;
  }, [customControls]);

  const autoDetectedTokens = useMemo(
    () => effectiveTokens.filter((t) => !ownedCssVars.has(t.name)),
    [effectiveTokens, ownedCssVars],
  );

  const groupedCustomControls = useMemo(() => {
    const groups = new Map<string, TweakControl[]>();
    for (const control of customControls) {
      const groupName = control.group?.trim() || 'Controls';
      const list = groups.get(groupName);
      if (list) {
        list.push(control);
      } else {
        groups.set(groupName, [control]);
      }
    }
    return Array.from(groups.entries());
  }, [customControls]);

  const [saveScope, setSaveScope] = useState<'artboard' | 'board'>('artboard');
  const [reviewingBoardChanges, setReviewingBoardChanges] = useState(false);
  const [tokenFilter, setTokenFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const filteredAutoTokens = useMemo(() => {
    const q = tokenFilter.trim().toLowerCase();
    if (!q) {
      return autoDetectedTokens;
    }
    return autoDetectedTokens.filter((token) => {
      const meta = humanizeCssToken(token);
      return (
        token.name.toLowerCase().includes(q) ||
        meta.title.toLowerCase().includes(q) ||
        meta.category.toLowerCase().includes(q)
      );
    });
  }, [autoDetectedTokens, tokenFilter]);

  const groupedAutoTokens = useMemo(
    () => groupTokensByCategory(filteredAutoTokens),
    [filteredAutoTokens],
  );

  const handleTokenChange = (name: string, nextVal: string) => {
    setStatusMessage(null);
    setErrorMessage(null);
    updateTokenDraft(name, nextVal);
  };

  const handleCustomControlChange = (control: TweakControl, nextVal: string) => {
    setStatusMessage(null);
    setErrorMessage(null);
    updateCustomControlDraft(control, nextVal);
  };

  const hasPersistedNonDefault = useMemo(
    () =>
      customControls.some(
        (c) => resolveEffectiveTweakValue(c, effectiveTokenMap) !== c.defaultValue,
      ),
    [customControls, effectiveTokenMap],
  );

  const hasLiveDiffFromDefault = useMemo(
    () =>
      customControls.some(
        (c) =>
          (draftControlValues[c.id] ?? resolveEffectiveTweakValue(c, effectiveTokenMap)) !==
          c.defaultValue,
      ),
    [customControls, draftControlValues, effectiveTokenMap],
  );

  const canResetToDefaults =
    customControls.length > 0 && (hasPersistedNonDefault || hasLiveDiffFromDefault);

  const handleSaveArtboard = async () => {
    if (!selectedArtboard) {
      return;
    }
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const nextCss = isDirtyCss
        ? upsertRootCssVariables(selectedArtboard.tokensCss ?? '', dirtyCssVars)
        : selectedArtboard.tokensCss;
      const nextControls = customControls.map((control) => {
        const nextVal = draftControlValues[control.id];
        return nextVal !== undefined ? { ...control, value: nextVal } : control;
      });
      await onSaveArtboardTweaks(selectedArtboard.id, nextCss, nextControls);
      clearDirtyAfterSave(true);
      setStatusMessage(`Saved overrides to ${selectedArtboard.title}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save artboard tweaks.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBoard = async () => {
    if (!isDirtyCss || saving) {
      return;
    }
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);
    try {
      const nextCss = upsertRootCssVariables(board.tokensCss, dirtyCssVars);
      await onSaveBoardTokens(nextCss);
      clearDirtyAfterSave(false);
      setReviewingBoardChanges(false);
      setStatusMessage(`Applied changes to ${artboards.length} screen(s).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save board tokens.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefaults = async () => {
    if (!selectedArtboard || !canResetToDefaults) {
      return;
    }
    setStatusMessage(null);
    setErrorMessage(null);

    if (!hasPersistedNonDefault) {
      resetDraftToSaved();
      return;
    }

    setSaving(true);
    try {
      const ownedCssDefaults: Record<string, string> = {};
      const defaultDataAttrs: Record<string, string> = {};
      for (const control of customControls) {
        if (control.target.type === 'css-var') {
          ownedCssDefaults[control.target.name] = control.defaultValue;
        } else {
          defaultDataAttrs[control.target.name] = control.defaultValue;
        }
      }
      const nextCss =
        Object.keys(ownedCssDefaults).length > 0
          ? upsertRootCssVariables(selectedArtboard.tokensCss ?? '', ownedCssDefaults)
          : selectedArtboard.tokensCss;
      const nextControls = customControls.map((control) => ({
        ...control,
        value: control.defaultValue,
      }));
      onPreviewTweaks(selectedArtboard.id, {
        layer: 'artboard',
        css: nextCss ?? '',
        dataAttrs: Object.keys(defaultDataAttrs).length > 0 ? defaultDataAttrs : undefined,
      });
      await onSaveArtboardTweaks(
        selectedArtboard.id,
        nextCss,
        nextControls,
        `Reset tweaks on ${selectedArtboard.title}`,
      );
      clearDirtyAfterSave(true);
      setStatusMessage(`Reset tweaks to defaults on ${selectedArtboard.title}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to reset tweaks.');
    } finally {
      setSaving(false);
    }
  };

  const bodyContent = (
    <>
      <div
        className={
          embedded
            ? 'flex-1 overflow-y-auto pt-3 space-y-3 pr-0.5'
            : 'flex-1 overflow-y-auto p-4 space-y-4'
        }
      >
        {!embedded && artboards.length > 0 && selectedArtboard && (
          <div className="space-y-1">
            <label
              htmlFor="tweak-artboard-select"
              className="block text-xs font-medium"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Target Artboard
            </label>
            <select
              id="tweak-artboard-select"
              value={selectedArtboard.id}
              onChange={(e) => onSelectArtboard(e.target.value)}
              className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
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
          <div
            className="rounded-md border px-2.5 py-2 text-xs"
            style={{
              background: 'var(--oc-success-bg)',
              borderColor: 'var(--oc-success)',
              color: 'var(--oc-success)',
            }}
          >
            {statusMessage}
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border px-2.5 py-2 text-xs"
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'var(--oc-danger)',
              color: 'var(--oc-danger)',
            }}
          >
            {errorMessage}
          </div>
        )}

        {customControls.length > 0 && (
          <div data-testid="custom-tweaks-section" className="space-y-3">
            {groupedCustomControls.map(([groupName, controls]) => (
              <div key={groupName} className="space-y-2">
                <div
                  className="text-[10.5px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  {groupName}
                </div>
                {controls.map((control) => {
                  const currentValue =
                    draftControlValues[control.id] ??
                    resolveEffectiveTweakValue(control, effectiveTokenMap);
                  const sliderNum =
                    control.kind === 'slider'
                      ? Number(
                          control.unit && currentValue.endsWith(control.unit)
                            ? currentValue.slice(0, currentValue.length - control.unit.length)
                            : currentValue,
                        )
                      : 0;

                  return (
                    <div
                      key={control.id}
                      data-testid={`tweak-control-${control.id}`}
                      className="rounded-md border p-2.5 space-y-1.5"
                      style={{
                        background: 'var(--oc-surface)',
                        borderColor: 'var(--oc-border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium truncate">{control.label}</span>
                        <span
                          className="text-[10px] font-mono shrink-0"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          {currentValue}
                        </span>
                      </div>

                      {control.kind === 'slider' && (
                        <input
                          type="range"
                          aria-label={control.label}
                          min={control.min}
                          max={control.max}
                          step={control.step}
                          value={Number.isFinite(sliderNum) ? sliderNum : control.min}
                          onChange={(e) =>
                            handleCustomControlChange(
                              control,
                              `${e.target.value}${control.unit ?? ''}`,
                            )
                          }
                          className="w-full cursor-pointer"
                          style={{ accentColor: 'var(--oc-brand)' }}
                        />
                      )}

                      {control.kind === 'color' && (
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            aria-label={`Color picker for ${control.label}`}
                            value={toColorPickerHex(currentValue)}
                            onChange={(e) => handleCustomControlChange(control, e.target.value)}
                            className="h-7 w-9 rounded border bg-transparent cursor-pointer"
                            style={{ borderColor: 'var(--oc-border)' }}
                          />
                          <input
                            type="text"
                            aria-label={control.label}
                            value={currentValue}
                            onChange={(e) => handleCustomControlChange(control, e.target.value)}
                            className="flex-1 min-w-0 rounded border px-2 py-1 text-xs font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                            style={{
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text)',
                            }}
                          />
                        </div>
                      )}

                      {control.kind === 'select' && (
                        <select
                          aria-label={control.label}
                          value={currentValue}
                          onChange={(e) => handleCustomControlChange(control, e.target.value)}
                          className="w-full rounded border px-2 py-1 text-xs outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text)',
                          }}
                        >
                          {control.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      )}

                      {control.kind === 'toggle' && (
                        <button
                          type="button"
                          role="switch"
                          aria-label={control.label}
                          aria-checked={currentValue === control.onValue}
                          onClick={() =>
                            handleCustomControlChange(
                              control,
                              currentValue === control.onValue ? control.offValue : control.onValue,
                            )
                          }
                          className="w-full flex items-center justify-between rounded border px-2.5 py-1.5 text-xs cursor-pointer"
                          style={{
                            background: 'var(--oc-bg)',
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text)',
                          }}
                        >
                          <span>
                            {currentValue === control.onValue ? control.onValue : control.offValue}
                          </span>
                          <span
                            className="inline-block w-7 h-4 rounded-full relative transition-colors"
                            style={{
                              background:
                                currentValue === control.onValue
                                  ? 'var(--oc-brand)'
                                  : 'var(--oc-border-strong)',
                            }}
                          >
                            <span
                              className="block w-3 h-3 rounded-full bg-white absolute top-0.5 transition-all"
                              style={{
                                left: currentValue === control.onValue ? '14px' : '2px',
                              }}
                            />
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {autoDetectedTokens.length === 0 && customControls.length === 0 ? (
          <p className="text-xs py-6 text-center" style={{ color: 'var(--oc-text-subtle)' }}>
            No `:root` CSS variables detected on this board or artboard.
          </p>
        ) : autoDetectedTokens.length > 0 ? (
          <div data-testid="auto-tokens-section" className="space-y-3.5">
            {autoDetectedTokens.length > 8 && (
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--oc-text-subtle)' }}
                />
                <input
                  type="search"
                  data-testid="tweaks-token-filter"
                  aria-label="Filter design tokens"
                  value={tokenFilter}
                  onChange={(e) => setTokenFilter(e.target.value)}
                  placeholder="Filter tokens (e.g. font, brand, radius)…"
                  className="w-full h-8 pl-8 pr-2.5 rounded-xl text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-brand)]"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                />
              </div>
            )}

            {groupedAutoTokens.length === 0 ? (
              <p className="text-xs py-4 text-center" style={{ color: 'var(--oc-text-subtle)' }}>
                No matching tokens for “{tokenFilter}”.
              </p>
            ) : (
              groupedAutoTokens.map(({ category, items }) => (
                <div
                  key={category}
                  data-testid={`tweaks-group-${category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  className="space-y-2"
                >
                  <div className="flex items-center justify-between px-0.5">
                    <span
                      className="text-[11.5px] font-semibold"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      {category}
                    </span>
                    <span
                      className="text-[10.5px] oc-font-mono tabular-nums"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      {items.length}
                    </span>
                  </div>

                  {items.map(({ token, meta }) => {
                    const currentValue = draftValues[token.name] ?? token.value;
                    const slider = getSliderConfig(token, currentValue);
                    const primaryFont = meta.isFont ? extractPrimaryFontName(currentValue) : '';
                    const matchingPreset = meta.isFont
                      ? COMMON_FONT_PRESETS.find(
                          (p) =>
                            p.value.toLowerCase() === currentValue.trim().toLowerCase() ||
                            p.label.toLowerCase() === primaryFont.toLowerCase(),
                        )
                      : undefined;

                    return (
                      <div
                        key={token.name}
                        data-testid={`tweak-token-${token.name}`}
                        className="rounded-xl border p-3 space-y-2"
                        style={{
                          background: 'var(--oc-bg)',
                          borderColor: 'var(--oc-border)',
                        }}
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-[12.5px] font-semibold leading-snug">
                              {meta.title}
                            </span>
                            <span
                              className="text-[10.5px] oc-font-mono tabular-nums shrink-0"
                              style={{ color: 'var(--oc-text-muted)' }}
                            >
                              {meta.isFont ? primaryFont : currentValue}
                            </span>
                          </div>
                          <p
                            className="text-[11px] leading-snug"
                            style={{ color: 'var(--oc-text-muted)' }}
                          >
                            {meta.description}
                          </p>
                          <div className="pt-0.5">
                            <code
                              className="inline-block px-1.5 py-0.5 rounded-md text-[10px] oc-font-mono break-all"
                              style={{
                                background: 'var(--oc-surface-2)',
                                color: 'var(--oc-text-subtle)',
                              }}
                            >
                              {token.name}
                            </code>
                          </div>
                        </div>

                        {token.kind === 'color' ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              aria-label={`Color picker for ${token.name}`}
                              value={toColorPickerHex(currentValue)}
                              onChange={(e) => handleTokenChange(token.name, e.target.value)}
                              className="h-8 w-10 rounded-lg border bg-transparent cursor-pointer shrink-0"
                              style={{ borderColor: 'var(--oc-border)' }}
                            />
                            <input
                              type="text"
                              aria-label={`Value for ${token.name}`}
                              value={currentValue}
                              onChange={(e) => handleTokenChange(token.name, e.target.value)}
                              className="flex-1 min-w-0 h-8 rounded-lg border px-2.5 text-xs oc-font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                              style={{
                                background: 'var(--oc-surface)',
                                borderColor: 'var(--oc-border)',
                                color: 'var(--oc-text)',
                              }}
                            />
                          </div>
                        ) : meta.isFont ? (
                          <div className="space-y-1.5">
                            <select
                              aria-label={`Font family for ${token.name}`}
                              value={matchingPreset ? matchingPreset.value : '__custom__'}
                              onChange={(e) => {
                                if (e.target.value !== '__custom__') {
                                  handleTokenChange(token.name, e.target.value);
                                }
                              }}
                              className="w-full h-8 rounded-lg border px-2 text-xs font-medium outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                              style={{
                                background: 'var(--oc-surface)',
                                borderColor: 'var(--oc-border)',
                                color: 'var(--oc-text)',
                              }}
                            >
                              {!matchingPreset && (
                                <option value="__custom__">{primaryFont} (current)</option>
                              )}
                              {COMMON_FONT_PRESETS.map((preset) => (
                                <option key={preset.label} value={preset.value}>
                                  {preset.label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              aria-label={`Value for ${token.name}`}
                              value={currentValue}
                              onChange={(e) => handleTokenChange(token.name, e.target.value)}
                              className="w-full h-7 rounded-lg border px-2 text-[11px] oc-font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                              style={{
                                background: 'var(--oc-surface)',
                                borderColor: 'var(--oc-border)',
                                color: 'var(--oc-text-muted)',
                              }}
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
                            className="w-full cursor-pointer"
                            style={{ accentColor: 'var(--oc-brand)' }}
                          />
                        ) : (
                          <input
                            type="text"
                            aria-label={`Value for ${token.name}`}
                            value={currentValue}
                            onChange={(e) => handleTokenChange(token.name, e.target.value)}
                            className="w-full h-8 rounded-lg border px-2.5 text-xs oc-font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                            style={{
                              background: 'var(--oc-surface)',
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text)',
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>

      <div
        className={embedded ? 'pt-3 mt-2 flex flex-col gap-2' : 'p-4 flex flex-col gap-2'}
        style={{ borderTop: '1px solid var(--oc-border)' }}
      >
        <div
          role="group"
          aria-label="Save scope"
          className="grid grid-cols-2 rounded-lg p-0.5 border text-[11px] font-medium"
          style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
        >
          <button
            type="button"
            data-testid="tweaks-scope-artboard"
            onClick={() => {
              setSaveScope('artboard');
              setReviewingBoardChanges(false);
            }}
            className="h-7 rounded-md cursor-pointer transition-colors"
            style={
              saveScope === 'artboard'
                ? { background: 'var(--oc-surface-2)', color: 'var(--oc-text)', fontWeight: 600 }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            This artboard
          </button>
          <button
            type="button"
            data-testid="tweaks-scope-board"
            onClick={() => setSaveScope('board')}
            className="h-7 rounded-md cursor-pointer transition-colors"
            style={
              saveScope === 'board'
                ? { background: 'var(--oc-surface-2)', color: 'var(--oc-text)', fontWeight: 600 }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            Entire board
          </button>
        </div>

        {saveScope === 'board' && reviewingBoardChanges ? (
          <div
            data-testid="tweaks-board-review"
            className="rounded-lg border p-2.5 space-y-2 text-[11px]"
            style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
          >
            <div className="font-semibold">
              Review board changes ({Object.keys(dirtyCssVars).length} token
              {Object.keys(dirtyCssVars).length === 1 ? '' : 's'} · {artboards.length} screen
              {artboards.length === 1 ? '' : 's'})
            </div>
            <ul className="space-y-1 max-h-28 overflow-y-auto oc-font-mono text-[10.5px]">
              {Object.entries(dirtyCssVars).map(([name, nextVal]) => {
                const prevVal = effectiveTokenMap.get(name)?.value ?? '(unset)';
                return (
                  <li key={name} className="flex items-center justify-between gap-2 truncate">
                    <span className="truncate" style={{ color: 'var(--oc-text)' }}>
                      {name}
                    </span>
                    <span className="shrink-0" style={{ color: 'var(--oc-text-muted)' }}>
                      {prevVal} → {nextVal}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                data-testid="tweaks-review-keep-editing"
                disabled={saving}
                onClick={() => setReviewingBoardChanges(false)}
                className="flex-1 rounded-md border py-1.5 text-[11.5px] font-medium cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Keep editing
              </button>
              <button
                type="button"
                data-testid="tweaks-apply-board-btn"
                disabled={saving || !isDirtyCss}
                onClick={() => void handleSaveBoard()}
                className="flex-1 rounded-md py-1.5 text-[11.5px] font-semibold text-white cursor-pointer disabled:opacity-40"
                style={{ background: 'var(--oc-brand)' }}
              >
                {saving ? 'Applying…' : `Apply to ${artboards.length} screens`}
              </button>
            </div>
          </div>
        ) : saveScope === 'board' ? (
          <button
            type="button"
            data-testid="tweaks-review-board-btn"
            disabled={saving || !isDirtyCss}
            onClick={() => setReviewingBoardChanges(true)}
            className="w-full rounded-md disabled:opacity-40 py-2 text-xs font-semibold text-white cursor-pointer"
            style={{ background: 'var(--oc-brand)' }}
          >
            Review board changes
          </button>
        ) : (
          <button
            type="button"
            data-testid="tweaks-save-artboard-btn"
            disabled={saving || !selectedArtboard || !hasDirtyChanges}
            onClick={() => void handleSaveArtboard()}
            className="w-full rounded-md disabled:opacity-40 py-2 text-xs font-semibold text-white cursor-pointer"
            style={{ background: 'var(--oc-brand)' }}
          >
            Save to Artboard
          </button>
        )}
        {customControls.length > 0 && (
          <button
            type="button"
            data-testid="tweak-reset-defaults"
            disabled={saving || !canResetToDefaults}
            onClick={() => void handleResetToDefaults()}
            className="w-full rounded-md border disabled:opacity-40 py-1.5 text-xs font-medium cursor-pointer flex items-center justify-center gap-1.5"
            style={{
              background: 'transparent',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text-muted)',
            }}
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset to Defaults</span>
          </button>
        )}
      </div>
    </>
  );

  if (embedded) {
    return (
      <div data-testid="tweak-panel" className="flex-1 min-h-0 flex flex-col">
        {bodyContent}
      </div>
    );
  }

  return (
    <aside
      data-testid="tweak-panel"
      className="w-[316px] shrink-0 flex flex-col h-full relative z-20"
      style={{ color: 'var(--oc-text)' }}
    >
      <div
        className="px-3.5 h-10 flex items-center justify-between"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <div className="flex items-center gap-2 text-[12px] font-medium">
          <SlidersHorizontal className="w-3.5 h-3.5" style={{ color: 'var(--oc-text-muted)' }} />
          <span>Tokens</span>
        </div>
        <button
          type="button"
          aria-label="Close Tweak Panel"
          onClick={onClose}
          className="p-1 rounded cursor-pointer"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {bodyContent}
    </aside>
  );
}
