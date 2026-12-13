import { ArrowRight, CheckCircle2, Layers, Monitor, Smartphone, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CloudEmblem } from './CloudEmblem.js';

export interface TryFirstOnboardingProps {
  manualRelaunch: boolean;
  onComplete: () => void;
  onClose: () => void;
}

const DEMO_VIEWPORTS = [
  {
    id: 'desktop',
    label: 'Desktop',
    widthLabel: '1280 × 800',
    headline: 'Team Billing & Plans',
    subtitle: 'Upgrade seat capacity, manage invoices, and preview annual savings.',
  },
  {
    id: 'mobile',
    label: 'Mobile',
    widthLabel: '390 × 844',
    headline: 'Mobile Checkout',
    subtitle: 'One-tap Apple Pay sheet with itemized tax and instant receipt.',
  },
] as const;

export function TryFirstOnboarding({
  manualRelaunch,
  onComplete,
  onClose,
}: TryFirstOnboardingProps) {
  const [demoActive, setDemoActive] = useState(false);
  const [demoViewport, setDemoViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [demoAppliedAccent, setDemoAppliedAccent] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (manualRelaunch) {
          onClose();
        } else {
          onComplete();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [manualRelaunch, onClose, onComplete]);

  const activeSample = DEMO_VIEWPORTS.find((v) => v.id === demoViewport) ?? DEMO_VIEWPORTS[0];

  return (
    <div
      data-testid="try-first-onboarding"
      role="dialog"
      aria-modal="true"
      aria-labelledby="try-first-title"
      className="fixed inset-0 z-40 flex items-center justify-center p-4 sm:p-6 overflow-y-auto pointer-events-auto"
      style={{ backgroundColor: 'color-mix(in srgb, var(--oc-bg) 82%, transparent)' }}
    >
      <div
        className="w-full max-w-xl rounded-2xl border p-6 sm:p-8 shadow-2xl relative"
        style={{
          backgroundColor: 'var(--oc-panel-strong)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-ink)',
        }}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <CloudEmblem size={36} />
            <div>
              <p
                className="text-[11px] font-semibold uppercase tracking-[0.14em]"
                style={{ color: 'var(--oc-brand-text)' }}
              >
                Open Canvas
              </p>
              <h1
                id="try-first-title"
                className="text-xl sm:text-2xl font-semibold tracking-tight mt-0.5"
                style={{ color: 'var(--oc-ink)' }}
              >
                Design live screens with your agent
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={manualRelaunch ? onClose : onComplete}
            aria-label={manualRelaunch ? 'Close tour' : 'Skip onboarding'}
            className="h-8 w-8 rounded-lg flex items-center justify-center border cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-ink-muted)',
            }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[13px] leading-relaxed mt-4" style={{ color: 'var(--oc-ink-muted)' }}>
          Describe what you want to build, let your MCP agent generate real HTML/Tailwind screens on
          an infinite canvas, and inspect or comment in one place.
        </p>

        {!demoActive ? (
          <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[
              {
                title: 'Prompt the board',
                desc: 'Save your initial brief right on the empty canvas.',
              },
              {
                title: 'Watch screens land',
                desc: 'Compare desktop & mobile artboards side by side.',
              },
              {
                title: 'Pin exact feedback',
                desc: 'Tag elements, inspect CSS, and export handoff.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-xl border p-3"
                style={{
                  backgroundColor: 'var(--oc-surface)',
                  borderColor: 'var(--oc-border)',
                }}
              >
                <div className="text-[12px] font-semibold" style={{ color: 'var(--oc-ink)' }}>
                  {item.title}
                </div>
                <div
                  className="text-[11px] mt-1 leading-snug"
                  style={{ color: 'var(--oc-ink-muted)' }}
                >
                  {item.desc}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div
            data-testid="try-first-demo-preview"
            className="mt-5 rounded-xl border p-4"
            style={{
              backgroundColor: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
            }}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b"
              style={{ borderColor: 'var(--oc-border)' }}
            >
              <div
                className="flex items-center gap-1.5 text-[12px] font-semibold"
                style={{ color: 'var(--oc-ink)' }}
              >
                <Layers className="w-3.5 h-3.5" style={{ color: 'var(--oc-brand-text)' }} />
                Interactive canvas preview
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDemoViewport('desktop')}
                  aria-pressed={demoViewport === 'desktop'}
                  className="h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  style={{
                    backgroundColor:
                      demoViewport === 'desktop'
                        ? 'var(--oc-brand-soft)'
                        : 'var(--oc-panel-strong)',
                    borderColor:
                      demoViewport === 'desktop' ? 'var(--oc-brand)' : 'var(--oc-border)',
                    color:
                      demoViewport === 'desktop' ? 'var(--oc-brand-text)' : 'var(--oc-ink-muted)',
                  }}
                >
                  <Monitor className="w-3 h-3" />
                  Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setDemoViewport('mobile')}
                  aria-pressed={demoViewport === 'mobile'}
                  className="h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  style={{
                    backgroundColor:
                      demoViewport === 'mobile' ? 'var(--oc-brand-soft)' : 'var(--oc-panel-strong)',
                    borderColor: demoViewport === 'mobile' ? 'var(--oc-brand)' : 'var(--oc-border)',
                    color:
                      demoViewport === 'mobile' ? 'var(--oc-brand-text)' : 'var(--oc-ink-muted)',
                  }}
                >
                  <Smartphone className="w-3 h-3" />
                  Mobile
                </button>
              </div>
            </div>

            <div className="mt-3 flex justify-center">
              <div
                className="rounded-lg border p-4 transition-all"
                style={{
                  width: demoViewport === 'mobile' ? '260px' : '100%',
                  backgroundColor: demoAppliedAccent
                    ? 'var(--oc-brand-soft)'
                    : 'var(--oc-panel-strong)',
                  borderColor: demoAppliedAccent ? 'var(--oc-brand)' : 'var(--oc-border)',
                }}
              >
                <div
                  className="flex items-center justify-between gap-2 text-[11px]"
                  style={{ color: 'var(--oc-ink-muted)' }}
                >
                  <span>{activeSample.label} artboard</span>
                  <span>{activeSample.widthLabel}</span>
                </div>
                <div className="text-[14px] font-semibold mt-2" style={{ color: 'var(--oc-ink)' }}>
                  {activeSample.headline}
                </div>
                <p
                  className="text-[12px] mt-1 leading-relaxed"
                  style={{ color: 'var(--oc-ink-muted)' }}
                >
                  {activeSample.subtitle}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDemoAppliedAccent((prev) => !prev)}
                    className="h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-ink)',
                    }}
                  >
                    <Sparkles className="w-3 h-3" style={{ color: 'var(--oc-brand-text)' }} />
                    {demoAppliedAccent ? 'Reset highlight' : 'Preview token highlight'}
                  </button>
                  <span
                    className="text-[11px] inline-flex items-center gap-1"
                    style={{ color: 'var(--oc-success)' }}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Ready
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            data-testid="try-first-skip-btn"
            onClick={manualRelaunch ? onClose : onComplete}
            className="h-9 px-3.5 rounded-lg border text-[12px] font-medium cursor-pointer"
            style={{
              backgroundColor: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-ink-muted)',
            }}
          >
            {manualRelaunch ? 'Close' : 'Skip to board'}
          </button>

          {!demoActive ? (
            <button
              type="button"
              data-testid="try-first-demo-btn"
              onClick={() => setDemoActive(true)}
              className="oc-sky-cta h-9 px-4 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--oc-brand)',
                color: '#ffffff',
              }}
            >
              Try the demo
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              data-testid="try-first-continue-btn"
              onClick={onComplete}
              className="oc-sky-cta h-9 px-4 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--oc-brand)',
                color: '#ffffff',
              }}
            >
              Continue to new board
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
