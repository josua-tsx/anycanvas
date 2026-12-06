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
      className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex flex-col"
    >
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-900 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-semibold text-slate-100">2-Up Compare Mode</h2>
          <div className="flex items-center gap-1 rounded-md bg-slate-950 p-1 border border-slate-800">
            {PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPreset(item.id)}
                className={`px-2.5 py-1 rounded text-xs cursor-pointer ${
                  preset === item.id
                    ? 'bg-indigo-600 text-white font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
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
          className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-slate-100 cursor-pointer"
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
                className="rounded-lg border border-slate-700 bg-slate-900 overflow-hidden shadow-2xl"
              >
                <div className="px-3 py-2 bg-slate-800 border-b border-slate-700 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-100">{artboard.title}</span>
                  {badge && (
                    <span className="rounded bg-indigo-500/20 border border-indigo-400/30 px-1.5 py-0.5 text-[10px] text-indigo-200">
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
