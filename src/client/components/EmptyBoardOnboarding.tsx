import { X } from 'lucide-react';

export interface EmptyBoardOnboardingProps {
  onDismiss: () => void;
  onOpenDesignSystem: () => void;
}

export function EmptyBoardOnboarding({ onDismiss, onOpenDesignSystem }: EmptyBoardOnboardingProps) {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
      <div
        data-testid="empty-board-onboarding"
        onPointerDown={(e) => e.stopPropagation()}
        className="pointer-events-auto max-w-md w-full rounded-xl border border-slate-700/80 bg-slate-950/95 p-5 shadow-2xl space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Start From Real Sources</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Ground this board in your codebase or references before generating screens.
            </p>
          </div>
          <button
            type="button"
            data-testid="dismiss-onboarding-btn"
            aria-label="Dismiss source onboarding"
            onClick={onDismiss}
            className="p-1 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={onOpenDesignSystem}
            className="text-left rounded-lg border border-slate-800 hover:border-slate-600 bg-slate-900/70 px-3 py-2 cursor-pointer"
          >
            <div className="text-xs font-medium text-slate-100">Scan Local Codebase</div>
            <div className="text-[11px] text-slate-400">
              Import DESIGN.md, CSS :root/@theme, and token JSON from a repo folder.
            </div>
          </button>
          <button
            type="button"
            onClick={onOpenDesignSystem}
            className="text-left rounded-lg border border-slate-800 hover:border-slate-600 bg-slate-900/70 px-3 py-2 cursor-pointer"
          >
            <div className="text-xs font-medium text-slate-100">Attach References</div>
            <div className="text-[11px] text-slate-400">
              Upload brand screenshots, PDFs, or specs for AI extraction & diffing.
            </div>
          </button>
          <button
            type="button"
            onClick={onOpenDesignSystem}
            className="text-left rounded-lg border border-slate-800 hover:border-slate-600 bg-slate-900/70 px-3 py-2 cursor-pointer"
          >
            <div className="text-xs font-medium text-slate-100">Pick Output Type</div>
            <div className="text-[11px] text-slate-400">
              Start from scratch with a palette-free Web App, Mobile, Landing, or Slide blueprint.
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
