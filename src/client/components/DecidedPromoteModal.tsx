import type { Artboard, PromotedSystemPreview } from '../../shared/types.js';

export interface DecidedPromoteModalProps {
  artboard: Artboard;
  preview: PromotedSystemPreview | null;
  onCancel: () => void;
  onConfirm: (mode: 'merge' | 'replace') => void;
}

export function DecidedPromoteModal({
  artboard,
  preview,
  onCancel,
  onConfirm,
}: DecidedPromoteModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        data-testid="decided-promote-preview"
        className="max-w-md w-full rounded-xl border border-slate-700 bg-slate-950 p-5 shadow-2xl space-y-3 text-xs"
      >
        <h3 className="text-sm font-semibold text-slate-100">
          Set &ldquo;{artboard.title}&rdquo; as Decided
        </h3>
        <p className="text-slate-300">
          This board already has a design system. Merge extracted tokens ({preview?.tokenCount ?? 0}{' '}
          found) and anchor summary into the board, or replace the existing system?
        </p>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            data-testid="decided-promote-cancel"
            onClick={onCancel}
            className="rounded-md border border-slate-700 hover:bg-slate-800 px-3 py-1.5 text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="decided-promote-merge"
            onClick={() => onConfirm('merge')}
            className="rounded-md bg-emerald-700 hover:bg-emerald-600 px-3 py-1.5 font-medium text-white cursor-pointer"
          >
            Merge &amp; Set Decided
          </button>
          <button
            type="button"
            data-testid="decided-promote-replace"
            onClick={() => onConfirm('replace')}
            className="rounded-md bg-amber-700 hover:bg-amber-600 px-3 py-1.5 font-medium text-white cursor-pointer"
          >
            Replace &amp; Set Decided
          </button>
        </div>
      </div>
    </div>
  );
}
