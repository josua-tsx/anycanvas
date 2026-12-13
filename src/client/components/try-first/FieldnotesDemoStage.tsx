import { ArrowRight, CheckCircle2, RotateCcw, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface FieldnotesDemoStageProps {
  manualRelaunch: boolean;
  onComplete: () => void;
  onClose: () => void;
}

type BuildStep = 'layout' | 'art' | 'done';

/**
 * Exact O02/O03 Fieldnotes travel journal live-build demonstration.
 * Transitions through layout -> art -> done, or settles immediately under reduced motion.
 */
export function FieldnotesDemoStage({
  manualRelaunch,
  onComplete,
  onClose,
}: FieldnotesDemoStageProps) {
  const [step, setStep] = useState<BuildStep>(() => {
    if (typeof document !== 'undefined') {
      const reduced =
        document.documentElement.getAttribute('data-reduce-motion') === 'true' ||
        (typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (reduced) return 'done';
    }
    return 'layout';
  });
  const [runNonce, setRunNonce] = useState(0);

  useEffect(() => {
    void runNonce;
    const reduced =
      typeof document !== 'undefined' &&
      (document.documentElement.getAttribute('data-reduce-motion') === 'true' ||
        (typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches));
    if (reduced) {
      setStep('done');
      return;
    }

    setStep('layout');
    const t1 = window.setTimeout(() => setStep('art'), 1350);
    const t2 = window.setTimeout(() => setStep('done'), 2900);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [runNonce]);

  return (
    <div
      data-testid="try-first-demo-preview"
      className="relative z-10 w-full flex flex-col items-center justify-center px-4"
    >
      <div className="oc-demo-work">
        <div className="flex items-center justify-between gap-2 mb-2.5 text-[12px]">
          <span className="font-semibold" style={{ color: 'var(--oc-text)' }}>
            Fieldnotes{' '}
            <span className="font-normal" style={{ color: 'var(--oc-text-muted)' }}>
              · Sample build
            </span>
          </span>
          <span className="oc-font-mono text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
            1280 × 800
          </span>
        </div>

        <div className="oc-demo-sheet">
          {step === 'layout' && (
            <div className="oc-demo-ghost" aria-hidden="true">
              <div />
              <div />
              <div />
            </div>
          )}

          <div className="oc-demo-journal">
            <b>Fieldnotes</b>
            <span>Stories</span>
            <span>Places</span>
            <span>About</span>
            <span>Subscribe</span>
          </div>

          <div className="oc-demo-land">
            <svg
              viewBox="0 0 800 380"
              preserveAspectRatio="none"
              className="w-full h-full block"
              aria-hidden="true"
            >
              <circle cx="620" cy="96" r="56" fill="var(--oc-demo-sun)" />
              <path
                fill="var(--oc-demo-ridge)"
                d="M0 198 165 112l168 92 178-84 166 78 123-44v226H0Z"
              />
              <path
                fill="var(--oc-demo-slope)"
                d="M0 240 190 158l145 78 196-74 148 54 121-38v202H0Z"
              />
              <path fill="var(--oc-demo-moss)" d="M0 282 220 218l215 62 185-54 180 42v112H0Z" />
              <path fill="var(--oc-demo-pine)" d="M0 322 280 278l240 44 280-40v98H0Z" />
            </svg>

            {step === 'done' && (
              <div className="oc-demo-story">
                <em>Issue 04 · Nagano</em>
                <h2>Walking the Kiso Valley</h2>
                <span>Five miles of cedar forest, stone steps, and mountain air.</span>
              </div>
            )}
          </div>

          {step === 'done' && (
            <div className="oc-demo-latest">
              <div>Latest dispatches</div>
              <span>Read the journal →</span>
            </div>
          )}
        </div>

        <div
          className="mt-4 mx-auto w-max max-w-full px-3.5 py-1.5 rounded-full flex items-center gap-2.5 text-[13px]"
          style={{
            background: 'var(--oc-surface)',
            boxShadow: 'var(--oc-depth)',
            color: 'var(--oc-text-muted)',
          }}
        >
          {step === 'done' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-success)' }} />
          ) : (
            <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-accent)' }} />
          )}
          <span>
            {step === 'layout'
              ? 'Sketching Fieldnotes layout…'
              : step === 'art'
                ? 'Rendering Kiso Valley landscape…'
                : 'Fieldnotes is ready'}
          </span>
          {step === 'done' && (
            <button
              type="button"
              onClick={() => setRunNonce((n) => n + 1)}
              className="h-7 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--oc-soft)', color: 'var(--oc-accent)' }}
            >
              <RotateCcw className="w-3 h-3" />
              Replay
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        data-testid="try-first-continue-btn"
        onClick={manualRelaunch ? onClose : onComplete}
        className="fixed bottom-6 right-6 z-20 min-h-[44px] px-5 rounded-full text-[13.5px] font-semibold inline-flex items-center gap-2 cursor-pointer transition-transform hover:-translate-y-0.5 max-sm:right-1/2 max-sm:translate-x-1/2 max-sm:whitespace-nowrap"
        style={{
          background: 'var(--oc-brand)',
          color: '#ffffff',
          boxShadow: 'var(--oc-sky-cta-shadow)',
        }}
      >
        <span>{manualRelaunch ? 'Back to board' : 'Set up my workspace'}</span>
        <ArrowRight className="w-4 h-4" />
      </button>
    </div>
  );
}
