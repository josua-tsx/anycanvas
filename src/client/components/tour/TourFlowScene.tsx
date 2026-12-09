import { Check, Plus } from 'lucide-react';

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

export function TourFlowScene() {
  return (
    <div data-testid="tour-scene-1" className="w-full h-full relative select-none">
      <div className="oc-tour-crop">
        <div aria-hidden="true" className="oc-tour-crop-cloud" />

        {/* Top-center Radial Ring Toast Pop */}
        <div
          className="oc-tour-s1-toast oc-glass-pill absolute top-[12px] left-[48%] z-25 h-[30px] px-3 rounded-full inline-flex items-center gap-2 text-[11px] font-semibold whitespace-nowrap"
          style={{ borderColor: 'var(--oc-section-border)', color: 'var(--oc-text)' }}
        >
          <span
            className="w-4 h-4 rounded-full inline-flex items-center justify-center text-white shrink-0"
            style={{ background: 'var(--oc-success)' }}
          >
            <Check className="w-2.5 h-2.5" />
          </span>
          <span>Wired &ldquo;Add Shipping?&rdquo; → 2 · Staged</span>
          <span className="font-bold" style={{ color: 'var(--oc-accent)' }}>
            Undo
          </span>
        </div>

        {/* Left Mobile Screen with highlighted card trigger */}
        <div
          className="absolute top-[56px] left-[40px] w-[176px] h-[256px] rounded-[18px] border p-3.5 flex flex-col gap-2.5"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border-strong)',
            boxShadow: 'var(--oc-shadow)',
          }}
        >
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span>1 · Quick Log</span>
            <span
              className="oc-font-mono text-[9px] px-1.5 py-0.5 rounded-full font-semibold"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              START
            </span>
          </div>
          <div className="text-center pt-0.5 pb-3">
            <div className="text-[20px] font-extrabold tabular-nums">-$42.00</div>
          </div>

          {/* Highlighted Card Trigger */}
          <div className="relative">
            <div
              className="absolute -top-[18px] left-0 px-1.5 py-0.5 rounded-full text-[8.5px] font-semibold text-white whitespace-nowrap"
              style={{ background: 'var(--oc-brand)' }}
            >
              Click to wire: card →
            </div>
            <div
              className="rounded-xl p-2.5 flex flex-col gap-1"
              style={{
                background: 'var(--oc-note-sky)',
                border: '1.5px solid var(--oc-sky-blue)',
                boxShadow: '0 0 0 3px var(--oc-accent-soft)',
              }}
            >
              <div className="text-[11px] font-bold">Add Shipping?</div>
              <div className="text-[9.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                Tap card to stage category
              </div>
            </div>
            <span
              className="absolute top-1/2 -right-3 -translate-y-1/2 w-5 h-5 rounded-full border flex items-center justify-center shadow-sm"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-sky-blue)',
                color: 'var(--oc-accent)',
              }}
            >
              <Plus className="w-3 h-3" />
            </span>
          </div>

          <div
            className="mt-auto h-7 rounded-lg flex items-center justify-center text-[10px] font-semibold"
            style={{ background: 'var(--oc-surface-2)', color: 'var(--oc-text-muted)' }}
          >
            Continue
          </div>
        </div>

        {/* Live Animated SVG Bezier Flow Wire */}
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none z-15"
          viewBox="0 0 500 320"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M 222 184 C 266 184, 266 152, 312 152"
            stroke="var(--oc-sky-blue)"
            strokeWidth="2.5"
            strokeLinecap="round"
            className="oc-tour-s1-wire"
          />
          <circle cx="222" cy="184" r="3.5" fill="var(--oc-brand)" />
          <polygon points="316,152 307,147 307,157" fill="var(--oc-sky-blue)" />
        </svg>

        {/* Target Mobile Screen */}
        <div
          className="absolute top-[56px] left-[316px] w-[176px] h-[256px] rounded-[18px] p-3.5 flex flex-col gap-2.5"
          style={{
            background: 'var(--oc-surface)',
            border: '1.5px solid var(--oc-sky-blue)',
            boxShadow: '0 0 0 3px var(--oc-accent-soft), var(--oc-shadow)',
          }}
        >
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span>2 · Staged</span>
            <span
              className="oc-font-mono text-[9px] px-1.5 py-0.5 rounded-full font-semibold"
              style={{ background: 'var(--oc-success-bg)', color: 'var(--oc-success)' }}
            >
              TARGET
            </span>
          </div>
          <div
            className="rounded-xl p-2.5 border flex flex-col gap-1"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            <div className="text-[10.5px] font-bold">Shipping Added</div>
            <div className="text-[9.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              Will apply on save
            </div>
          </div>
          <div className="space-y-1.5 mt-1">
            <div
              className="h-2.5 w-4/5 rounded-full"
              style={{ background: 'var(--oc-surface-2)' }}
            />
            <div className="h-2 w-2/3 rounded-full" style={{ background: 'var(--oc-orb)' }} />
          </div>
        </div>

        <DemoCursor className="oc-tour-s1-cursor" />
      </div>
    </div>
  );
}
