import { CloudEmblem } from '../CloudEmblem.js';

export function TourAgentScene() {
  return (
    <div data-testid="tour-scene-3" className="w-full h-full relative select-none">
      <div className="oc-tour-crop">
        <div aria-hidden="true" className="oc-tour-crop-cloud" />

        {/* Breathing Sky-Halo Screen Card being updated by Agent */}
        <div
          className="oc-agent-halo absolute left-[28px] top-[42px] w-[186px] h-[256px] rounded-[20px] p-3.5 flex flex-col gap-2.5"
          style={{
            background: 'var(--oc-surface)',
            border: '1.5px solid var(--oc-sky-blue)',
          }}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold truncate">2 · Shipping</span>
            <span
              className="oc-font-mono text-[8.5px] font-semibold uppercase px-1.5 py-0.5 rounded-full shrink-0"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              Agent updating
            </span>
          </div>

          <div
            className="rounded-xl p-2.5 border space-y-1"
            style={{ background: 'var(--oc-note-sky)', borderColor: 'var(--oc-section-border)' }}
          >
            <div className="text-[10.5px] font-bold">Express Courier</div>
            <div className="text-[9.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              Refining contrast & spacing…
            </div>
          </div>

          <div className="space-y-1.5">
            <div
              className="h-2.5 w-4/5 rounded-full"
              style={{ background: 'var(--oc-surface-2)' }}
            />
            <div className="h-2.5 w-2/3 rounded-full" style={{ background: 'var(--oc-orb)' }} />
            <div className="h-2.5 w-3/4 rounded-full" style={{ background: 'var(--oc-orb)' }} />
          </div>
        </div>

        {/* Spinning Cloud-Orbit Creating… LIVE Pill */}
        <div
          className="absolute left-[24px] bottom-[26px] z-20 h-[34px] px-3 rounded-full inline-flex items-center gap-2 text-[11.5px] font-bold"
          style={{
            background: 'var(--oc-surface)',
            border: '1.5px solid var(--oc-sky-blue)',
            boxShadow: 'var(--oc-shadow)',
            color: 'var(--oc-accent)',
          }}
        >
          <span className="relative w-5 h-5 inline-flex items-center justify-center shrink-0">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle
                cx="12"
                cy="12"
                r="9.5"
                stroke="var(--oc-sky-blue)"
                strokeWidth="1.8"
                strokeDasharray="20 32"
                strokeLinecap="round"
                className="oc-tour-s3-orbit"
              />
            </svg>
            <span className="absolute inset-0 inline-flex items-center justify-center">
              <CloudEmblem size={11} />
            </span>
          </span>
          <span>Creating…</span>
          <span className="oc-font-mono text-[9.5px]">LIVE</span>
        </div>

        {/* Cropped Right Agent Hub Drawer */}
        <div
          className="absolute top-0 right-[16px] bottom-0 w-[212px] border-l p-3.5 flex flex-col gap-3"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-bold">Agent Hub</span>
            <span
              className="oc-font-mono text-[8.5px] font-semibold uppercase px-1.5 py-0.5 rounded-full"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              1 Active
            </span>
          </div>

          <div
            className="rounded-xl border p-2.5 space-y-1"
            style={{ background: 'var(--oc-note-sky)', borderColor: 'var(--oc-section-border)' }}
          >
            <div className="flex items-center justify-between text-[10.5px] font-bold">
              <span>Antigravity</span>
              <span className="oc-font-mono text-[9px]" style={{ color: 'var(--oc-accent)' }}>
                1m 12s
              </span>
            </div>
            <div className="text-[9.5px]" style={{ color: 'var(--oc-text-muted)' }}>
              Running update_artboard
            </div>
          </div>

          <div
            className="pl-2.5 space-y-2.5"
            style={{ borderLeft: '1.5px solid var(--oc-border)' }}
          >
            <div className="space-y-0.5">
              <div className="flex items-center justify-between text-[9.5px] oc-font-mono">
                <span className="font-semibold" style={{ color: 'var(--oc-accent)' }}>
                  update_artboard
                </span>
                <span style={{ color: 'var(--oc-text-subtle)' }}>now</span>
              </div>
              <div className="text-[9.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                Polished Shipping card
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center justify-between text-[9.5px] oc-font-mono">
                <span className="font-semibold" style={{ color: 'var(--oc-accent)' }}>
                  manage_flows
                </span>
                <span style={{ color: 'var(--oc-text-subtle)' }}>12s</span>
              </div>
              <div className="text-[9.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                Wired card → Staged
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
