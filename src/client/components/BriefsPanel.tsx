import { Check, ClipboardCopy, RotateCcw, Send, Trash2, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type {
  Artboard,
  Board,
  BoardBrief,
  BriefFidelity,
  BriefIntent,
} from '../../shared/types.js';
import { buildBriefPrompt } from '../lib/feedback-prompt.js';

export const QUICK_BRIEF_PRESETS: ReadonlyArray<{
  intent: BriefIntent;
  label: string;
  defaultFidelity: BriefFidelity;
  template: string;
}> = [
  {
    intent: 'explore',
    label: 'Explore 3 directions',
    defaultFidelity: 'high-fi',
    template: 'Explore 3 distinct visual directions for this board using our current tokens.',
  },
  {
    intent: 'wireframe',
    label: 'Wireframe first',
    defaultFidelity: 'wireframe',
    template:
      'Draft clean structural wireframes prioritizing hierarchy and user flow before styling.',
  },
  {
    intent: 'polish',
    label: 'Polish layout',
    defaultFidelity: 'high-fi',
    template: 'Refine spacing, typography scale, and contrast across the selected artboard(s).',
  },
  {
    intent: 'fix-comments',
    label: 'Fix open comments',
    defaultFidelity: 'high-fi',
    template: 'Resolve all open comments and audit warnings across this board.',
  },
  {
    intent: 'sync-design-system',
    label: 'Sync repo design system',
    defaultFidelity: 'high-fi',
    template: 'Scan the connected repository and sync real DESIGN.md and :root CSS tokens.',
  },
];

export interface BriefsPanelProps {
  board: Board | null;
  artboards: Artboard[];
  selectedArtboardIds: string[];
  briefs: BoardBrief[];
  onCreateBrief: (input: {
    intent: BriefIntent;
    fidelity: BriefFidelity;
    prompt: string;
    targetArtboardIds: string[];
  }) => Promise<void>;
  onUpdateBriefStatus: (briefId: string, status: 'pending' | 'done') => Promise<void>;
  onDeleteBrief: (briefId: string) => Promise<void>;
  onClose: () => void;
}

export function BriefsPanel({
  board,
  artboards,
  selectedArtboardIds,
  briefs,
  onCreateBrief,
  onUpdateBriefStatus,
  onDeleteBrief,
  onClose,
}: BriefsPanelProps) {
  const [intent, setIntent] = useState<BriefIntent>('explore');
  const [fidelity, setFidelity] = useState<BriefFidelity>('high-fi');
  const [prompt, setPrompt] = useState(QUICK_BRIEF_PRESETS[0]!.template);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectPreset = (preset: (typeof QUICK_BRIEF_PRESETS)[number]) => {
    setIntent(preset.intent);
    setFidelity(preset.defaultFidelity);
    setPrompt(preset.template);
    setError(null);
  };

  const handleCopyPrompt = async () => {
    if (!board || !prompt.trim()) {
      return;
    }
    const targetArtboards = artboards.filter((a) => selectedArtboardIds.includes(a.id));
    const text = buildBriefPrompt({
      board,
      intent,
      fidelity,
      prompt: prompt.trim(),
      targetArtboards,
    });
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleQueue = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!board || !trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCreateBrief({
        intent,
        fidelity,
        prompt: trimmed,
        targetArtboardIds: selectedArtboardIds,
      });
      setPrompt('');
      setIntent('custom');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue brief');
    } finally {
      setSubmitting(false);
    }
  };

  const pendingCount = briefs.filter((b) => b.status === 'pending').length;

  return (
    <aside
      data-testid="briefs-panel"
      className="w-[310px] shrink-0 h-full flex flex-col px-3.5 pt-2 pb-4 relative z-20"
      style={{ color: 'var(--oc-text)' }}
    >
      <div
        className="h-9 flex items-center justify-between shrink-0"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] font-semibold">Briefs</h3>
          <span className="font-mono text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
            {pendingCount} pending
          </span>
        </div>
        <button
          type="button"
          aria-label="Close briefs"
          onClick={onClose}
          className="w-6 h-6 rounded flex items-center justify-center cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <form onSubmit={handleQueue} className="pt-3 pb-3 flex flex-col gap-2.5 shrink-0">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_BRIEF_PRESETS.map((preset) => {
            const active = intent === preset.intent;
            return (
              <button
                key={preset.intent}
                type="button"
                onClick={() => selectPreset(preset)}
                className="px-2 py-1 rounded-md text-[10.5px] border cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--oc-surface-2)' : 'transparent',
                  borderColor: active ? 'var(--oc-border-strong)' : 'var(--oc-border)',
                  color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  fontWeight: active ? 500 : 400,
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <textarea
          data-testid="brief-prompt-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe what the agent should explore or build next..."
          rows={3}
          className="w-full rounded-lg p-2.5 text-[12px] border resize-none outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        />

        {error && (
          <p className="text-[11px]" style={{ color: 'var(--oc-danger)' }}>
            {error}
          </p>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
              Fidelity
            </span>
            <select
              aria-label="Brief fidelity"
              value={fidelity}
              onChange={(e) => setFidelity(e.target.value as BriefFidelity)}
              className="h-7 px-2 rounded-md text-[11px] font-mono border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] cursor-pointer"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              <option value="high-fi">High-fi</option>
              <option value="wireframe">Wireframe</option>
            </select>
          </div>

          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              data-testid="brief-copy-prompt-btn"
              disabled={!board || !prompt.trim()}
              onClick={() => void handleCopyPrompt()}
              className="h-7 px-2.5 rounded-md text-[11px] border inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
              style={{
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              {copied ? <Check className="w-3 h-3" /> : <ClipboardCopy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy Prompt'}</span>
            </button>
            <button
              type="submit"
              data-testid="brief-queue-btn"
              disabled={!board || !prompt.trim() || submitting}
              className="h-7 px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
              style={{
                background: 'var(--oc-text)',
                color: 'var(--oc-bg)',
              }}
            >
              <Send className="w-3 h-3" />
              <span>{submitting ? 'Queuing...' : 'Queue Brief'}</span>
            </button>
          </div>
        </div>
      </form>

      <div
        className="pt-2.5 flex-1 min-h-0 flex flex-col"
        style={{ borderTop: '1px solid var(--oc-border)' }}
      >
        <span
          className="text-[10px] font-semibold uppercase tracking-[0.07em] mb-2"
          style={{ color: 'var(--oc-text-subtle)' }}
        >
          Queue ({briefs.length})
        </span>
        <div
          className="flex-1 overflow-y-auto flex flex-col gap-2 pr-0.5"
          style={{
            maskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
            WebkitMaskImage: 'linear-gradient(180deg, black 0%, black 88%, transparent 100%)',
          }}
        >
          {briefs.length === 0 ? (
            <p className="text-[11.5px] py-2" style={{ color: 'var(--oc-text-subtle)' }}>
              No briefs queued yet. Queue a brief so any connected MCP agent picks it up on{' '}
              <span className="font-mono">get_board_feedback</span>.
            </p>
          ) : (
            briefs.map((brief) => {
              const isDone = brief.status === 'done';
              return (
                <div
                  key={brief.id}
                  data-testid={`brief-item-${brief.id}`}
                  className="p-2.5 rounded-lg border flex flex-col gap-1.5"
                  style={{
                    background: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    opacity: isDone ? 0.72 : 1,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium capitalize">
                      {brief.intent.replace(/-/g, ' ')} ·{' '}
                      <span
                        className="font-mono text-[10px]"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        {brief.fidelity}
                      </span>
                    </span>
                    <span
                      className="text-[10px] font-medium"
                      style={{ color: isDone ? 'var(--oc-success)' : 'var(--oc-warning)' }}
                    >
                      {isDone ? 'Done' : 'Pending'}
                    </span>
                  </div>
                  <p
                    className="text-[11.5px] leading-snug"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    {brief.prompt}
                  </p>
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateBriefStatus(brief.id, isDone ? 'pending' : 'done')
                      }
                      className="h-6 px-2 rounded text-[10.5px] border inline-flex items-center gap-1 cursor-pointer"
                      style={{
                        borderColor: 'var(--oc-border)',
                        color: 'var(--oc-text-muted)',
                      }}
                    >
                      {isDone ? (
                        <>
                          <RotateCcw className="w-2.5 h-2.5" />
                          <span>Reopen</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-2.5 h-2.5" />
                          <span>Mark Done</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete brief"
                      onClick={() => void onDeleteBrief(brief.id)}
                      className="h-6 px-1.5 rounded text-[10.5px] cursor-pointer"
                      style={{ color: 'var(--oc-text-subtle)' }}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
}
