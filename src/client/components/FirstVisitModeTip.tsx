import { useEffect } from 'react';

export type FirstVisitTipMode = 'flow' | 'comment' | 'edit';

export interface FirstVisitModeTipProps {
  mode: FirstVisitTipMode;
  centerX: number;
  onDismiss: () => void;
}

const MODE_TIP_COPY: Record<FirstVisitTipMode, { badge: string; message: string }> = {
  flow: {
    badge: 'Flow Tip',
    message: 'Click any button or card to wire, or ⇧ Shift + Click for a whole-screen link.',
  },
  comment: {
    badge: 'Comment Tip',
    message: 'Click any element inside a screen to pin feedback and tag it for agents.',
  },
  edit: {
    badge: 'Note Tip',
    message: 'Click anywhere on the canvas to drop a resizable Note card readable by agents.',
  },
};

export function FirstVisitModeTip({ mode, centerX, onDismiss }: FirstVisitModeTipProps) {
  const copy = MODE_TIP_COPY[mode];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onDismiss]);

  return (
    <div
      data-testid="first-visit-mode-tip"
      data-mode={mode}
      onPointerDown={(e) => e.stopPropagation()}
      className="oc-glass-pill oc-pop-in fixed bottom-[76px] z-30 h-9 pl-2.5 pr-1.5 rounded-full flex items-center gap-2.5 text-[11.5px] whitespace-nowrap select-none"
      style={{
        left: centerX,
        transform: 'translateX(-50%)',
        color: 'var(--oc-text)',
      }}
    >
      <span
        className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
        style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
      >
        {copy.badge}
      </span>
      <span style={{ color: 'var(--oc-text-muted)' }}>{copy.message}</span>
      <button
        type="button"
        data-testid="first-visit-tip-dismiss-btn"
        onClick={onDismiss}
        className="h-6 px-2.5 rounded-full text-[11px] font-semibold cursor-pointer"
        style={{ background: 'var(--oc-surface-2)', color: 'var(--oc-text)' }}
      >
        Got it
      </button>
    </div>
  );
}
