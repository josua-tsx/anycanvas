import { MousePointer2 } from 'lucide-react';
import type { LiveCursorMotionMode, LiveEditCursorTarget } from '../lib/live-cursor-state.js';

export interface AgentCursorOverlayProps {
  target: LiveEditCursorTarget;
  motionMode: LiveCursorMotionMode;
  zoom: number;
}

const CURSOR_POSITIONS: ReadonlyArray<{ left: string; top: string; accent: string }> = [
  { left: '22%', top: '28%', accent: 'var(--oc-brand)' },
  { left: '64%', top: '54%', accent: 'var(--oc-sky-blue)' },
];

export function AgentCursorOverlay({ target, motionMode, zoom }: AgentCursorOverlayProps) {
  const invScale = 1 / Math.max(zoom, 0.25);
  const isStatic = motionMode === 'static';

  if (isStatic) {
    return (
      <div
        data-testid="agent-edit-cursor-overlay"
        data-artboard-id={target.artboardId}
        data-motion-mode="static"
        className="pointer-events-none absolute inset-0 z-20 rounded-xl"
        style={{
          border: '2px solid var(--oc-accent)',
          background: 'rgba(14, 165, 233, 0.04)',
        }}
      >
        <div
          className="absolute top-3 right-3 px-2.5 py-1 rounded-full text-[11px] font-semibold border shadow-sm"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-accent)',
            color: 'var(--oc-text)',
            transform: `scale(${invScale})`,
            transformOrigin: 'top right',
          }}
        >
          {target.agentName} editing ({target.labels.join(' · ')})
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="agent-edit-cursor-overlay"
      data-artboard-id={target.artboardId}
      data-motion-mode="animated"
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {target.labels.map((label, idx) => {
        const pos = CURSOR_POSITIONS[idx % CURSOR_POSITIONS.length]!;
        return (
          <div
            key={label}
            className="absolute flex items-start gap-1 transition-all duration-300 animate-pulse"
            style={{
              left: pos.left,
              top: pos.top,
              transform: `scale(${invScale})`,
              transformOrigin: 'top left',
            }}
          >
            <MousePointer2
              className="w-4 h-4 shrink-0 drop-shadow-sm"
              style={{ color: pos.accent, fill: pos.accent }}
            />
            <span
              className="px-2 py-0.5 rounded-full text-[11px] font-semibold text-white shadow-sm whitespace-nowrap"
              style={{ background: pos.accent }}
            >
              {label} · {target.agentName}
            </span>
          </div>
        );
      })}
    </div>
  );
}
