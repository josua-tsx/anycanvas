import { Folder } from 'lucide-react';

function DemoCursor({ className }: { className: string }) {
  return (
    <svg
      width="20"
      height="22"
      viewBox="0 0 20 22"
      fill="none"
      aria-hidden="true"
      className={`oc-tour-cursor ${className}`}
    >
      <path
        d="M3 2.5L16.5 11.2L10.3 12.6L7.6 18.6L3 2.5Z"
        fill="var(--oc-text)"
        stroke="#ffffff"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TourNoteScene() {
  return (
    <div data-testid="tour-scene-2" className="w-full h-full relative select-none">
      <div className="oc-tour-crop">
        <div aria-hidden="true" className="oc-tour-crop-cloud" />

        {/* Frosted Section Frame */}
        <div
          className="absolute left-[16px] top-[38px] w-[204px] h-[266px] rounded-[18px] p-3 pt-5 flex gap-2.5"
          style={{
            background: 'var(--oc-section-tint)',
            border: '1.5px solid var(--oc-section-border)',
          }}
        >
          <div
            className="absolute -top-3 left-3 h-6 px-2.5 rounded-full border inline-flex items-center gap-1.5 text-[10px] font-bold"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-section-border)',
              color: 'var(--oc-accent)',
            }}
          >
            <Folder className="w-3 h-3" />
            <span>Section 1 · Shipping</span>
            <span className="oc-font-mono">2</span>
          </div>

          <div
            className="flex-1 rounded-xl border p-2 flex flex-col gap-1.5"
            style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
          >
            <div className="text-[9.5px] font-bold truncate">Quick Log</div>
            <div className="h-10 rounded-lg" style={{ background: 'var(--oc-bg)' }} />
            <div className="h-2 w-4/5 rounded-full" style={{ background: 'var(--oc-surface-2)' }} />
            <div className="h-2 w-3/5 rounded-full" style={{ background: 'var(--oc-orb)' }} />
          </div>

          <div
            className="flex-1 rounded-xl border p-2 flex flex-col gap-1.5"
            style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
          >
            <div className="text-[9.5px] font-bold truncate">Staged</div>
            <div className="h-10 rounded-lg" style={{ background: 'var(--oc-note-sky)' }} />
            <div className="h-2 w-3/4 rounded-full" style={{ background: 'var(--oc-surface-2)' }} />
            <div className="h-2 w-1/2 rounded-full" style={{ background: 'var(--oc-orb)' }} />
          </div>
        </div>

        {/* Animated Resizable Warm-Paper SQLite Note Card */}
        <div
          className="oc-tour-s2-note absolute left-[238px] top-[72px] rounded-[16px] px-4 py-3.5 flex flex-col justify-between"
          style={{
            background: 'var(--oc-note-cream)',
            border: '1.5px solid var(--oc-brand)',
            boxShadow: '0 0 0 3px var(--oc-accent-soft), var(--oc-shadow)',
          }}
        >
          <div className="space-y-1">
            <div
              className="oc-font-mono text-[8.5px] font-semibold uppercase tracking-[0.06em]"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              Note · SQLite
            </div>
            <div className="text-[12.5px] font-bold tracking-[-0.015em]">Shipping rationale</div>
            <p className="text-[10.5px] leading-snug" style={{ color: 'var(--oc-text-muted)' }}>
              Keep Shipping one tap away for courier entries so MCP agents preserve the shortcut.
            </p>
          </div>

          <div
            className="pt-1.5 flex items-center justify-between text-[9px] oc-font-mono"
            style={{ borderTop: '1px solid var(--oc-border)', color: 'var(--oc-text-subtle)' }}
          >
            <span>Agent context</span>
            <span>Saved</span>
          </div>

          {/* 4 Rounded-Square Corner Handles */}
          {(
            [
              '-top-1 -left-1',
              '-top-1 -right-1',
              '-bottom-1 -left-1',
              '-bottom-1 -right-1',
            ] as const
          ).map((pos) => (
            <span
              key={pos}
              aria-hidden="true"
              className={`absolute w-2 h-2 rounded-[2.5px] ${pos}`}
              style={{
                background: 'var(--oc-surface)',
                border: '1.5px solid var(--oc-brand)',
              }}
            />
          ))}

          {/* Live Solid-Sky Dimension Badge */}
          <div className="oc-sky-cta absolute -bottom-[26px] left-1/2 -translate-x-1/2 h-5 px-2 rounded-full inline-flex items-center oc-font-mono text-[9.5px] font-semibold whitespace-nowrap">
            348 × 236 px
          </div>
        </div>

        <DemoCursor className="oc-tour-s2-cursor" />
      </div>
    </div>
  );
}
