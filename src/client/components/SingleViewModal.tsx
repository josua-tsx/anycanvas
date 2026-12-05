import { ChevronLeft, ChevronRight, Download, Image as ImageIcon, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildArtboardSrcdoc } from '../../shared/html-runtime.js';
import type { Artboard, BoardFont, ViewportPreset } from '../../shared/types.js';

export interface SingleViewModalProps {
  artboards: Artboard[];
  activeArtboardId: string;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  onSelectArtboard: (id: string) => void;
  onChangeViewport: (artboardId: string, preset: ViewportPreset) => void;
  onExportPng?: (artboard: Artboard) => void;
  onClose: () => void;
}

const PRESETS: Array<{ id: ViewportPreset; label: string }> = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'mobile', label: 'Mobile' },
];

export function SingleViewModal({
  artboards,
  activeArtboardId,
  boardTokensCss,
  boardFonts,
  vendorBaseUrl,
  onSelectArtboard,
  onChangeViewport,
  onExportPng,
  onClose,
}: SingleViewModalProps) {
  const [zoomMode, setZoomMode] = useState<'fit' | '100'>('fit');
  const [stageSize, setStageSize] = useState({ width: 1200, height: 800 });
  const stageRef = useRef<HTMLDivElement | null>(null);

  const rawIndex = artboards.findIndex((a) => a.id === activeArtboardId);
  const currentIndex = rawIndex >= 0 ? rawIndex : 0;
  const artboard = artboards[currentIndex];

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
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        onSelectArtboard(artboards[currentIndex - 1]!.id);
      } else if (e.key === 'ArrowRight' && currentIndex < artboards.length - 1) {
        e.preventDefault();
        onSelectArtboard(artboards[currentIndex + 1]!.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [artboards, currentIndex, onClose, onSelectArtboard]);

  const srcdoc = useMemo(() => {
    if (!artboard) {
      return '';
    }
    return buildArtboardSrcdoc({
      artboardId: artboard.id,
      html: artboard.html,
      boardTokensCss,
      artboardTokensCss: artboard.tokensCss,
      boardFonts,
      vendorBaseUrl,
    });
  }, [artboard, boardTokensCss, boardFonts, vendorBaseUrl]);

  if (!artboard) {
    return null;
  }

  const badge = [artboard.source.agent, artboard.source.model].filter(Boolean).join(' / ');
  const fitScale = Math.min(
    1,
    Math.max(0.2, (stageSize.width - 64) / artboard.width),
    Math.max(0.2, (stageSize.height - 64) / artboard.height),
  );
  const scale = zoomMode === 'fit' ? fitScale : 1;

  return (
    <div
      data-testid="single-view-modal"
      className="fixed inset-0 z-50 flex flex-col"
      style={{ background: '#0e0c0a', color: 'var(--oc-ink)' }}
    >
      <header
        className="h-12 px-4 flex items-center justify-between gap-4 shrink-0"
        style={{ background: 'var(--oc-panel)', borderBottom: '1px solid var(--oc-hair)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous artboard"
              disabled={currentIndex <= 0}
              onClick={() => onSelectArtboard(artboards[currentIndex - 1]!.id)}
              className="w-7 h-7 rounded flex items-center justify-center border disabled:opacity-35 cursor-pointer"
              style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-[11px] font-mono px-1.5" style={{ color: 'var(--oc-mute)' }}>
              {currentIndex + 1} / {artboards.length}
            </span>
            <button
              type="button"
              aria-label="Next artboard"
              disabled={currentIndex >= artboards.length - 1}
              onClick={() => onSelectArtboard(artboards[currentIndex + 1]!.id)}
              className="w-7 h-7 rounded flex items-center justify-center border disabled:opacity-35 cursor-pointer"
              style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <h2 className="text-sm font-medium truncate">{artboard.title}</h2>
          {badge && (
            <span className="text-xs shrink-0 truncate" style={{ color: 'var(--oc-mute)' }}>
              {badge}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className="flex items-center rounded p-0.5 border"
            style={{ borderColor: 'var(--oc-hair)', background: 'var(--oc-dock)' }}
          >
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                aria-label={`${preset.label} viewport for ${artboard.title}`}
                onClick={() => onChangeViewport(artboard.id, preset.id)}
                className="px-2 py-1 text-xs rounded cursor-pointer"
                style={
                  artboard.viewportPreset === preset.id
                    ? { background: 'var(--oc-brand)', color: '#fff', fontWeight: 500 }
                    : { color: 'var(--oc-mute)' }
                }
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div
            className="flex items-center rounded p-0.5 border font-mono text-[11px]"
            style={{ borderColor: 'var(--oc-hair)', background: 'var(--oc-dock)' }}
          >
            <button
              type="button"
              onClick={() => setZoomMode('fit')}
              className="px-2 py-1 rounded cursor-pointer"
              style={
                zoomMode === 'fit'
                  ? { background: '#2c241e', color: 'var(--oc-ink)' }
                  : { color: 'var(--oc-mute)' }
              }
            >
              Fit
            </button>
            <button
              type="button"
              onClick={() => setZoomMode('100')}
              className="px-2 py-1 rounded cursor-pointer"
              style={
                zoomMode === '100'
                  ? { background: '#2c241e', color: 'var(--oc-ink)' }
                  : { color: 'var(--oc-mute)' }
              }
            >
              100%
            </button>
          </div>

          {onExportPng && (
            <button
              type="button"
              aria-label={`Download ${artboard.title} PNG`}
              onClick={() => onExportPng(artboard)}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs cursor-pointer hover:bg-white/5"
              style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              PNG
            </button>
          )}

          <a
            href={`/api/artboards/${encodeURIComponent(artboard.id)}/export.html`}
            download
            aria-label={`Download ${artboard.title} HTML`}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs cursor-pointer"
            style={{ borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }}
          >
            <Download className="w-3.5 h-3.5" />
            Export HTML
          </a>

          <button
            type="button"
            aria-label="Close Single View"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs cursor-pointer"
            style={{ background: '#2a241f', color: 'var(--oc-ink)' }}
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>
      </header>

      <div ref={stageRef} className="flex-1 overflow-auto flex items-center justify-center p-8">
        <div
          style={{
            width: `${Math.round(artboard.width * scale)}px`,
            height: `${Math.round(artboard.height * scale)}px`,
            position: 'relative',
          }}
        >
          <iframe
            title={`Single View ${artboard.title}`}
            data-single-view-artboard-id={artboard.id}
            sandbox="allow-scripts"
            srcDoc={srcdoc}
            style={{
              width: `${artboard.width}px`,
              height: `${artboard.height}px`,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
            className="block bg-white border-0 rounded-xl shadow-2xl"
          />
        </div>
      </div>
    </div>
  );
}
