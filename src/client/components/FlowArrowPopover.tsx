import { AlertTriangle, ChevronDown, ChevronRight, Crosshair, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Artboard, Flow, FlowTransition, UpdateFlowInput } from '../../shared/types.js';

export interface FlowArrowPopoverProps {
  flow: Flow;
  artboards: Artboard[];
  anchorX: number;
  anchorY: number;
  isStale: boolean;
  onUpdateFlow: (flowId: string, patch: UpdateFlowInput) => Promise<void>;
  onDeleteFlow: (flowId: string) => Promise<void>;
  onStartRePick: (flow: Flow) => void;
  onClose: () => void;
}

const TRANSITION_OPTIONS: Array<{ value: FlowTransition; label: string }> = [
  { value: 'instant', label: 'Instant' },
  { value: 'fade', label: 'Fade' },
  { value: 'slide-left', label: 'Slide' },
];

export function FlowArrowPopover({
  flow,
  artboards,
  anchorX,
  anchorY,
  isStale,
  onUpdateFlow,
  onDeleteFlow,
  onStartRePick,
  onClose,
}: FlowArrowPopoverProps) {
  const [labelDraft, setLabelDraft] = useState(flow.label);
  const [selectorDraft, setSelectorDraft] = useState(flow.triggerSelector ?? '');
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    setLabelDraft(flow.label);
    setSelectorDraft(flow.triggerSelector ?? '');
  }, [flow.label, flow.triggerSelector]);

  const targetOptions = artboards.filter((a) => a.id !== flow.fromArtboardId);
  const left = Math.max(16, Math.min(window.innerWidth - 316, anchorX - 148));
  const top = Math.max(64, Math.min(window.innerHeight - 400, anchorY + 14));
  const triggerKindLabel = !flow.triggerSelector
    ? 'Whole screen'
    : /card|tile|item|panel/i.test(flow.triggerSelector)
      ? 'Card trigger'
      : 'Element trigger';

  const commitLabel = () => {
    const trimmed = labelDraft.trim();
    if (trimmed !== flow.label) {
      void onUpdateFlow(flow.id, { label: trimmed });
    }
  };

  const commitSelector = () => {
    const trimmed = selectorDraft.trim();
    const next = trimmed.length === 0 ? null : trimmed;
    if (next !== flow.triggerSelector) {
      void onUpdateFlow(flow.id, { triggerSelector: next });
    }
  };

  return (
    <div
      data-testid="flow-arrow-popover"
      onPointerDown={(e) => e.stopPropagation()}
      className="oc-glass-panel oc-pop-in fixed z-40 w-[300px] rounded-2xl p-3.5 flex flex-col gap-2.5"
      style={{
        left,
        top,
        color: 'var(--oc-text)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            data-testid="flow-trigger-kind-chip"
            className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold"
            style={{
              background: 'var(--oc-accent-soft)',
              color: 'var(--oc-accent)',
            }}
          >
            {triggerKindLabel}
          </span>
          <span
            className="px-2 py-0.5 rounded-full text-[10px] font-medium"
            style={{
              background: isStale ? 'var(--oc-warning-bg)' : 'var(--oc-success-bg)',
              color: isStale ? 'var(--oc-warning)' : 'var(--oc-success)',
            }}
          >
            {isStale ? 'Stale' : 'Matched'}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close flow popover"
          onClick={onClose}
          className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {isStale && (
        <div
          data-testid="flow-stale-warning"
          className="rounded-lg px-2.5 py-2 text-[11px] flex items-center justify-between gap-2 border"
          style={{
            background: 'var(--oc-warning-bg)',
            borderColor: 'var(--oc-warning)',
            color: 'var(--oc-warning)',
          }}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Trigger element no longer matches HTML.</span>
          </span>
          <button
            type="button"
            onClick={() => onStartRePick(flow)}
            className="px-2 py-0.5 rounded font-medium shrink-0 cursor-pointer border"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-warning)',
              color: 'var(--oc-text)',
            }}
          >
            Re-pick
          </button>
        </div>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
          Label
        </span>
        <input
          type="text"
          aria-label="Flow label"
          value={labelDraft}
          placeholder="e.g. Continue to Checkout"
          onChange={(e) => setLabelDraft(e.target.value)}
          onBlur={commitLabel}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitLabel();
            }
          }}
          className="h-8 px-2.5 rounded-lg text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
          Go to
        </span>
        <select
          aria-label="Go to screen"
          value={flow.toArtboardId}
          onChange={(e) => void onUpdateFlow(flow.id, { toArtboardId: e.target.value })}
          className="h-8 px-2 rounded-lg text-[12px] border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          {targetOptions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-1">
        <span className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
          Transition
        </span>
        <div
          className="grid grid-cols-3 gap-1 p-0.5 rounded-lg border"
          style={{ background: 'var(--oc-surface-2)', borderColor: 'var(--oc-border)' }}
        >
          {TRANSITION_OPTIONS.map((opt) => {
            const active = flow.transition === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => void onUpdateFlow(flow.id, { transition: opt.value })}
                className="h-7 rounded-md text-[11px] font-medium cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--oc-surface)' : 'transparent',
                  color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => onStartRePick(flow)}
          className="h-7 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 border cursor-pointer hover:bg-white/5"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <Crosshair className="w-3.5 h-3.5" />
          Re-pick trigger
        </button>
        <button
          type="button"
          aria-label="Delete flow"
          onClick={() => void onDeleteFlow(flow.id)}
          className="h-7 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border cursor-pointer hover:bg-white/5"
          style={{
            background: 'var(--oc-danger-bg)',
            borderColor: 'transparent',
            color: 'var(--oc-danger)',
          }}
        >
          <Trash2 className="w-3.5 h-3.5" />
          Delete
        </button>
      </div>

      <div className="border-t pt-2" style={{ borderColor: 'var(--oc-border)' }}>
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center gap-1 text-[11px] cursor-pointer"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {showAdvanced ? (
            <ChevronDown className="w-3 h-3" />
          ) : (
            <ChevronRight className="w-3 h-3" />
          )}
          Advanced selector
        </button>
        {showAdvanced && (
          <input
            type="text"
            aria-label="Trigger CSS selector"
            value={selectorDraft}
            placeholder="Empty for screen-level link"
            onChange={(e) => setSelectorDraft(e.target.value)}
            onBlur={commitSelector}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitSelector();
              }
            }}
            className="mt-1.5 w-full h-7 px-2 rounded-md text-[11px] font-mono border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
            style={{
              background: 'var(--oc-surface-2)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
        )}
      </div>
    </div>
  );
}
