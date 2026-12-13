import { useId } from 'react';

export interface CanvasAtmosphereProps {
  rightOffset?: number;
}

/**
 * Exact First-v4 Canvas Atmosphere (A1-light / A2-dark):
 * 1. Subtle top-left photographic sky whisper behind the floating sidebar
 * 2. Corner-anchored top-right & bottom-right sculpted volumetric cumulus SVGs
 *    (never cropped by viewport aspect ratio; alabaster white in Light, moonlit blue in Dark)
 * 3. Subtle 22px dot grid layer on top of the clouds, behind artboards
 */
export function CanvasAtmosphere({ rightOffset = 0 }: CanvasAtmosphereProps) {
  const gradTrId = useId();
  const gradBrId = useId();
  const blurMdId = useId();
  const blurLgId = useId();

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      {/* Top-left photographic sky whisper behind the floating sidebar */}
      <div className="oc-corner-whisper" />

      {/* Top-right sculpted volumetric cumulus cloud (anchored to top-right corner) */}
      <svg
        aria-hidden="true"
        data-testid="canvas-cloud-tr"
        className="oc-cloud-drift absolute top-0 w-[460px] h-[230px] pointer-events-none transition-[right] duration-200"
        viewBox="0 0 460 230"
        style={{
          right: `${rightOffset}px`,
          opacity: 'var(--oc-cloud-svg-alpha)',
        }}
      >
        <defs>
          <linearGradient id={gradTrId} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              style={{
                stopColor: 'var(--oc-cloud-svg-top)',
                stopOpacity: 'var(--oc-cloud-svg-top-op)',
              }}
            />
            <stop
              offset="56%"
              style={{
                stopColor: 'var(--oc-cloud-svg-mid)',
                stopOpacity: 'var(--oc-cloud-svg-mid-op)',
              }}
            />
            <stop
              offset="100%"
              style={{
                stopColor: 'var(--oc-cloud-svg-bot)',
                stopOpacity: 'var(--oc-cloud-svg-bot-op)',
              }}
            />
          </linearGradient>
          <filter id={blurMdId} x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="10" />
          </filter>
        </defs>
        <g filter={`url(#${blurMdId})`} opacity="0.95">
          <circle cx="150" cy="24" r="88" fill={`url(#${gradTrId})`} />
          <circle cx="255" cy="14" r="118" fill={`url(#${gradTrId})`} />
          <circle cx="370" cy="54" r="102" fill={`url(#${gradTrId})`} />
        </g>
      </svg>

      {/* Bottom-right sculpted volumetric cumulus cloud (anchored to bottom-right corner) */}
      <svg
        aria-hidden="true"
        data-testid="canvas-cloud-br"
        className="oc-cloud-drift absolute bottom-0 w-[560px] h-[270px] pointer-events-none transition-[right] duration-200"
        viewBox="0 0 560 270"
        style={{
          right: `${rightOffset}px`,
          opacity: 'var(--oc-cloud-svg-alpha)',
        }}
      >
        <defs>
          <linearGradient id={gradBrId} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              style={{
                stopColor: 'var(--oc-cloud-svg-top)',
                stopOpacity: 'var(--oc-cloud-svg-top-op)',
              }}
            />
            <stop
              offset="46%"
              style={{
                stopColor: 'var(--oc-cloud-svg-mid)',
                stopOpacity: 'var(--oc-cloud-svg-mid-op)',
              }}
            />
            <stop
              offset="100%"
              style={{
                stopColor: 'var(--oc-cloud-svg-bot)',
                stopOpacity: 'var(--oc-cloud-svg-bot-op)',
              }}
            />
          </linearGradient>
          <filter id={blurLgId} x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="18" />
          </filter>
        </defs>
        <g filter={`url(#${blurLgId})`} opacity="0.88">
          <ellipse cx="360" cy="235" rx="250" ry="88" fill={`url(#${gradBrId})`} />
        </g>
        <g filter={`url(#${blurMdId})`} opacity="0.95">
          <circle cx="205" cy="192" r="96" fill={`url(#${gradBrId})`} />
          <circle cx="330" cy="166" r="118" fill={`url(#${gradBrId})`} />
          <circle cx="465" cy="176" r="114" fill={`url(#${gradBrId})`} />
        </g>
      </svg>

      {/* Pure 22px dot grid on top of sculpted clouds, behind artboards */}
      <div className="oc-dots-layer" />
    </div>
  );
}
