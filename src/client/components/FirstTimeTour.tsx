import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

export interface FirstTimeTourStep {
  id: string;
  title: string;
  description: string;
  selectors: readonly string[];
}

export const FIRST_TIME_TOUR_STEPS: readonly FirstTimeTourStep[] = [
  {
    id: 'pages-sections',
    title: 'Pages & Sections',
    description:
      'Organize multi-screen boards into pages and grouped sections from the left sidebar so related flows stay easy to navigate.',
    selectors: [
      '[data-testid="sidebar-pages-section"]',
      '[data-testid="boards-sidebar"]',
      '[data-testid="collapsed-sidebar-pill"]',
    ],
  },
  {
    id: 'select-vs-interact',
    title: 'Select vs. Interact',
    description:
      'Use Select (V) to pan, zoom, and arrange screens on the canvas. Switch to Interact (I) to click and scroll inside live artboards.',
    selectors: ['[data-testid="dock-tool-interact"]', '[data-testid="canvas-bottom-dock"]'],
  },
  {
    id: 'flows-prototype',
    title: 'Flows & Prototype',
    description:
      'Wire screen-to-screen triggers with Flow (F), then open Prototype to walk through your interactive app and named flow starts.',
    selectors: ['[data-testid="mode-prototype-btn"]', '[data-testid="dock-tool-flow"]'],
  },
  {
    id: 'share-handoff',
    title: 'Share & Handoff',
    description:
      'Share an interactive link for stakeholder feedback or export scoped implementation bundles and code handoffs straight to your agent.',
    selectors: ['[data-testid="handoff-primary-cta"]', '[data-testid="canvas-top-bar"]'],
  },
];

interface AnchorRect {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

const CARD_WIDTH = 320;
const CARD_ESTIMATED_HEIGHT = 188;
const VIEWPORT_MARGIN = 16;
const ANCHOR_GAP = 14;
const SPOTLIGHT_PAD = 4;

function findVisibleAnchorRect(selectors: readonly string[]): AnchorRect | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) {
      continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      continue;
    }
    if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) {
      continue;
    }
    return {
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
      right: r.right,
      bottom: r.bottom,
    };
  }
  return null;
}

