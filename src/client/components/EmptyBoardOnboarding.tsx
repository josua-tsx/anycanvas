import {
  Check,
  ClipboardCopy,
  FolderSearch,
  Globe,
  LayoutGrid,
  Presentation,
  Send,
  Smartphone,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { DESIGN_PRESETS } from '../../shared/design-presets.js';
import type { Board, BriefFidelity, BriefIntent } from '../../shared/types.js';
import skyCloudsImg from '../assets/sky-clouds.jpg';
import { buildBriefPrompt } from '../lib/feedback-prompt.js';
import type { ResolvedUiTheme } from '../lib/ui-prefs.js';
import { QUICK_BRIEF_PRESETS } from './BriefsPanel.js';
import { CloudEmblem } from './CloudEmblem.js';

export interface EmptyBoardOnboardingProps {
  board: Board;
  resolvedTheme?: ResolvedUiTheme;
  onDismiss: () => void;
  onOpenDesignSystem: (tab?: 'sources' | 'tokens' | 'guidelines' | 'assets') => void;
  onOpenConnectAgent: () => void;
  onApplyPreset: (presetId: string) => Promise<void>;
  onQueueBrief: (input: {
    intent: BriefIntent;
    fidelity: BriefFidelity;
    prompt: string;
    targetArtboardIds: string[];
  }) => Promise<void>;
}

const OUTPUT_TYPE_OPTIONS = [
  {
    id: 'web-app',
    label: 'Web App',
    desc: 'SaaS dashboards, workspaces & tools',
    icon: LayoutGrid,
  },
  {
    id: 'mobile-app',
    label: 'Mobile App',
    desc: 'iOS / Android touch flows (390px)',
    icon: Smartphone,
  },
  {
    id: 'landing-page',
    label: 'Landing Page',
    desc: 'Marketing hero, proof & pricing',
    icon: Globe,
  },
  {
    id: 'slide-deck',
    label: 'Slide Deck',
    desc: '16:9 pitch & narrative frames',
    icon: Presentation,
  },
] as const;

export function EmptyBoardOnboarding({
  board,
  resolvedTheme = 'dark',
  onDismiss,
  onOpenDesignSystem,
  onOpenConnectAgent,
  onApplyPreset,
  onQueueBrief,
}: EmptyBoardOnboardingProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  // Step 1 holds Output Type locally without mutating the board until "Start Blank" in Step 2.
  const [outputType, setOutputType] = useState<string>(DESIGN_PRESETS[0]?.id ?? 'web-app');
  const [briefIntent, setBriefIntent] = useState<BriefIntent>('explore');
  const [briefFidelity, setBriefFidelity] = useState<BriefFidelity>('high-fi');
  const [briefPrompt, setBriefPrompt] = useState(QUICK_BRIEF_PRESETS[0]!.template);
  const [busy, setBusy] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const handleStartBlank = async () => {
    setBusy(true);
    try {
      await onApplyPreset(outputType);
      setStep(3);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyBrief = async () => {
    const trimmed = briefPrompt.trim();
    if (!trimmed) {
      return;
    }
    const text = buildBriefPrompt({
      board,
      intent: briefIntent,
      fidelity: briefFidelity,
      prompt: trimmed,
    });
    await navigator.clipboard.writeText(text);
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const handleFinishWizard = async () => {
    const trimmed = briefPrompt.trim();
    if (!trimmed) {
      onDismiss();
      return;
    }
    setBusy(true);
    try {
      await onQueueBrief({
        intent: briefIntent,
        fidelity: briefFidelity,
        prompt: trimmed,
        targetArtboardIds: [],
      });
      onDismiss();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-6">
      <section
        data-testid="empty-board-onboarding"
        onPointerDown={(e) => e.stopPropagation()}
        className="oc-glass-panel pointer-events-auto max-w-[620px] w-full rounded-[20px] overflow-hidden"
        style={{ color: 'var(--oc-text)' }}
      >
        {/* Cloud Crest Stage Banner */}
        <div
          className="relative px-6 pt-5 pb-4 flex items-center justify-between gap-3"
          style={{ borderBottom: '1px solid var(--oc-border)' }}
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-cover bg-center pointer-events-none"
            style={{
              backgroundImage: `url(${skyCloudsImg})`,
              opacity: resolvedTheme === 'light' ? 0.45 : 0.25,
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                resolvedTheme === 'light'
                  ? 'linear-gradient(180deg, rgba(255,255,255,0.2) 0%, rgba(255,255,255,0.9) 100%)'
                  : 'linear-gradient(180deg, rgba(15,16,20,0.3) 0%, rgba(20,21,26,0.92) 100%)',
            }}
          />
          <div className="relative z-10 flex items-center gap-3">
            <span
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
              style={{
                background: 'var(--oc-glass-strong)',
                border: '1px solid var(--oc-border-glass)',
                boxShadow: 'var(--oc-specular)',
              }}
            >
              <CloudEmblem size={22} />
            </span>
            <div>
              <h1 className="oc-font-serif text-[26px] leading-none tracking-[-0.01em]">
                {resolvedTheme === 'light' ? 'Design in open sky.' : 'Design in twilight sky.'}
              </h1>
              <p className="text-[11.5px] mt-1" style={{ color: 'var(--oc-text-muted)' }}>
                {board.name} — ground your design system or start designing in seconds.
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="dismiss-onboarding-btn"
            aria-label="Dismiss source onboarding"
            onClick={onDismiss}
            className="relative z-10 w-7 h-7 rounded-full flex items-center justify-center cursor-pointer"
            style={{ background: 'var(--oc-orb)', color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* 3-Step Indicator */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[11.5px]">
              {[
                { n: 1 as const, label: 'Output Type' },
                { n: 2 as const, label: 'Ground Sources' },
                { n: 3 as const, label: 'First Brief' },
              ].map((item, idx) => {
                const isDone = step > item.n;
                const isActive = step === item.n;
                return (
                  <div key={item.n} className="flex items-center gap-2">
                    {idx > 0 && (
                      <span className="w-5 h-px" style={{ background: 'var(--oc-border)' }} />
                    )}
                    <button
                      type="button"
                      onClick={() => setStep(item.n)}
                      className="inline-flex items-center gap-1.5 cursor-pointer"
                      style={{
                        color: isActive
                          ? 'var(--oc-text)'
                          : isDone
                            ? 'var(--oc-text-muted)'
                            : 'var(--oc-text-subtle)',
                        fontWeight: isActive ? 600 : 400,
                      }}
                    >
                      <span
                        className="w-[18px] h-[18px] rounded-full text-[10px] font-semibold inline-flex items-center justify-center border"
                        style={{
                          background: isActive ? 'var(--oc-text)' : 'transparent',
                          color: isActive
                            ? 'var(--oc-bg)'
                            : isDone
                              ? 'var(--oc-success)'
                              : 'var(--oc-text-subtle)',
                          borderColor: isActive
                            ? 'var(--oc-text)'
                            : isDone
                              ? 'var(--oc-success)'
                              : 'var(--oc-border-strong)',
                        }}
                      >
                        {isDone ? <Check className="w-2.5 h-2.5" /> : item.n}
                      </span>
                      <span>{item.label}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Step 1: Output Type (local state only) */}
          {step === 1 && (
            <div data-testid="wizard-step-1" className="space-y-4">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  What are you designing?
                </h2>
                <p className="text-[12.5px] mt-1" style={{ color: 'var(--oc-text-muted)' }}>
                  Pick a structural starting frame for this board. Nothing is written until you
                  connect sources or start blank in Step 2.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {OUTPUT_TYPE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const selected = outputType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`wizard-output-${opt.id}`}
                      onClick={() => setOutputType(opt.id)}
                      className="p-3.5 rounded-xl border text-left flex items-start gap-3 cursor-pointer transition-colors"
                      style={{
                        background: selected ? 'var(--oc-surface-2)' : 'transparent',
                        borderColor: selected ? 'var(--oc-border-strong)' : 'var(--oc-border)',
                      }}
                    >
                      <span
                        className="w-8 h-8 rounded-lg border flex items-center justify-center shrink-0"
                        style={{
                          borderColor: 'var(--oc-border)',
                          background: 'var(--oc-bg)',
                          color: 'var(--oc-text)',
                        }}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div>
                        <div className="text-[13px] font-medium">{opt.label}</div>
                        <div
                          className="text-[11px] mt-0.5"
                          style={{ color: 'var(--oc-text-muted)' }}
                        >
                          {opt.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 2: Source-First Grounding */}
          {step === 2 && (
            <div data-testid="wizard-step-2" className="space-y-3">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  Ground your design system in real sources
                </h2>
                <p className="text-[12.5px] mt-1" style={{ color: 'var(--oc-text-muted)' }}>
                  Connect your codebase or references so generated screens match real tokens — or
                  start blank with your chosen palette-free blueprint.
                </p>
              </div>

              <div className="space-y-2">
                <div
                  className="p-3.5 rounded-xl border flex items-center justify-between gap-3"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border-strong)',
                  }}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="w-8 h-8 rounded-lg border flex items-center justify-center shrink-0"
                      style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-bg)' }}
                    >
                      <Terminal className="w-4 h-4" />
                    </span>
                    <div>
                      <div className="text-[13px] font-medium flex items-center gap-2">
                        <span>Agent Repo Sync</span>
                        <span
                          className="font-mono text-[10px] px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: 'var(--oc-border)',
                            color: 'var(--oc-text-subtle)',
                          }}
                        >
                          MCP
                        </span>
                      </div>
                      <div
                        className="text-[11.5px] mt-0.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Connect Antigravity, Cursor, or Claude Code to push real tokens &amp;
                        DESIGN.md.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenConnectAgent}
                    className="h-7 px-3 rounded-md text-[11.5px] font-semibold shrink-0 cursor-pointer"
                    style={{ background: 'var(--oc-text)', color: 'var(--oc-bg)' }}
                  >
                    Connect Agent
                  </button>
                </div>

                <div
                  className="p-3.5 rounded-xl border flex items-center justify-between gap-3"
                  style={{ borderColor: 'var(--oc-border)' }}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="w-8 h-8 rounded-lg border flex items-center justify-center shrink-0"
                      style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-bg)' }}
                    >
                      <FolderSearch className="w-4 h-4" />
                    </span>
                    <div>
                      <div className="text-[13px] font-medium">Local Codebase Scan</div>
                      <div
                        className="text-[11.5px] mt-0.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Extract CSS variables, Tailwind config, and fonts from a local folder.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenDesignSystem('sources')}
                    className="h-7 px-3 rounded-md text-[11.5px] font-medium border shrink-0 cursor-pointer"
                    style={{ borderColor: 'var(--oc-border-strong)', color: 'var(--oc-text)' }}
                  >
                    Scan Folder
                  </button>
                </div>

                <div
                  className="p-3.5 rounded-xl border flex items-center justify-between gap-3"
                  style={{ borderColor: 'var(--oc-border)' }}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="w-8 h-8 rounded-lg border flex items-center justify-center shrink-0"
                      style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-bg)' }}
                    >
                      <Upload className="w-4 h-4" />
                    </span>
                    <div>
                      <div className="text-[13px] font-medium">Upload References or Tokens</div>
                      <div
                        className="text-[11.5px] mt-0.5"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        Drop screenshots, DESIGN.md, or token JSON with Merge vs. Replace preview.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenDesignSystem('sources')}
                    className="h-7 px-3 rounded-md text-[11.5px] font-medium border shrink-0 cursor-pointer"
                    style={{ borderColor: 'var(--oc-border-strong)', color: 'var(--oc-text)' }}
                  >
                    Upload Files
                  </button>
                </div>
              </div>

              <div
                className="px-3.5 py-2.5 rounded-xl border border-dashed flex items-center justify-between gap-3 text-[11.5px]"
                style={{ borderColor: 'var(--oc-border-strong)', color: 'var(--oc-text-muted)' }}
              >
                <span>
                  Starting from scratch? Apply the neutral{' '}
                  <strong style={{ color: 'var(--oc-text)' }}>
                    {OUTPUT_TYPE_OPTIONS.find((o) => o.id === outputType)?.label ?? outputType}
                  </strong>{' '}
                  blueprint.
                </span>
                <button
                  type="button"
                  data-testid="wizard-start-blank-btn"
                  disabled={busy}
                  onClick={() => void handleStartBlank()}
                  className="font-medium underline underline-offset-4 cursor-pointer shrink-0 disabled:opacity-40"
                  style={{ color: 'var(--oc-text)' }}
                >
                  {busy ? 'Applying...' : 'Start Blank'}
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Launch First Brief */}
          {step === 3 && (
            <div data-testid="wizard-step-3" className="space-y-3">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  Launch your first brief
                </h2>
                <p className="text-[12.5px] mt-1" style={{ color: 'var(--oc-text-muted)' }}>
                  Queue a brief for your connected MCP agent, or copy the formatted prompt directly.
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_BRIEF_PRESETS.map((preset) => {
                  const active = briefIntent === preset.intent;
                  return (
                    <button
                      key={preset.intent}
                      type="button"
                      onClick={() => {
                        setBriefIntent(preset.intent);
                        setBriefFidelity(preset.defaultFidelity);
                        setBriefPrompt(preset.template);
                      }}
                      className="px-2.5 py-1 rounded-md text-[11px] border cursor-pointer"
                      style={{
                        background: active ? 'var(--oc-surface-2)' : 'transparent',
                        borderColor: active ? 'var(--oc-border-strong)' : 'var(--oc-border)',
                        color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <textarea
                data-testid="wizard-brief-input"
                rows={3}
                value={briefPrompt}
                onChange={(e) => setBriefPrompt(e.target.value)}
                className="w-full rounded-lg p-3 text-[12px] border resize-none outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              />

              <div className="flex items-center justify-between gap-2">
                <select
                  aria-label="Wizard brief fidelity"
                  value={briefFidelity}
                  onChange={(e) => setBriefFidelity(e.target.value as BriefFidelity)}
                  className="h-7 px-2 rounded-md text-[11px] font-mono border outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] cursor-pointer"
                  style={{
                    background: 'var(--oc-bg)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text-muted)',
                  }}
                >
                  <option value="high-fi">High-fi</option>
                  <option value="wireframe">Wireframe</option>
                </select>

                <button
                  type="button"
                  onClick={() => void handleCopyBrief()}
                  className="h-7 px-2.5 rounded-md text-[11px] border inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                >
                  {copiedPrompt ? (
                    <Check className="w-3 h-3" />
                  ) : (
                    <ClipboardCopy className="w-3 h-3" />
                  )}
                  <span>{copiedPrompt ? 'Copied' : 'Copy Prompt'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Wizard Footer */}
          <div
            className="pt-3.5 flex items-center justify-between gap-2"
            style={{ borderTop: '1px solid var(--oc-border)' }}
          >
            <button
              type="button"
              onClick={onDismiss}
              className="text-[11.5px] cursor-pointer"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Dismiss wizard
            </button>

            <div className="flex items-center gap-2">
              {step > 1 && (
                <button
                  type="button"
                  onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                  className="h-8 px-3 rounded-md text-[12px] border cursor-pointer"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
                >
                  ← Back
                </button>
              )}
              {step < 3 ? (
                <button
                  type="button"
                  data-testid="wizard-next-btn"
                  onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                  className="h-8 px-3.5 rounded-md text-[12px] font-medium text-white cursor-pointer"
                  style={{ background: 'var(--oc-brand)' }}
                >
                  {step === 1 ? 'Continue to Sources →' : 'Continue to First Brief →'}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="wizard-queue-brief-btn"
                  disabled={busy}
                  onClick={() => void handleFinishWizard()}
                  className="h-8 px-3.5 rounded-md text-[12px] font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                  style={{ background: 'var(--oc-brand)' }}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{busy ? 'Queuing...' : 'Queue Brief & Finish'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
