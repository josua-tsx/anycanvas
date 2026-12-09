import { useId } from 'react';

export interface CloudEmblemProps {
  size?: number;
  className?: string;
}

/**
 * Sunlit Sky-Blue 2-cloud emblem using semantic `--oc-*` gradient stops.
 */
export function CloudEmblem({ size = 20, className = '' }: CloudEmblemProps) {
  const gradId = useId();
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
