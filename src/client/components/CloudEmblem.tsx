import { useId } from 'react';

export interface CloudEmblemProps {
  size?: number;
  className?: string;
  variant?: 'cloud' | 'tile';
}

/**
 * Open Canvas v5 brand emblem:
 * - `cloud`: Sunlit sky 2-cloud mark for sidebar crest and onboarding.
 * - `tile`: C10 rounded dark-navy tile + sky cloud + sketch strokes + cursor arrow.
 */
export function CloudEmblem({ size = 20, className = '', variant = 'cloud' }: CloudEmblemProps) {
  const gradId = useId();
  const tileGradId = useId();

  if (variant === 'tile') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 128 128"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <defs>
          <linearGradient id={tileGradId} x1="0" y1="0" x2="0.8" y2="1">
            <stop stopColor="var(--oc-c10-tile-top)" />
            <stop offset="1" stopColor="var(--oc-c10-tile-bot)" />
          </linearGradient>
          <linearGradient id={gradId} x1="0" y1="0" x2="0.5" y2="1">
            <stop stopColor="var(--oc-c10-cloud-top)" />
            <stop offset="1" stopColor="var(--oc-c10-cloud-bot)" />
          </linearGradient>
        </defs>
        <rect
          x="1"
          y="1"
          width="126"
          height="126"
          rx="29"
          fill={`url(#${tileGradId})`}
          stroke="var(--oc-c10-tile-stroke)"
          strokeWidth="2"
        />
        <path
          d="M37 91C24 91 15 82 15 69C15 58 22 49 33 47C36 33 48 23 63 23C80 23 93 35 95 51C106 52 114 60 114 71C114 82 105 91 94 91Z"
          fill={`url(#${gradId})`}
        />
        <path
          d="M15 69C15 58 22 49 33 47C36 33 48 23 63 23C80 23 93 35 95 51C86 38 77 34 65 34C51 34 41 43 38 54C27 54 19 60 15 69Z"
          fill="var(--oc-c10-cloud-hi)"
        />
        <path
          d="M39 62H68M39 74H54"
          stroke="var(--oc-c10-ink)"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path
          d="M72 66 111 85 94 91 87 109Z"
          fill="#ffffff"
          stroke="var(--oc-c10-cursor-stroke)"
          strokeWidth="5.5"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="3" y1="5" x2="21" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--oc-sky-bright)" />
          <stop offset="60%" stopColor="var(--oc-sky-blue)" />
          <stop offset="100%" stopColor="var(--oc-brand)" />
        </linearGradient>
      </defs>
      <path
        d="M7.5 18.5h9.25a4.25 4.25 0 0 0 .54-8.47A5.5 5.5 0 0 0 6.72 8.7 3.75 3.75 0 0 0 7.5 18.5Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M8.5 16.5h7.25a2.75 2.75 0 0 0 .35-5.48 3.6 3.6 0 0 0-6.9-.86 2.45 2.45 0 0 0-.7 6.34Z"
        fill="#ffffff"
        fillOpacity="0.28"
      />
    </svg>
  );
}
