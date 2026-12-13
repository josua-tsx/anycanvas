import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { CloudEmblem } from './CloudEmblem.js';
import { FieldnotesDemoStage } from './try-first/FieldnotesDemoStage.js';

export interface TryFirstOnboardingProps {
  manualRelaunch: boolean;
  onComplete: () => void;
  onClose: () => void;
}

/**
 * Open Canvas v5 Try-First Walkthrough (O02 Desktop 1280x800 / O03 Phone 390x844).
 * Renders directly on the cloud-mist canvas without a setup wizard.
 */
export function TryFirstOnboarding({
  manualRelaunch,
  onComplete,
  onClose,
}: TryFirstOnboardingProps) {
  const [demoActive, setDemoActive] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (manualRelaunch) {
          onClose();
        } else {
          onComplete();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [manualRelaunch, onClose, onComplete]);

  return (
    <div
      data-testid="try-first-onboarding"
      role="dialog"
      aria-modal="true"
      aria-labelledby="try-first-title"
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center overflow-y-auto overflow-x-hidden py-20 px-4"
      style={{
        backgroundColor: 'var(--oc-bg)',
        color: 'var(--oc-text)',
      }}
    >
      <CanvasAtmosphere />

      {/* Top-left Brand Wordmark */}
      <div className="fixed top-7 left-8 max-sm:top-4 max-sm:left-4 z-20 flex items-center gap-2.5 text-[16px] max-sm:text-[14px] font-bold tracking-[-0.55px]">
        <CloudEmblem variant="tile" size={38} />
        <span>Open Canvas</span>
      </div>

      {demoActive ? (
        <>
          <button
            type="button"
            onClick={() => setDemoActive(false)}
            className="fixed top-7 right-8 max-sm:top-4 max-sm:right-4 z-20 min-h-[40px] px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            style={{
              background: 'var(--oc-surface)',
              boxShadow: 'var(--oc-depth)',
              color: 'var(--oc-text-muted)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <FieldnotesDemoStage
            manualRelaunch={manualRelaunch}
            onComplete={onComplete}
            onClose={onClose}
          />
        </>
      ) : (
        <article className="relative z-10 w-[660px] max-w-[92vw] text-center flex flex-col items-center">
          {/* 3-Card Fanned Fieldnotes Illustration + Cursor */}
          <div className="oc-visit-fan" aria-hidden="true">
            <svg viewBox="0 0 210 138" aria-hidden="true">
              <path fill="#ffffff" d="M0 0h210v138H0z" />
              <g fill="var(--oc-demo-card-wire)">
                <rect x="14" y="15" width="65" height="9" rx="4" />
                <rect x="14" y="35" width="182" height="66" rx="5" />
                <rect x="14" y="112" width="38" height="10" rx="4" />
              </g>
              <path
                fill="none"
                stroke="var(--oc-demo-card-wire-stroke)"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                d="m17 95 46-43 39 32 24-25 46 36"
              />
            </svg>
            <svg viewBox="0 0 210 138" aria-hidden="true">
              <path fill="var(--oc-demo-forest)" d="M0 0h210v138H0z" />
              <circle cx="160" cy="40" r="23" fill="var(--oc-demo-gold)" />
              <path fill="var(--oc-demo-sage)" d="m0 72 60-48 110 69 40-30v75H0Z" />
              <path fill="var(--oc-demo-pine-mid)" d="m0 55 138 58 72-23v48H0Z" />
            </svg>
            <svg viewBox="0 0 210 138" aria-hidden="true">
              <path fill="var(--oc-demo-paper)" d="M0 0h210v138H0z" />
              <text
                x="13"
                y="22"
                fill="var(--oc-demo-pine)"
                fontFamily="Georgia, serif"
                fontWeight="bold"
                fontSize="15"
              >
                Fieldnotes
              </text>
              <path stroke="var(--oc-demo-serif-ink)" strokeWidth="2" d="M145 18h15m8 0h23" />
              <path fill="var(--oc-demo-sky)" d="M12 32h186v93H12z" />
              <circle cx="142" cy="67" r="23" fill="var(--oc-demo-sun)" />
              <path fill="var(--oc-demo-olive)" d="m12 80 62-33 54 37 70-21v62H12Z" />
              <path fill="var(--oc-demo-fern)" d="m12 72 59 18 31-15 43 18 53-19v51H12Z" />
              <path fill="var(--oc-demo-pine)" d="m12 84 109 26 77-20v35H12Z" />
            </svg>
            <svg viewBox="0 0 44 50" aria-hidden="true">
              <path
                d="M4 4 39 27 22 30 15 45Z"
                fill="var(--oc-brand)"
                stroke="#ffffff"
                strokeWidth="3"
              />
            </svg>
          </div>

          <h1
            id="try-first-title"
            className="text-[clamp(29px,4vw,44px)] font-semibold tracking-[-0.045em] leading-[1.15] m-0 mb-3.5 text-balance"
          >
            See your first screen take shape
          </h1>

          <p
            className="text-[17px] max-sm:text-[15px] leading-[1.6] m-0 mb-7 max-w-[450px] max-sm:max-w-[320px]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Watch a coding agent build Fieldnotes, a travel journal, right on the canvas. No setup
            needed.
          </p>

          <button
            type="button"
            data-testid="try-first-demo-btn"
            onClick={() => setDemoActive(true)}
            className="min-h-[46px] px-6 rounded-full text-[14px] font-semibold inline-flex items-center gap-2 cursor-pointer transition-transform hover:-translate-y-0.5"
            style={{
              backgroundColor: 'var(--oc-brand)',
              color: '#ffffff',
              boxShadow: 'var(--oc-sky-cta-shadow)',
            }}
          >
            <span>Try the demo</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            data-testid="try-first-skip-btn"
            onClick={manualRelaunch ? onClose : onComplete}
            className="mt-2 min-h-[44px] px-5 rounded-full text-[13px] font-semibold cursor-pointer transition-colors"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {manualRelaunch ? 'Close' : 'Set up my workspace'}
          </button>
        </article>
      )}
    </div>
  );
}
