/**
 * Custom animated SVG illustration for the "New board" modal, depicting an
 * empty blueprint grid with a snapping artboard, UI blocks, token swatches,
 * and a live flow connector.
 */
export function NewBoardIllustrationSvg({ className = '' }: { className?: string }) {
  return (
    <div
      className={`oc-replay mx-auto flex items-center justify-center shrink-0 ${className}`.trim()}
    >
      <svg
        width="180"
        height="96"
        viewBox="0 0 180 96"
        fill="none"
        aria-hidden="true"
        className="w-[180px] h-[96px] block"
      >
        <defs>
          <pattern id="oc-newboard-dots" width="10" height="10" patternUnits="userSpaceOnUse">
            <circle cx="5" cy="5" r="0.9" fill="var(--oc-border-strong)" opacity="0.55" />
          </pattern>
        </defs>

        {/* Canvas dot-grid backdrop */}
        <rect
          x="10"
          y="6"
          width="160"
          height="84"
          rx="12"
          fill="var(--oc-surface-2)"
          stroke="var(--oc-border)"
          strokeWidth="1"
        />
        <rect x="14" y="10" width="152" height="76" rx="9" fill="url(#oc-newboard-dots)" />

        {/* Left artboard frame with corner handles */}
        <g className="oc-newboard-frame">
          <rect
            x="28"
            y="18"
            width="68"
            height="60"
            rx="8"
            fill="var(--oc-surface)"
            stroke="var(--oc-brand)"
            strokeWidth="1.5"
          />
          {/* Corner selection handles */}
          <rect
            x="25.5"
            y="15.5"
            width="5"
            height="5"
            rx="1.2"
            fill="var(--oc-surface)"
            stroke="var(--oc-brand)"
            strokeWidth="1.3"
          />
          <rect
            x="93.5"
            y="15.5"
            width="5"
            height="5"
            rx="1.2"
            fill="var(--oc-surface)"
            stroke="var(--oc-brand)"
            strokeWidth="1.3"
          />
          <rect
            x="25.5"
            y="75.5"
            width="5"
            height="5"
            rx="1.2"
            fill="var(--oc-surface)"
            stroke="var(--oc-brand)"
            strokeWidth="1.3"
          />
          <rect
            x="93.5"
            y="75.5"
            width="5"
            height="5"
            rx="1.2"
            fill="var(--oc-surface)"
            stroke="var(--oc-brand)"
            strokeWidth="1.3"
          />

          {/* Header skeleton inside artboard */}
          <rect x="35" y="25" width="30" height="5" rx="2.5" fill="var(--oc-border-strong)" />
          <circle cx="85" cy="27.5" r="3" fill="var(--oc-accent)" opacity="0.65" />

          {/* Two animated layout blocks */}
          <rect
            x="35"
            y="36"
            width="25"
            height="34"
            rx="4"
            fill="var(--oc-soft)"
            stroke="var(--oc-border)"
            strokeWidth="1"
            className="oc-newboard-block-1"
          />
          <g className="oc-newboard-block-2">
            <rect
              x="64"
              y="36"
              width="25"
              height="18"
              rx="4"
              fill="var(--oc-surface-2)"
              stroke="var(--oc-border)"
              strokeWidth="1"
            />
            <rect x="64" y="59" width="25" height="5" rx="2.5" fill="var(--oc-border-strong)" />
            <rect x="64" y="67" width="16" height="3.5" rx="1.75" fill="var(--oc-border)" />
          </g>
        </g>

        {/* Flow connector bezier */}
        <path
          d="M98 46 C 110 46, 108 36, 120 36"
          stroke="var(--oc-brand)"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeDasharray="36"
          className="oc-newboard-flow"
        />

        {/* Right token palette / prompt pill card */}
        <g className="oc-newboard-swatches">
          <rect
            x="120"
            y="22"
            width="36"
            height="52"
            rx="7"
            fill="var(--oc-surface)"
            stroke="var(--oc-border-strong)"
            strokeWidth="1.3"
          />
          <circle cx="131" cy="36" r="4.5" fill="var(--oc-brand)" />
          <circle cx="145" cy="36" r="4.5" fill="var(--oc-accent)" opacity="0.7" />
          <rect x="126" y="47" width="24" height="4" rx="2" fill="var(--oc-border-strong)" />
          <rect x="126" y="55" width="18" height="4" rx="2" fill="var(--oc-border)" />
          <rect
            x="126"
            y="63"
            width="21"
            height="4"
            rx="2"
            fill="var(--oc-soft)"
            stroke="var(--oc-border)"
            strokeWidth="0.8"
          />
        </g>
      </svg>
    </div>
  );
}
