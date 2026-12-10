import { ChevronLeft, ChevronRight, Download, Image as ImageIcon, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import {
  type Artboard,
  type BoardFont,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import { isEditableKeyboardTarget } from '../hooks/useCanvasShortcuts.js';
import type { BoardLiveCompareMeta } from '../lib/board-meta.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { CloudEmblem } from './CloudEmblem.js';
import { SingleViewLiveCompare } from './SingleViewLiveCompare.js';

export interface SingleViewModalProps {
  artboards: Artboard[];
  activeArtboardId: string;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl?: string | null;
  cloudCsp?: boolean;
  liveLocalhostSnapshotEnabled?: boolean;
  initialViewMode?: 'single' | 'three-up' | 'live';
  liveCompare?: BoardLiveCompareMeta;
  onChangeLiveCompare?: (next: BoardLiveCompareMeta) => void;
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
  assetBaseUrl,
  cloudCsp,
  liveLocalhostSnapshotEnabled = true,
  initialViewMode = 'single',
  liveCompare,
  onChangeLiveCompare,
  onSelectArtboard,
  onChangeViewport,
  onExportPng,
  onClose,
}: SingleViewModalProps) {
  const [viewMode, setViewMode] = useState<'single' | 'three-up' | 'live'>(initialViewMode);
  const [zoomMode, setZoomMode] = useState<'fit' | '100'>('fit');
  const [stageSize, setStageSize] = useState({ width: 1200, height: 800 });
  const stageRef = useRef<HTMLDivElement | null>(null);

  const rawIndex = artboards.findIndex((a) => a.id === activeArtboardId);
  const currentIndex = Math.max(rawIndex, 0);
  const artboard = artboards[currentIndex];
  const artboardId = artboard?.id;
  const artboardPreset = artboard?.viewportPreset;
  const [liveViewportPreset, setLiveViewportPreset] = useState<ViewportPreset>(
    artboardPreset ?? 'desktop',
  );

  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);

  useEffect(() => {
    void artboardId;
    if (artboardPreset) {
      setLiveViewportPreset(artboardPreset);
    }
  }, [artboardId, artboardPreset]);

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
        return;
      }
      if (
        isEditableKeyboardTarget(e.target) ||
        (e.target instanceof Element && e.target.closest('[role="slider"]'))
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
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
    return renderArtboardDocument({
      artboard,
      boardTokensCss,
      boardFonts,
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
    });
  }, [artboard, boardTokensCss, boardFonts, vendorBaseUrl, assetBaseUrl, cloudCsp]);

  if (!artboard) {
    return null;
  }

  const badge = [artboard.source.agent, artboard.source.model].filter(Boolean).join(' / ');
  const fitScale = Math.min(
    1,
    Math.max(0.2, (stageSize.width - 48) / artboard.width),
    Math.max(0.2, (stageSize.height - 48) / artboard.height),
  );
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const threeUpFitScale = Math.min(
    1,
    Math.max(0.2, (stageSize.width - 96) / (1280 + 768 + 390)),
    Math.max(0.2, (stageSize.height - 96) / artboard.height),
  );
  const threeUpScale = zoomMode === 'fit' ? threeUpFitScale : 1;

  return (
    <div
      data-testid="single-view-modal"
      className="canvas-grid-bg fixed inset-0 z-50 flex flex-col overflow-hidden"
      style={{ color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere />

      {/* Single docked v4 Liquid Glass top bar */}
      <header
        data-testid="single-view-top-bar"
        className="relative z-10 h-13 px-4 flex-none flex items-center justify-between gap-3 border-b select-none backdrop-blur-xl"
        style={{ background: 'var(--oc-glass-strong)', borderColor: 'var(--oc-border)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="oc-cloud-badge !w-7 !h-7 !rounded-[9px]">
            <CloudEmblem size={15} />
          </span>
          <div
            className="flex items-center gap-0.5 p-0.5 rounded-full border shrink-0"
            style={{ background: 'var(--oc-orb)', borderColor: 'var(--oc-border)' }}
          >
            <button
              type="button"
              aria-label="Previous artboard"
              disabled={currentIndex <= 0}
              onClick={() => onSelectArtboard(artboards[currentIndex - 1]!.id)}
              className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer transition-colors"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span
              className="text-[11px] oc-font-mono tabular-nums px-1.5"
              style={{ color: 'var(--oc-text)' }}
            >
              {currentIndex + 1} / {artboards.length}
            </span>
            <button
              type="button"
              aria-label="Next artboard"
              disabled={currentIndex >= artboards.length - 1}
              onClick={() => onSelectArtboard(artboards[currentIndex + 1]!.id)}
              className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer transition-colors"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
          <h2 className="text-[13px] font-semibold truncate">{artboard.title}</h2>
          {badge && (
            <span
              className="text-[11px] oc-font-mono shrink-0 truncate hidden xl:inline"
              style={{ color: 'var(--oc-text-subtle)' }}
            >
              {badge}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 overflow-x-auto">
          <div
            className="flex items-center rounded-full p-0.5 border"
            style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-orb)' }}
          >
            <button
              type="button"
              data-testid="single-view-mode-single"
              onClick={() => setViewMode('single')}
              className="h-7 px-3 text-[12px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
              style={
                viewMode === 'single'
                  ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                  : { color: 'var(--oc-text-muted)' }
              }
            >
              Single
            </button>
            <button
              type="button"
              data-testid="single-view-mode-three-up"
              onClick={() => setViewMode('three-up')}
              className="h-7 px-3 text-[12px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
              style={
                viewMode === 'three-up'
                  ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                  : { color: 'var(--oc-text-muted)' }
              }
            >
              3-Up
            </button>
            <button
              type="button"
              data-testid="single-view-mode-live"
              onClick={() => setViewMode('live')}
              className="h-7 px-3 text-[12px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
              style={
                viewMode === 'live'
                  ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                  : { color: 'var(--oc-text-muted)' }
              }
            >
              Live
            </button>
          </div>

          {(viewMode === 'single' || viewMode === 'live') && (
            <div
              className="flex items-center rounded-full p-0.5 border"
              style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-orb)' }}
            >
              {PRESETS.map((preset) => {
                const activePreset =
                  viewMode === 'live' ? liveViewportPreset : artboard.viewportPreset;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-label={`${preset.label} viewport for ${artboard.title}`}
                    onClick={() => {
                      if (viewMode === 'live') {
                        setLiveViewportPreset(preset.id);
                      } else {
                        onChangeViewport(artboard.id, preset.id);
                      }
                    }}
                    className="h-7 px-3 text-[12px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
                    style={
                      activePreset === preset.id
                        ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                        : { color: 'var(--oc-text-muted)' }
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          )}

          <div
            className="flex items-center rounded-full p-0.5 border oc-font-mono text-[11px]"
            style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-orb)' }}
          >
            <button
              type="button"
              onClick={() => setZoomMode('fit')}
              className="h-7 px-2.5 rounded-full cursor-pointer whitespace-nowrap font-medium transition-all"
              style={
                zoomMode === 'fit'
                  ? {
                      background: 'var(--oc-active-row-bg)',
                      color: 'var(--oc-text)',
                      boxShadow: 'var(--oc-active-row-shadow)',
                      fontWeight: 600,
                    }
                  : { color: 'var(--oc-text-muted)' }
              }
            >
              Fit
            </button>
            <button
              type="button"
              onClick={() => setZoomMode('100')}
              className="h-7 px-2.5 rounded-full cursor-pointer whitespace-nowrap font-medium transition-all"
              style={
                zoomMode === '100'
                  ? {
                      background: 'var(--oc-active-row-bg)',
                      color: 'var(--oc-text)',
                      boxShadow: 'var(--oc-active-row-shadow)',
                      fontWeight: 600,
                    }
                  : { color: 'var(--oc-text-muted)' }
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
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[12px] font-medium cursor-pointer whitespace-nowrap transition-colors"
              style={{
                background: 'var(--oc-orb)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>PNG</span>
            </button>
          )}

          <a
            href={`/api/artboards/${encodeURIComponent(artboard.id)}/export.html`}
            download
            aria-label={`Download ${artboard.title} HTML`}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[12px] font-medium cursor-pointer whitespace-nowrap transition-colors"
            style={{
              background: 'var(--oc-orb)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export HTML</span>
          </a>

          <button
            type="button"
            aria-label="Close Single View"
            onClick={onClose}
            className="oc-glass-pill h-8 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--oc-text)' }}
          >
            <X className="w-3.5 h-3.5" />
            <span>Close</span>
          </button>
        </div>
      </header>

      {/* Overflow-safe stage */}
      <div
        ref={stageRef}
        className={
          viewMode === 'live'
            ? 'relative z-10 flex-1 overflow-hidden flex flex-col min-h-0'
            : 'relative z-10 flex-1 overflow-auto flex p-6'
        }
      >
        {viewMode === 'live' ? (
          <SingleViewLiveCompare
            artboard={artboard}
            srcdoc={srcdoc}
            liveViewportPreset={liveViewportPreset}
            zoomMode={zoomMode}
            stageSize={stageSize}
            liveLocalhostSnapshotEnabled={liveLocalhostSnapshotEnabled}
            liveCompare={liveCompare}
            onChangeLiveCompare={onChangeLiveCompare}
          />
        ) : viewMode === 'single' ? (
          <div
            className="m-auto shrink-0"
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
        ) : (
          <div
            data-testid="single-view-three-up"
            className="m-auto flex items-start gap-6 min-w-max shrink-0"
          >
            {PRESETS.map((preset) => {
              const presetWidth = VIEWPORT_WIDTHS[preset.id];
              return (
                <div
                  key={preset.id}
                  data-testid={`three-up-pane-${preset.id}`}
                  className="flex flex-col gap-2 shrink-0"
                >
                  <div
                    className="text-[11px] font-mono flex items-center justify-between px-1"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    <span>
                      {preset.label} · {presetWidth}px
                    </span>
                  </div>
                  <div
                    style={{
                      width: `${Math.round(presetWidth * threeUpScale)}px`,
                      height: `${Math.round(artboard.height * threeUpScale)}px`,
                      position: 'relative',
                    }}
                  >
                    <iframe
                      title={`Single View ${artboard.title} ${preset.label}`}
                      data-single-view-artboard-id={artboard.id}
                      data-three-up-viewport={preset.id}
                      sandbox="allow-scripts"
                      srcDoc={srcdoc}
                      style={{
                        width: `${presetWidth}px`,
                        height: `${artboard.height}px`,
                        transform: `scale(${threeUpScale})`,
                        transformOrigin: 'top left',
                      }}
                      className="block bg-white border-0 rounded-xl shadow-2xl"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
