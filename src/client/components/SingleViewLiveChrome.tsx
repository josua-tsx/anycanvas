import { ChevronLeft, ChevronRight, Maximize2, Monitor, X } from 'lucide-react';
import type { LiveWidthMode } from '../lib/single-view-layout.js';

export interface SingleViewLiveChromeProps {
  artboardWidth: number;
  liveWidthMode: LiveWidthMode;
  currentIndex: number;
  totalCount: number;
  onToggleWidthMode: () => void;
  onPrev: () => void;
  onNext: () => void;
  onExitFullScreen: () => void;
}

/**
 * Unobtrusive bottom-right ghost pill for exiting or stepping inside Full Screen preview.
 */
export function SingleViewLiveChrome({
  artboardWidth,
  liveWidthMode,
  currentIndex,
  totalCount,
  onToggleWidthMode,
  onPrev,
  onNext,
  onExitFullScreen,
}: SingleViewLiveChromeProps) {
  return (
    <div
      data-testid="single-view-fullscreen-pill"
      className="oc-glass-pill fixed bottom-4 right-4 z-40 rounded-full px-1.5 py-1 flex items-center gap-1 select-none opacity-35 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150"
      style={{ color: 'var(--oc-text)' }}
    >
      <button
        type="button"
        data-testid="single-view-exit-fullscreen-btn"
        onClick={onExitFullScreen}
        className="h-7 px-2.5 rounded-full inline-flex items-center gap-1 text-[11.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)] whitespace-nowrap"
        style={{ color: 'var(--oc-text)' }}
      >
        <X className="w-3.5 h-3.5" />
        <span>Exit Full Screen</span>
      </button>

      <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />

      <button
        type="button"
        data-testid="single-view-fullscreen-width-toggle"
        onClick={onToggleWidthMode}
        className="h-7 px-2.5 rounded-full inline-flex items-center gap-1 text-[11px] oc-font-mono cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
        style={{ color: 'var(--oc-text-muted)' }}
      >
        {liveWidthMode === 'responsive' ? (
          <>
            <Maximize2 className="w-3 h-3" />
            <span>Responsive</span>
          </>
        ) : (
          <>
            <Monitor className="w-3 h-3" />
            <span>Fixed {artboardWidth}px</span>
          </>
        )}
      </button>

      {totalCount > 1 && (
        <>
          <span className="w-px h-3.5 shrink-0" style={{ background: 'var(--oc-border)' }} />
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              aria-label="Previous artboard"
              disabled={currentIndex <= 0}
              onClick={onPrev}
              className="w-6 h-6 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span
              className="text-[11px] oc-font-mono tabular-nums px-1"
              style={{ color: 'var(--oc-text)' }}
            >
              {currentIndex + 1} / {totalCount}
            </span>
            <button
              type="button"
              aria-label="Next artboard"
              disabled={currentIndex >= totalCount - 1}
              onClick={onNext}
              className="w-6 h-6 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
