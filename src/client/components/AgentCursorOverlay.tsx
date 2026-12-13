import { MousePointer2 } from 'lucide-react';
import type { LiveCursorMotionMode, LiveEditCursorTarget } from '../lib/live-cursor-state.js';

export interface AgentCursorOverlayProps {
  target: LiveEditCursorTarget;
  motionMode: LiveCursorMotionMode;
  zoom: number;
}

const CURSOR_POSITIONS: ReadonlyArray<{
  left: string;
  top: string;
  accent: string;
  tint: string;
}> = [
  { left: '18%', top: '24%', accent: 'var(--oc-cursor-0)', tint: 'var(--oc-cursor-0-tint)' },
  { left: '62%', top: '42%', accent: 'var(--oc-cursor-1)', tint: 'var(--oc-cursor-1-tint)' },
  { left: '34%', top: '68%', accent: 'var(--oc-cursor-2)', tint: 'var(--oc-cursor-2-tint)' },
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
        data-phase={target.phase}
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
          {target.agentName} {target.kind === 'create' ? 'created' : 'editing'} (
          {target.labels.join(' · ')})
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="agent-edit-cursor-overlay"
      data-artboard-id={target.artboardId}
      data-motion-mode="animated"
      data-phase={target.phase}
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {target.labels.map((label, idx) => {
        const pos = CURSOR_POSITIONS[idx % CURSOR_POSITIONS.length]!;
        const slot = idx % 3;
        return (
          <div
            key={`${label}-marquee`}
            className={`absolute rounded-lg oc-cursor-marquee-${slot}`}
            style={{
              border: `1.5px dashed ${pos.accent}`,
              background: pos.tint,
            }}
          />
        );
      })}
      {target.labels.map((label, idx) => {
        const pos = CURSOR_POSITIONS[idx % CURSOR_POSITIONS.length]!;
        const slot = idx % 3;
        return (
          <div
            key={label}
            className={`absolute flex items-start gap-1 oc-cursor-drag-${slot}`}
            style={{
              left: pos.left,
              top: pos.top,
              transformOrigin: 'top left',
            }}
          >
            <div
              className="flex items-start gap-1"
              style={{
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
          </div>
        );
      })}
    </div>
  );
}
