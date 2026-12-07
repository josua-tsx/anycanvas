import { Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildArtboardSrcdoc } from '../../shared/html-runtime.js';
import {
  type Artboard,
  type BoardFont,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';

export interface CompareModalProps {
  artboards: Artboard[];
  initialArtboardIds: string[];
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  decidedArtboardId: string | null;
  vendorBaseUrl: string;
  onToggleDecided: (artboard: Artboard) => Promise<void>;
  onClose: () => void;
}

const PRESETS: Array<{ id: ViewportPreset; label: string }> = [
  { id: 'desktop', label: 'Desktop (1280px)' },
  { id: 'tablet', label: 'Tablet (768px)' },
  { id: 'mobile', label: 'Mobile (390px)' },
];

export function CompareModal({
  artboards,
  initialArtboardIds,
  boardTokensCss,
  boardFonts,
  decidedArtboardId,
  vendorBaseUrl,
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
  const cols = comparedArtboards.length === 3 ? 3 : 2;
  const rows = comparedArtboards.length === 4 ? 2 : 1;
  const fitScale = Math.min(
    1,
    Math.max(0.2, (stageSize.width - 48 - (cols - 1) * 24) / (cols * lockedWidth)),
    Math.max(0.2, (stageSize.height - 48 - (rows - 1) * 24 - rows * 44) / (rows * paneHeight)),
  );
  const scale = zoomMode === 'fit' ? fitScale : 1;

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
      className="fixed inset-0 z-50 backdrop-blur-md flex flex-col"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <div
        className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3"
        style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-semibold">{comparedArtboards.length}-Up Compare Mode</h2>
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

          <div
            className="flex items-center rounded-md p-0.5 border font-mono text-[11px]"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            <button
              type="button"
              data-testid="compare-zoom-fit"
              onClick={() => setZoomMode('fit')}
              className="px-2 py-1 rounded cursor-pointer"
              style={
                zoomMode === 'fit'
                  ? { background: 'var(--oc-text)', color: 'var(--oc-bg)', fontWeight: 600 }
                  : { color: 'var(--oc-text-muted)' }
              }
            >
              Fit
            </button>
            <button
              type="button"
              data-testid="compare-zoom-100"
              onClick={() => setZoomMode('100')}
              className="px-2 py-1 rounded cursor-pointer"
              style={
                zoomMode === '100'
                  ? { background: 'var(--oc-text)', color: 'var(--oc-bg)', fontWeight: 600 }
                  : { color: 'var(--oc-text-muted)' }
              }
            >
              100%
            </button>
          </div>

          {comparedArtboards.length < 4 && availableToAdd.length > 0 && (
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
              className="rounded-md border px-2.5 py-1.5 text-xs focus:outline-none cursor-pointer"
              style={{
                background: 'var(--oc-bg)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <option value="">+ Add screen ({4 - selectedIds.length} left)</option>
              {availableToAdd.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          )}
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

      <div ref={stageRef} className="flex-1 overflow-auto p-6">
        <div
          data-testid="compare-grid"
          className={`grid gap-6 mx-auto w-fit ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}
        >
          {comparedArtboards.map((artboard) => {
            const badge = [artboard.source.agent, artboard.source.model]
              .filter(Boolean)
              .join(' / ');
            const isDecided = decidedArtboardId === artboard.id;
            const srcdoc = buildArtboardSrcdoc({
              artboardId: artboard.id,
              html: artboard.html,
              boardTokensCss,
              artboardTokensCss: artboard.tokensCss,
              tweakControls: artboard.tweakControls,
              boardFonts,
              vendorBaseUrl,
            });
            return (
              <div
                key={artboard.id}
                data-testid={`compare-pane-${artboard.id}`}
                className="rounded-lg border overflow-hidden shadow-2xl w-fit"
                style={{
                  background: 'var(--oc-surface)',
                  borderColor: isDecided ? 'var(--oc-success)' : 'var(--oc-border-strong)',
                }}
              >
                <div
                  className="px-3 py-2 border-b flex items-center justify-between gap-2"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-semibold truncate">{artboard.title}</span>
                    {badge && (
                      <span
                        className="rounded border px-1.5 py-0.5 text-[10px] font-mono shrink-0"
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
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid={`compare-decide-${artboard.id}`}
                      disabled={decidingId === artboard.id}
                      onClick={() => void handleToggleDecide(artboard)}
                      className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-50"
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
                      <Sparkles className="w-3 h-3" />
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
                        className="p-1 rounded hover:bg-white/10 cursor-pointer"
                        style={{ color: 'var(--oc-text-muted)' }}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div
                  style={{
                    width: `${Math.round(lockedWidth * scale)}px`,
                    height: `${Math.round(paneHeight * scale)}px`,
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
                    }}
                    className="block bg-white border-0"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
