import { useState } from 'react';

export interface EmptyWorkspaceGallerySvgProps {
  className?: string;
}

/**
 * Custom animated workspace-gallery SVG showing three composing artboard
 * cards, a floating `+` badge, and a cursor pointer for the empty `/boards` view.
 */
export function EmptyWorkspaceGallerySvg({ className = '' }: EmptyWorkspaceGallerySvgProps) {
  const [replayKey, setReplayKey] = useState(0);

  return (
    <button
      type="button"
      onClick={() => setReplayKey((k) => k + 1)}
      aria-label="Replay empty workspace illustration"
      title="Replay illustration"
      className={`oc-replay mx-auto block cursor-pointer ${className}`.trim()}
    >
      <svg
        key={replayKey}
        width="320"
        height="200"
        viewBox="0 0 256 160"
        fill="none"
        aria-hidden="true"
        className="w-[320px] h-[200px] max-sm:w-[240px] max-sm:h-[150px] block mx-auto overflow-visible"
      >
        {/* Subtle sky aura behind the board stack */}
        <ellipse cx="128" cy="86" rx="102" ry="52" fill="var(--oc-soft)" opacity="0.7" />

        {/* Back-left tilted board card */}
        <g className="oc-empty-card-left">
          <g transform="rotate(-9 62 84)">
            <rect
              x="22"
              y="38"
              width="82"
              height="94"
              rx="11"
              fill="var(--oc-surface)"
              stroke="var(--oc-border-strong)"
              strokeWidth="1.5"
            />
            <rect
              x="30"
              y="47"
              width="66"
              height="38"
              rx="6"
              fill="var(--oc-surface-2)"
              stroke="var(--oc-border)"
              strokeWidth="1"
            />
            <path
              d="M38 64h26M38 72h18"
              stroke="var(--oc-accent)"
              strokeWidth="2.5"
              strokeLinecap="round"
              opacity="0.7"
            />
            <rect x="30" y="95" width="38" height="6" rx="3" fill="var(--oc-border-strong)" />
            <rect x="30" y="106" width="52" height="5" rx="2.5" fill="var(--oc-border)" />
            <rect x="30" y="116" width="28" height="5" rx="2.5" fill="var(--oc-border)" />
          </g>
        </g>

        {/* Back-right tilted mobile/screen board card */}
        <g className="oc-empty-card-right">
          <g transform="rotate(9 192 84)">
            <rect
              x="152"
              y="36"
              width="78"
              height="96"
              rx="11"
              fill="var(--oc-surface)"
              stroke="var(--oc-border-strong)"
              strokeWidth="1.5"
            />
            <rect
              x="160"
              y="45"
              width="62"
              height="44"
              rx="6"
              fill="var(--oc-soft)"
              stroke="var(--oc-border)"
              strokeWidth="1"
            />
            <path
              d="M168 78c6-10 13-14 20-8s12 2 18-7l8 15Z"
              fill="var(--oc-accent)"
              opacity="0.28"
            />
            <circle cx="204" cy="57" r="5" fill="var(--oc-accent)" opacity="0.55" />
            <rect x="160" y="98" width="44" height="6" rx="3" fill="var(--oc-border-strong)" />
            <rect x="160" y="109" width="54" height="5" rx="2.5" fill="var(--oc-border)" />
            <rect
              x="160"
              y="119"
              width="24"
              height="6"
              rx="3"
              fill="var(--oc-accent)"
              opacity="0.4"
            />
          </g>
        </g>

        {/* Center hero board card */}
        <g className="oc-empty-card-center">
          <rect
            x="73"
            y="22"
            width="110"
            height="118"
            rx="14"
            fill="var(--oc-surface)"
            stroke="var(--oc-accent)"
            strokeWidth="1.75"
          />
          <rect
            x="83"
            y="32"
            width="90"
            height="58"
            rx="8"
            fill="var(--oc-soft)"
            stroke="var(--oc-border)"
            strokeWidth="1"
          />
          {/* Mini artboard frames inside the hero board */}
          <rect
            x="90"
            y="40"
            width="36"
            height="42"
            rx="5"
            fill="var(--oc-surface)"
            stroke="var(--oc-border-strong)"
            strokeWidth="1.2"
          />
          <path
            d="M96 49h16M96 56h22M96 62h14"
            stroke="var(--oc-text-subtle)"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.6"
          />
          <rect x="96" y="70" width="16" height="5" rx="2.5" fill="var(--oc-accent)" />
          <rect
            x="132"
            y="40"
            width="34"
            height="42"
            rx="5"
            fill="var(--oc-surface)"
            stroke="var(--oc-border-strong)"
            strokeWidth="1.2"
          />
          <path
            d="M138 66c3.5-7 8-9 12-4 3 4 6.5 1 10-5v17h-22Z"
            fill="var(--oc-accent)"
            opacity="0.32"
          />
          <circle cx="155" cy="50" r="3.5" fill="var(--oc-accent)" opacity="0.7" />

          {/* Board footer skeleton lines */}
          <rect
            x="85"
            y="102"
            width="54"
            height="7"
            rx="3.5"
            fill="var(--oc-text-subtle)"
            opacity="0.5"
          />
          <rect
            x="85"
            y="115"
            width="78"
            height="5.5"
            rx="2.75"
            fill="var(--oc-border-strong)"
            opacity="0.85"
          />
          <rect x="85" y="125" width="42" height="5" rx="2.5" fill="var(--oc-border)" />
        </g>

        {/* Floating Sky-Blue + Action Badge */}
        <g className="oc-empty-badge">
          <circle
            cx="178"
            cy="28"
            r="14"
            fill="var(--oc-accent)"
            stroke="var(--oc-bg)"
            strokeWidth="2.5"
          />
          <path
            d="M178 22.5v11M172.5 28h11"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </g>

        {/* Animated Cursor Tip */}
        <path
          className="oc-empty-cursor"
          d="m162 114 21 11-10 2.5-3.5 9.5Z"
          fill="var(--oc-accent)"
          stroke="var(--oc-bg)"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