function computeCardPosition(rect: AnchorRect | null): {
  top: number;
  left: number;
  centered: boolean;
} {
  if (typeof window === 'undefined') {
    return { top: 80, left: 80, centered: true };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const effectiveWidth = Math.min(CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);

  if (!rect || vw < 640) {
    return {
      top: Math.max(VIEWPORT_MARGIN, Math.round((vh - CARD_ESTIMATED_HEIGHT) / 2)),
      left: Math.max(VIEWPORT_MARGIN, Math.round((vw - effectiveWidth) / 2)),
      centered: true,
    };
  }

  // Prefer placing to the right of left-edge sidebar anchors so screen lists stay unobstructed.
  if (rect.left < 100 && rect.right + ANCHOR_GAP + effectiveWidth <= vw - VIEWPORT_MARGIN) {
    return {
      top: Math.round(
        Math.max(VIEWPORT_MARGIN, Math.min(vh - CARD_ESTIMATED_HEIGHT - VIEWPORT_MARGIN, rect.top)),
      ),
      left: Math.round(rect.right + ANCHOR_GAP),
      centered: false,
    };
  }

  let left = rect.left + rect.width / 2 - effectiveWidth / 2;
  let top = rect.bottom + ANCHOR_GAP;

  if (top + CARD_ESTIMATED_HEIGHT > vh - VIEWPORT_MARGIN) {
    if (rect.top - ANCHOR_GAP - CARD_ESTIMATED_HEIGHT >= VIEWPORT_MARGIN) {
      top = rect.top - ANCHOR_GAP - CARD_ESTIMATED_HEIGHT;
    } else if (rect.right + ANCHOR_GAP + effectiveWidth <= vw - VIEWPORT_MARGIN) {
      left = rect.right + ANCHOR_GAP;
      top = rect.top;
    } else if (rect.left - ANCHOR_GAP - effectiveWidth >= VIEWPORT_MARGIN) {
      left = rect.left - ANCHOR_GAP - effectiveWidth;
      top = rect.top;
    } else {
      top = Math.max(VIEWPORT_MARGIN, vh - CARD_ESTIMATED_HEIGHT - VIEWPORT_MARGIN);
    }
  }

  left = Math.max(VIEWPORT_MARGIN, Math.min(vw - effectiveWidth - VIEWPORT_MARGIN, left));
  top = Math.max(VIEWPORT_MARGIN, Math.min(vh - CARD_ESTIMATED_HEIGHT - VIEWPORT_MARGIN, top));

  return { top: Math.round(top), left: Math.round(left), centered: false };
}

export interface FirstTimeTourProps {
  open: boolean;
  stepIndex: number;
  onStepChange: (nextIndex: number) => void;
  onComplete: () => void;
}

export function FirstTimeTour({ open, stepIndex, onStepChange, onComplete }: FirstTimeTourProps) {
  const safeIndex = Math.max(0, Math.min(FIRST_TIME_TOUR_STEPS.length - 1, stepIndex));
  const step = FIRST_TIME_TOUR_STEPS[safeIndex]!;
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === FIRST_TIME_TOUR_STEPS.length - 1;

  const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null);

  const measureAnchor = useCallback(() => {
    setAnchorRect(findVisibleAnchorRect(step.selectors));
  }, [step.selectors]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    measureAnchor();
    const rafId = window.requestAnimationFrame(measureAnchor);
    window.addEventListener('resize', measureAnchor);
    window.addEventListener('scroll', measureAnchor, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measureAnchor);
      window.removeEventListener('scroll', measureAnchor, true);
    };
  }, [open, measureAnchor]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onComplete();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onComplete]);

  if (!open) {
    return null;
  }

  const cardPos = computeCardPosition(anchorRect);
  const showSpotlight = anchorRect !== null && !cardPos.centered;

  return (
    <div
      className="fixed inset-0 z-[72] pointer-events-none"
      aria-live="polite"
      data-testid="first-time-tour-layer"
    >
      {showSpotlight && anchorRect && (
        <div
          data-testid="first-time-tour-spotlight"
          aria-hidden="true"
          className="fixed rounded-xl pointer-events-none transition-all duration-150"
          style={{
            top: Math.max(0, anchorRect.top - SPOTLIGHT_PAD),
            left: Math.max(0, anchorRect.left - SPOTLIGHT_PAD),
            width: anchorRect.width + SPOTLIGHT_PAD * 2,
            height: anchorRect.height + SPOTLIGHT_PAD * 2,
            border: '2px solid var(--oc-accent)',
            boxShadow: '0 0 0 1px var(--oc-surface)',
          }}
        />
      )}

      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby="first-time-tour-title"
        aria-describedby="first-time-tour-description"
        data-testid="first-time-tour"
        data-tour-step={step.id}
        className="fixed pointer-events-auto rounded-2xl border p-4 shadow-2xl"
        style={{
          top: cardPos.top,
          left: cardPos.left,
          width: `min(${CARD_WIDTH}px, calc(100vw - ${VIEWPORT_MARGIN * 2}px))`,
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
      >
        <div className="flex items-start justify-between gap-2 mb-1.5">
          <div>
            <div
              data-testid="first-time-tour-step-counter"
              className="oc-font-mono text-[11px] tabular-nums mb-1"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              Step {safeIndex + 1} of {FIRST_TIME_TOUR_STEPS.length}
            </div>
            <h2
              id="first-time-tour-title"
              data-testid="first-time-tour-title"
              className="text-[15px] font-semibold leading-tight m-0"
              style={{ color: 'var(--oc-text)' }}
            >
              {step.title}
            </h2>
          </div>
          <button
            type="button"
            data-testid="first-time-tour-close-btn"
            aria-label="Dismiss tour"
            onClick={onComplete}
            className="w-7 h-7 rounded-lg flex items-center justify-center border cursor-pointer shrink-0 transition-colors hover:bg-[var(--oc-surface-2)]"
            style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <p
          id="first-time-tour-description"
          className="text-[12.5px] leading-relaxed m-0 mb-4"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {step.description}
        </p>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="first-time-tour-skip-btn"
            onClick={onComplete}
            className="h-8 px-2.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Skip
          </button>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                data-testid="first-time-tour-back-btn"
                onClick={() => onStepChange(safeIndex - 1)}
                className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
                style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              data-testid="first-time-tour-next-btn"
              onClick={() => {
                if (isLast) {
                  onComplete();
                } else {
                  onStepChange(safeIndex + 1);
                }
              }}
              className="h-8 px-3.5 rounded-lg text-[12px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--oc-brand)' }}
            >
              <span>{isLast ? 'Done' : 'Next'}</span>
              {!isLast && <ArrowRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
