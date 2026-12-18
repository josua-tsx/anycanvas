import { MousePointer2, Sparkles } from 'lucide-react';
import type { LiveBuildDraftTarget, LiveCursorMotionMode } from '../lib/live-cursor-state.js';

export interface AgentBuildDraftCardProps {
  draft: LiveBuildDraftTarget;
  motionMode: LiveCursorMotionMode;
}

export function AgentBuildDraftLayer({
  drafts,
  motionMode,
}: {
  drafts: readonly LiveBuildDraftTarget[];
  motionMode: LiveCursorMotionMode;
}) {
  return (
    <>
      {drafts.map((draft) => (
        <AgentBuildDraftCard key={draft.eventId} draft={draft} motionMode={motionMode} />
      ))}
    </>
  );
}

const DRAFT_CURSOR_OFFSETS: ReadonlyArray<{
  left: string;
  top: string;
  accent: string;
  tint: string;
}> = [
  { left: '16%', top: '24%', accent: 'var(--oc-cursor-0)', tint: 'var(--oc-cursor-0-tint)' },
  { left: '54%', top: '42%', accent: 'var(--oc-cursor-1)', tint: 'var(--oc-cursor-1-tint)' },
  { left: '34%', top: '68%', accent: 'var(--oc-cursor-2)', tint: 'var(--oc-cursor-2-tint)' },
];

export function AgentBuildDraftCard({ draft, motionMode }: AgentBuildDraftCardProps) {
  const isStatic = motionMode === 'static';

  return (
    <div
      data-testid="agent-build-draft-card"
      data-event-id={draft.eventId}
      data-motion-mode={motionMode}
      className="oc-draft-card-morph pointer-events-none absolute rounded-xl border-2 border-dashed backdrop-blur-md flex flex-col justify-between p-5 select-none"
      style={{
        left: `${draft.x}px`,
        top: `${draft.y}px`,
        width: `${draft.width}px`,
        height: `${draft.height}px`,
        background: 'var(--oc-glass-bg, rgba(255, 255, 255, 0.72))',
        borderColor: 'var(--oc-accent)',
        color: 'var(--oc-text)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-semibold border"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--oc-brand)' }} />
          <span>{draft.agentName} drafting new screen…</span>
        </span>
        <span
          className="oc-font-mono text-[11px] px-2 py-0.5 rounded border"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          {draft.width} × {draft.height}
        </span>
      </div>

      {isStatic ? (
        <div className="my-auto mx-auto flex flex-wrap items-center justify-center gap-2">
          {draft.labels.map((label) => (
            <span
              key={label}
              className="px-3 py-1 rounded-full text-[12px] font-semibold border"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-accent)',
                color: 'var(--oc-text)',
              }}
            >
              {label}
            </span>
          ))}
        </div>
      ) : (
        <div className="relative flex-1">
          {draft.labels.map((label, idx) => {
            const pos = DRAFT_CURSOR_OFFSETS[idx % DRAFT_CURSOR_OFFSETS.length]!;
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
          {draft.labels.map((label, idx) => {
            const pos = DRAFT_CURSOR_OFFSETS[idx % DRAFT_CURSOR_OFFSETS.length]!;
            return (
              <div
                key={label}
                className={`absolute flex items-start gap-1 oc-cursor-drag-${idx % 3}`}
                style={{ left: pos.left, top: pos.top }}
              >
                <MousePointer2
                  className="w-4 h-4 shrink-0"
                  style={{ color: pos.accent, fill: pos.accent }}
                />
                <span
                  className="px-2.5 py-0.5 rounded-full text-[12px] font-semibold text-white shadow-sm"
                  style={{ background: pos.accent }}
                >
                  {label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
