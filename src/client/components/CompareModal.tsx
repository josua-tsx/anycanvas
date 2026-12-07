import { X } from 'lucide-react';
import { useState } from 'react';
import { buildArtboardSrcdoc } from '../../shared/html-runtime.js';
import {
  type Artboard,
  type BoardFont,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';

export interface CompareModalProps {
  left: Artboard;
  right: Artboard;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  onClose: () => void;
}

const PRESETS: Array<{ id: ViewportPreset; label: string }> = [
  { id: 'desktop', label: 'Desktop (1280px)' },
  { id: 'tablet', label: 'Tablet (768px)' },
  { id: 'mobile', label: 'Mobile (390px)' },
];

export function CompareModal({
  left,
  right,
  boardTokensCss,
  boardFonts,
  vendorBaseUrl,
  onClose,
}: CompareModalProps) {
  const [preset, setPreset] = useState<ViewportPreset>(left.viewportPreset);
  const lockedWidth = VIEWPORT_WIDTHS[preset];

  return (
    <div
      data-testid="compare-modal"
      className="fixed inset-0 z-50 backdrop-blur-md flex flex-col"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <div
        className="px-4 py-3 border-b flex items-center justify-between"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-semibold">2-Up Compare Mode</h2>
          <div
            className="flex items-center gap-1 rounded-md p-1 border"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            {PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPreset(item.id)}
                className="px-2.5 py-1 rounded text-xs cursor-pointer"
                style={{
                  background: preset === item.id ? 'var(--oc-brand)' : 'transparent',
                  color: preset === item.id ? '#ffffff' : 'var(--oc-text-muted)',
                  fontWeight: preset === item.id ? 500 : 400,
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          aria-label="Close Compare Mode"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs cursor-pointer"
          style={{
            background: 'var(--oc-surface-2)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        >
          <X className="w-4 h-4" />
          Close
        </button>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="flex items-start justify-center gap-8 min-w-max">
          {[left, right].map((artboard) => {
            const badge = [artboard.source.agent, artboard.source.model]
              .filter(Boolean)
              .join(' / ');
            const srcdoc = buildArtboardSrcdoc({
              artboardId: artboard.id,
              html: artboard.html,
              boardTokensCss,
              artboardTokensCss: artboard.tokensCss,
              boardFonts,
              vendorBaseUrl,
            });
            return (
              <div
                key={artboard.id}
                data-testid={`compare-pane-${artboard.id}`}
                className="rounded-lg border overflow-hidden shadow-2xl"
                style={{
                  background: 'var(--oc-surface)',
                  borderColor: 'var(--oc-border-strong)',
                }}
              >
                <div
                  className="px-3 py-2 border-b flex items-center justify-between gap-3"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                  }}
                >
                  <span className="text-xs font-semibold">{artboard.title}</span>
                  {badge && (
                    <span
                      className="rounded border px-1.5 py-0.5 text-[10px] font-mono"
                      style={{
                        background: 'var(--oc-accent-soft)',
                        borderColor: 'var(--oc-accent)',
                        color: 'var(--oc-accent)',
                      }}
                    >
                      {badge}
                    </span>
                  )}
                </div>
                <iframe
                  title={`Compare ${artboard.title}`}
                  data-compare-artboard-id={artboard.id}
                  sandbox="allow-scripts"
                  srcDoc={srcdoc}
                  style={{ width: `${lockedWidth}px`, height: '720px' }}
                  className="block bg-white border-0"
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
