import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CloudEmblem } from './CloudEmblem.js';
import { TourAgentScene } from './tour/TourAgentScene.js';
import { TourFlowScene } from './tour/TourFlowScene.js';
import { TourNoteScene } from './tour/TourNoteScene.js';
import { TourStudioScene } from './tour/TourStudioScene.js';

export interface QuickTourModalProps {
  open: boolean;
  onClose: () => void;
}

const TOUR_STEPS = [
  {
    title: 'Introducing a calmer design studio',
    subtitle:
      'Three floating Liquid Glass islands, radial quick-add, and serene daylight skies that keep your screens front and center.',
    Scene: TourStudioScene,
  },
  {
    title: 'Wire buttons & cards in one click',
    subtitle:
      'Press F to connect any button or interactive card directly to another screen — or Shift + Click for whole-screen links.',
    Scene: TourFlowScene,
  },
  {
    title: 'Group sections & pin live notes',
    subtitle:
      'Organize flows in frosted Sections and drag corner handles on SQLite Notes that AI agents automatically read as context.',
    Scene: TourNoteScene,
  },
  {
    title: 'Watch your AI agent build live',
    subtitle:
      'Track Antigravity, Cursor, or Claude Code in real time from the Cloud-Orbit pill and 2-tab Agent Hub.',
    Scene: TourAgentScene,
  },
] as const;

export function QuickTourModal({ open, onClose }: QuickTourModalProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (open) {
      setStep(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowRight') {
        setStep((s) => Math.min(TOUR_STEPS.length - 1, s + 1));
      } else if (e.key === 'ArrowLeft') {
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const current = TOUR_STEPS[step] ?? TOUR_STEPS[0]!;
  const { Scene } = current;
  const isFirst = step === 0;
  const isLast = step === TOUR_STEPS.length - 1;

  return (
    <div
      data-testid="quick-tour-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Open Canvas Quick Tour"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 backdrop-blur-[4px]"
      style={{ background: 'var(--oc-tour-scrim)' }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-[556px] rounded-[28px] border px-7 py-6 flex flex-col gap-[18px] oc-pop-in"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-glass)',
          boxShadow: 'var(--oc-shadow-lg)',
          color: 'var(--oc-text)',
        }}
      >
        {/* Top bar: centered sky-tinted Cloud mark + right close orb */}
        <div className="relative h-8 flex items-center justify-center">
          <span
            className="w-[34px] h-[34px] rounded-[11px] inline-flex items-center justify-center"
            style={{
              background: 'var(--oc-note-sky)',
              border: '1px solid var(--oc-section-border)',
            }}
          >
            <CloudEmblem size={20} />
          </span>
          <button
            type="button"
            data-testid="quick-tour-close-btn"
            aria-label="Close quick tour"
            onClick={onClose}
            className="oc-icon-orb absolute right-0 top-1/2 -translate-y-1/2"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Display Headline + 2-Line Subtitle */}
        <div className="px-4 text-center flex flex-col items-center gap-2">
          <h2 className="text-[26px] font-extrabold leading-[1.15] tracking-[-0.025em] max-w-[400px]">
            {current.title}
          </h2>
          <p
            className="text-[13.5px] leading-[1.5] max-w-[390px]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {current.subtitle}
          </p>
        </div>

        {/* Mobbin-style 318px Recessed Cropped Real-App Stage */}
        <div className="oc-tour-stage">
          <Scene />
        </div>

        {/* 3-Column Footer: Skip/Back · 4 Progress Segments · Primary Pill CTA */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center pt-0.5">
          <div className="justify-self-start">
            {isFirst ? (
              <button
                type="button"
                data-testid="quick-tour-skip-btn"
                onClick={onClose}
                className="h-9 px-3 rounded-full text-[12.5px] font-semibold cursor-pointer transition-colors"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Skip
              </button>
            ) : (
              <button
                type="button"
                data-testid="quick-tour-back-btn"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="h-9 px-3 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5" role="tablist" aria-label="Tour steps">
            {TOUR_STEPS.map((item, idx) => {
              const active = idx === step;
              return (
                <button
                  key={item.title}
                  type="button"
                  data-testid={`quick-tour-dot-${idx}`}
                  aria-label={`Step ${idx + 1}: ${item.title}`}
                  onClick={() => setStep(idx)}
                  className="h-1 rounded-full transition-all duration-200 cursor-pointer"
                  style={{
                    width: active ? 22 : 8,
                    background: active ? 'var(--oc-brand)' : 'var(--oc-border-strong)',
                  }}
                />
              );
            })}
          </div>

          <div className="justify-self-end">
            <button
              type="button"
              data-testid="quick-tour-next-btn"
              onClick={() => {
                if (isLast) {
                  onClose();
                } else {
                  setStep((s) => Math.min(TOUR_STEPS.length - 1, s + 1));
                }
              }}
              className="oc-sky-cta h-10 px-5 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>{isFirst ? 'Take the tour' : isLast ? 'Start designing' : 'Next'}</span>
              {!isLast && <ArrowRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
