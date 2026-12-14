import { useState } from 'react';

export interface AnimatedBoardSketchProps {
  className?: string;
}

/**
 * Shared clickable animated canvas-sketch SVG (drag-frame + handles + pointer tip)
 * used in empty board states.
 */
export function AnimatedBoardSketch({ className = '' }: AnimatedBoardSketchProps) {
  const [sketchKey, setSketchKey] = useState(0);

  return (
    <button
      type="button"
      onClick={() => setSketchKey((k) => k + 1)}
      aria-label="Replay illustration"
      title="Replay illustration"
      className={`oc-replay mx-auto block cursor-pointer ${className}`.trim()}
    >
      <svg
        key={sketchKey}
        className="w-[128px] h-[86px] max-sm:h-[68px] block mx-auto overflow-visible"
        style={{ color: 'var(--oc-accent)' }}
        aria-hidden="true"
        viewBox="0 0 128 86"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <g
          transform="rotate(-12 45 42)"
          stroke="var(--oc-text-subtle)"
          fill="var(--oc-surface)"
          strokeWidth="1.3"
        >
          <rect x="15" y="13" width="60" height="51" rx="6" />
          <path d="M16 24h57M23 32h13m-13 6h10" />
        </g>
        <g className="oc-sketch-pane">
          <rect x="36" y="20" width="72" height="51" rx="2" fill="var(--oc-soft)" />
        </g>
        <g className="oc-sketch-details">
          <path d="M37 31h70M47 40h25m-25 6h18" opacity="0.7" />
          <rect x="47" y="54" width="14" height="6" rx="2" fill="currentColor" stroke="none" />
          <path d="M80 40h18v20H80Z" opacity="0.5" />
          <path d="m81 57 5-6 4 3 3-4 4 5" opacity="0.7" />
        </g>
        <path
          className="oc-sketch-handles"
          d="M33 17h6v6h-6ZM105 17h6v6h-6ZM33 68h6v6h-6Z"
          fill="var(--oc-bg)"
        />
        <path
          className="oc-sketch-pointer"
          d="m101 62 19 10-9 2-3 9Z"
          fill="var(--oc-accent)"
          stroke="var(--oc-bg)"
          strokeWidth="2"
        />
      </svg>
    </button>
  );
}
