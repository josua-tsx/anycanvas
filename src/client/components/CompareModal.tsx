import { ChevronDown, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import {
  type Artboard,
  type BoardFont,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import type { PresenceState } from '../hooks/useAnimatedPresence.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { CloudEmblem } from './CloudEmblem.js';

export interface CompareModalProps {
  artboards: Artboard[];
  initialArtboardIds: string[];
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  presenceState?: PresenceState;
  onToggleDecided: (artboard: Artboard) => Promise<void>;
  onClose: () => void;
}

const PRESETS: Array<{ id: ViewportPreset; label: string }> = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'mobile', label: 'Mobile' },
];

export function CompareModal({
  artboards,
  initialArtboardIds,
  boardTokensCss,
  boardFonts,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  presenceState = 'open',
  onToggleDecided,
  onClose,
}: CompareModalProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const validIds = new Set(artboards.map((a) => a.id));
    return initialArtboardIds.filter((id) => validIds.has(id)).slice(0, 4);
  });

  const comparedArtboards = useMemo(() => {
    const byId = new Map(artboards.map((a) => [a.id, a]));
    return selectedIds
      .map((id) => byId.get(id))
      .filter((a): a is Artboard => a !== undefined)
      .slice(0, 4);
  }, [artboards, selectedIds]);

  const availableToAdd = useMemo(
    () => artboards.filter((a) => !selectedIds.includes(a.id)),
    [artboards, selectedIds],
  );

  const [preset, setPreset] = useState<ViewportPreset>(
    () => comparedArtboards[0]?.viewportPreset ?? 'desktop',
  );
  const [zoomMode, setZoomMode] = useState<'fit' | '100'>('fit');
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [stageSize, setStageSize] = useState({ width: 1200, height: 800 });
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) {
      return;
    }
    const update = () => {
      setStageSize({
        width: el.clientWidth || 1200,
        height: el.clientHeight || 800,
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const lockedWidth = VIEWPORT_WIDTHS[preset];
  const paneHeight = 720;
  const isMobileRow = preset === 'mobile';
  const count = Math.max(1, comparedArtboards.length);
  const cols = isMobileRow ? count : comparedArtboards.length === 3 ? 3 : 2;
  const rows = isMobileRow ? 1 : comparedArtboards.length === 4 ? 2 : 1;

  const rawFitScale = Math.min(
    1,
    (stageSize.width - 48 - (cols - 1) * 20) / (cols * lockedWidth),
    (stageSize.height - 120 - (rows - 1) * 20 - rows * 44) / (rows * paneHeight),
  );
  const minFitFloor = isMobileRow ? 0.48 : 0.2;
  const fitScale = Math.min(1, Math.max(minFitFloor, rawFitScale));
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const scaledWidth = Math.round(lockedWidth * scale);
  const scaledHeight = Math.round(paneHeight * scale);

  const handleToggleDecide = async (artboard: Artboard) => {
    setDecidingId(artboard.id);
    try {
      await onToggleDecided(artboard);
    } finally {
      setDecidingId((prev) => (prev === artboard.id ? null : prev));
    }
  };

  return (
    <div
      data-testid="compare-modal"
      data-state={presenceState}
      className="oc-overlay-surface canvas-grid-bg fixed inset-0 z-50 flex flex-col overflow-hidden"
      style={{ color: 'var(--oc-text)' }}
    >
      {/* First-v4 Canvas Atmosphere */}
      <CanvasAtmosphere />

      {/* Airy Borderless Header */}
      <div className="relative z-10 px-6 pt-5 pb-2.5 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <CloudEmblem variant="tile" size={36} />
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="oc-font-serif text-[28px] leading-none tracking-[-0.01em]">Compare</h2>
            <span className="text-[12px] shrink-0" style={{ color: 'var(--oc-text-muted)' }}>
              {comparedArtboards.length} screens
            </span>
          </div>

          {comparedArtboards.length < 4 && availableToAdd.length > 0 && (
            <div className="relative inline-flex items-center shrink-0">
              <select
                aria-label="Add screen to compare"
                data-testid="compare-add-select"
                value=""
                onChange={(e) => {
                  const nextId = e.target.value;
                  if (nextId) {
                    setSelectedIds((prev) => {
                      const validIds = new Set(artboards.map((a) => a.id));
                      const active = prev.filter((id) => validIds.has(id));
                      return active.includes(nextId) || active.length >= 4
                        ? active
                        : [...active, nextId];
                    });
                  }
                }}
                className="oc-glass-pill appearance-none rounded-full pl-3.5 pr-8 h-8 w-[188px] text-[12px] font-medium truncate outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] cursor-pointer"
                style={{ color: 'var(--oc-text)' }}
              >
                <option value="">+ Add screen ({4 - selectedIds.length} left)</option>
                {availableToAdd.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="w-3.5 h-3.5 pointer-events-none absolute right-2.5"
                style={{ color: 'var(--oc-text-muted)' }}
              />
            </div>
          )}
        </div>

        <button
          type="button"
          aria-label="Close Compare Mode"
          onClick={onClose}
          className="oc-glass-pill h-9 px-3.5 rounded-full inline-flex items-center gap-2 text-[12px] font-medium cursor-pointer shrink-0"
          style={{ color: 'var(--oc-text)' }}
        >
          <X className="w-3.5 h-3.5" />
          <span>Done</span>
          <kbd className="oc-font-mono text-[10px]" style={{ color: 'var(--oc-text-subtle)' }}>
            Esc
          </kbd>
        </button>
      </div>

      {/* Scrollable Stage */}
      <div ref={stageRef} className="relative z-10 flex-1 overflow-auto px-6 pt-3 pb-24 flex">
        <div
          data-testid="compare-grid"
          className="grid gap-5 m-auto"
          style={{
            gridTemplateColumns: `repeat(${cols}, ${scaledWidth}px)`,
          }}
        >
          {comparedArtboards.map((artboard) => {
            const badge = [artboard.source.agent, artboard.source.model]
              .filter(Boolean)
              .join(' / ');
            const isDecided = artboard.status === 'decided';
            const isCompactHeader = scaledWidth < 260;
            const srcdoc = renderArtboardDocument({
              artboard,
              boardTokensCss,
              boardFonts,
              vendorBaseUrl,
              assetBaseUrl,
              cloudCsp,
              previewNavigationGuard: true,
              scrollbarMode: 'thin',
            });
            return (
              <div
                key={artboard.id}
                data-testid={`compare-pane-${artboard.id}`}
                className="rounded-[24px] overflow-hidden"
                style={{
                  width: `${scaledWidth}px`,
                  background: 'var(--oc-surface)',
                  boxShadow: isDecided
                    ? '0 0 0 2px var(--oc-success), var(--oc-shadow-lg)'
                    : '0 0 0 1px var(--oc-border-strong), var(--oc-shadow-lg)',
                }}
              >
                <div
                  className={`px-3.5 py-2.5 flex ${
                    isCompactHeader ? 'flex-col gap-1.5' : 'items-center justify-between gap-2'
                  }`}
                  style={{
                    background: isDecided ? 'var(--oc-success-bg)' : 'var(--oc-surface)',
                    borderBottom: '1px solid var(--oc-border)',
                  }}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[11.5px] font-semibold truncate">{artboard.title}</span>
                    {!isCompactHeader && badge && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] oc-font-mono shrink-0"
                        style={{
                          background: 'var(--oc-accent-soft)',
                          color: 'var(--oc-accent)',
                        }}
                      >
                        {badge}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid={`compare-decide-${artboard.id}`}
                      disabled={decidingId === artboard.id}
                      onClick={() => void handleToggleDecide(artboard)}
                      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      style={
                        isDecided
                          ? {
                              background: 'var(--oc-success-bg)',
                              borderColor: 'var(--oc-success)',
                              color: 'var(--oc-success)',
                            }
                          : {
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-border)',
                              color: 'var(--oc-text-muted)',
                            }
                      }
                    >
                      <Sparkles className="w-3 h-3 shrink-0" />
                      <span>{isDecided ? 'Decided' : 'Set as Decided'}</span>
                    </button>
                    {comparedArtboards.length > 2 && (
                      <button
                        type="button"
                        data-testid={`compare-remove-${artboard.id}`}
                        aria-label={`Remove ${artboard.title} from compare`}
                        onClick={() => {
                          const validIds = new Set(artboards.map((a) => a.id));
                          setSelectedIds((prev) =>
                            prev.filter((id) => validIds.has(id) && id !== artboard.id),
                          );
                        }}
                        className="p-1 rounded-full cursor-pointer shrink-0"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div
                  data-testid={`compare-iframe-wrap-${artboard.id}`}
                  style={{
                    width: `${scaledWidth}px`,
                    height: `${scaledHeight}px`,
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  <iframe
                    title={`Compare ${artboard.title}`}
                    data-compare-artboard-id={artboard.id}
                    sandbox="allow-scripts"
                    srcDoc={srcdoc}
                    style={{
                      width: `${lockedWidth}px`,
                      height: `${paneHeight}px`,
                      transform: `scale(${scale})`,
                      transformOrigin: 'top left',
                      backgroundColor: 'transparent',
                      colorScheme: 'light',
                    }}
                    className="block border-0"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom-Center Liquid Glass Compare Dock */}
      <div
        data-testid="compare-dock"
        className="oc-dock fixed bottom-[18px] left-1/2 -translate-x-1/2 z-50 h-[46px] px-2 flex items-center gap-1 select-none"
      >
        <div
          role="group"
          aria-label="Compare viewport preset"
          className="flex items-center gap-0.5"
        >
          {PRESETS.map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`compare-preset-${item.id}`}
                onClick={() => setPreset(item.id)}
                className="h-8 px-3 rounded-full text-[12px] font-medium cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--oc-brand)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--oc-text-muted)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <span className="w-px h-4 mx-1" style={{ background: 'var(--oc-border)' }} />

        <div className="flex items-center gap-0.5 oc-font-mono text-[11px]">
          <button
            type="button"
            data-testid="compare-zoom-fit"
            onClick={() => setZoomMode('fit')}
            className="h-8 px-2.5 rounded-full cursor-pointer font-medium"
            style={
              zoomMode === 'fit'
                ? { background: 'var(--oc-pill-active)', color: 'var(--oc-text)' }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            Fit
          </button>
          <button
            type="button"
            data-testid="compare-zoom-100"
            onClick={() => setZoomMode('100')}
            className="h-8 px-2.5 rounded-full cursor-pointer font-medium"
            style={
              zoomMode === '100'
                ? { background: 'var(--oc-pill-active)', color: 'var(--oc-text)' }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            100%
          </button>
        </div>
      </div>
    </div>
  );
}
