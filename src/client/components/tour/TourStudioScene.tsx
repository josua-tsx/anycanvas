import { Check, GitBranch, Hand, MessageSquare, MousePointer2, StickyNote } from 'lucide-react';
import { CloudEmblem } from '../CloudEmblem.js';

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

export function TourStudioScene() {
  return (
    <div data-testid="tour-scene-0" className="w-full h-full relative select-none">
      <div className="oc-tour-crop">
        <div aria-hidden="true" className="oc-tour-crop-cloud" />

        {/* Cropped Cloud Crest Sidebar */}
        <div
          className="absolute top-[10px] left-[10px] bottom-0 w-[156px] rounded-t-[16px] border overflow-hidden flex flex-col"
          style={{
            background: 'var(--oc-glass-strong)',
            borderColor: 'var(--oc-border)',
            boxShadow: 'var(--oc-shadow)',
          }}
        >
          <div className="oc-cloud-crest px-2.5 py-2.5 shrink-0">
            <div className="relative z-10 flex items-center gap-2">
              <span className="oc-cloud-badge !w-6 !h-6 !rounded-[7px]">
                <CloudEmblem size={13} />
              </span>
              <span className="text-[11px] font-bold tracking-[-0.01em] truncate">Open Canvas</span>
            </div>
          </div>

          <div className="p-2 flex flex-col gap-1 text-[10px]">
            <div
              className="px-1.5 py-0.5 flex items-center justify-between text-[9.5px] font-bold"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              <span>Checkout Flow</span>
              <span className="oc-font-mono">3</span>
            </div>
            <div className="oc-tree-list !pl-2.5">
              <div className="oc-tree-item">
                <div className="oc-tree-row !h-[24px] !px-2 !rounded-[7px]" data-active="true">
                  <span className="truncate font-semibold text-[10px]">1 · Quick Log</span>
                  <Check className="w-2.5 h-2.5 shrink-0" style={{ color: 'var(--oc-success)' }} />
                </div>
              </div>
              <div className="oc-tree-item">
                <div className="oc-tree-row !h-[24px] !px-2 !rounded-[7px]">
                  <span className="truncate text-[10px]" style={{ color: 'var(--oc-text-muted)' }}>
                    2 · Shipping
                  </span>
                </div>
              </div>
              <div className="oc-tree-item">
                <div className="oc-tree-row !h-[24px] !px-2 !rounded-[7px]">
                  <span className="truncate text-[10px]" style={{ color: 'var(--oc-text-muted)' }}>
                    3 · Receipt
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Cropped Top-Right Capsule */}
        <div
          className="oc-glass-pill absolute top-[10px] right-[26px] h-[28px] p-[3px] rounded-full inline-flex items-center gap-0.5 text-[10px] font-semibold"
          style={{ color: 'var(--oc-text)' }}
        >
          <span
            className="h-[22px] px-2 rounded-full inline-flex items-center"
            style={{
              background: 'var(--oc-active-row-bg)',
              boxShadow: 'var(--oc-active-row-shadow)',
            }}
          >
            Design
          </span>
          <span
            className="h-[22px] px-2 rounded-full inline-flex items-center"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Prototype
          </span>
          <span className="oc-sky-cta h-[22px] px-2.5 rounded-full inline-flex items-center text-[10px] font-semibold">
            Handoff
          </span>
        </div>

        {/* Mobile Screen 1 */}
        <div
          className="absolute top-[50px] left-[182px] w-[150px] h-[268px] rounded-[18px] border p-3 flex flex-col gap-2"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border-strong)',
            boxShadow: 'var(--oc-shadow)',
          }}
        >
          <div className="flex items-center justify-between text-[10.5px] font-bold">
            <span>Expense</span>
            <span className="oc-font-mono text-[9px]" style={{ color: 'var(--oc-text-subtle)' }}>
              390px
            </span>
          </div>
          <div className="py-1.5 text-center">
            <div className="text-[20px] font-extrabold tabular-nums tracking-[-0.02em]">
              -$42.00
            </div>
            <div className="text-[9.5px]" style={{ color: 'var(--oc-text-subtle)' }}>
              Express Courier · Today
            </div>
          </div>
          <div
            className="rounded-xl p-2 border flex flex-col gap-1"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            <div className="text-[10px] font-bold">Shipping</div>
            <div className="text-[9px] leading-snug" style={{ color: 'var(--oc-text-muted)' }}>
              Auto-tagged from receipt
            </div>
          </div>
          <div
            className="mt-auto h-7 rounded-lg flex items-center justify-center text-[10px] font-semibold"
            style={{ background: 'var(--oc-text)', color: 'var(--oc-bg)' }}
          >
            Save Expense
          </div>
        </div>

        {/* Mobile Screen 2 (animated spring drop-in) */}
        <div
          className="oc-tour-s0-screen2 absolute top-[50px] left-[346px] w-[150px] h-[268px] rounded-[18px] p-3 flex flex-col gap-2"
          style={{
            background: 'var(--oc-surface)',
            border: '1.5px solid var(--oc-sky-blue)',
            boxShadow: '0 0 0 3px var(--oc-accent-soft), var(--oc-shadow)',
          }}
        >
          <div className="flex items-center justify-between text-[10.5px] font-bold">
            <span>New Mobile</span>
            <span
              className="oc-font-mono text-[8.5px] px-1.5 py-0.5 rounded-full font-semibold"
              style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
            >
              ADDED
            </span>
          </div>
          <div
            className="h-14 rounded-xl border"
            style={{ background: 'var(--oc-note-sky)', borderColor: 'var(--oc-section-border)' }}
          />
          <div className="space-y-1.5">
            <div
              className="h-2.5 w-3/4 rounded-full"
              style={{ background: 'var(--oc-surface-2)' }}
            />
            <div className="h-2 w-1/2 rounded-full" style={{ background: 'var(--oc-orb)' }} />
          </div>
        </div>

        {/* Spring Radial Quick-Add Satellites */}
        <div className="oc-tour-s0-arc absolute bottom-[68px] left-[254px] z-20 flex items-center gap-1.5">
          <span
            className="h-6 px-2.5 rounded-full border inline-flex items-center text-[10px] font-bold"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-section-border)',
              boxShadow: 'var(--oc-shadow)',
            }}
          >
            Desktop
          </span>
          <span className="oc-sky-cta h-6 px-2.5 rounded-full inline-flex items-center text-[10px] font-bold">
            Mobile
          </span>
          <span
            className="h-6 px-2.5 rounded-full border inline-flex items-center text-[10px] font-bold"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-section-border)',
              boxShadow: 'var(--oc-shadow)',
            }}
          >
            Image
          </span>
        </div>

        {/* Bottom Studio Dock */}
        <div
          className="oc-dock absolute bottom-[24px] left-[326px] -translate-x-1/2 z-20 h-[34px] px-2 inline-flex items-center gap-1"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <span
            className="w-6 h-6 rounded-full inline-flex items-center justify-center text-white"
            style={{ background: 'var(--oc-brand)' }}
          >
            <MousePointer2 className="w-3 h-3" />
          </span>
          <span className="w-6 h-6 rounded-full inline-flex items-center justify-center">
            <Hand className="w-3 h-3" />
          </span>
          <span className="w-6 h-6 rounded-full inline-flex items-center justify-center">
            <MessageSquare className="w-3 h-3" />
          </span>
          <span className="w-6 h-6 rounded-full inline-flex items-center justify-center">
            <StickyNote className="w-3 h-3" />
          </span>
          <span className="w-6 h-6 rounded-full inline-flex items-center justify-center">
            <GitBranch className="w-3 h-3" />
          </span>
          <span className="w-px h-3.5 mx-0.5" style={{ background: 'var(--oc-border)' }} />
          <span
            className="w-6 h-6 rounded-full inline-flex items-center justify-center text-[13px] font-bold"
            style={{ background: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }}
          >
            +
          </span>
        </div>

        <DemoCursor className="oc-tour-s0-cursor" />
      </div>
    </div>
  );
}
