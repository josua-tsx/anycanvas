import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import {
  type Artboard,
  type BoardFont,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import { isEditableKeyboardTarget } from '../hooks/useCanvasShortcuts.js';
import type { BoardLiveCompareMeta } from '../lib/board-meta.js';
import { computeThreeUpFitScale, computeThreeUpPaneWidth } from '../lib/single-view-layout.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { SingleViewLiveCompare } from './SingleViewLiveCompare.js';

export interface SingleViewModalProps {
  artboards: Artboard[];
  activeArtboardId: string;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  liveLocalhostSnapshotEnabled?: boolean;
  initialViewMode?: 'single' | 'three-up' | 'live';
  liveCompare?: BoardLiveCompareMeta;
  onChangeLiveCompare?: (next: BoardLiveCompareMeta) => void;
  onSelectArtboard: (id: string) => void;
  onChangeViewport: (artboardId: string, preset: ViewportPreset) => void;
  onExportPng?: (artboard: Artboard) => void;
  onClose: () => void;
}

const PRESETS: Array<{ id: ViewportPreset; label: string; shortLabel: string }> = [
  { id: 'desktop', label: 'Desktop', shortLabel: 'Desk' },
  { id: 'tablet', label: 'Tablet', shortLabel: 'Tab' },
  { id: 'mobile', label: 'Mobile', shortLabel: 'Mob' },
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
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 1200, height: 800 });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const rawIndex = artboards.findIndex((a) => a.id === activeArtboardId);
  const currentIndex = Math.max(rawIndex, 0);
  const artboard = artboards[currentIndex];
  const artboardId = artboard?.id;
  const artboardPreset = artboard?.viewportPreset;
  const [liveViewportPreset, setLiveViewportPreset] = useState<ViewportPreset>(
    artboardPreset ?? 'desktop',
  );

  // Capture and restore focus to trigger element when closing Single View
  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const prev = previousFocusRef.current;
      if (prev?.isConnected) {
        prev.focus();
      }
    };
  }, []);

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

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
    if (!exportMenuOpen) {
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [exportMenuOpen]);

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
        if (exportMenuOpen) {
          setExportMenuOpen(false);
          return;
        }
        handleClose();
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
  }, [artboards, currentIndex, exportMenuOpen, handleClose, onSelectArtboard]);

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

  const fitScale = Math.min(
    1,
    Math.max(0.2, (stageSize.width - 48) / artboard.width),
    Math.max(0.2, (stageSize.height - 56) / artboard.height),
  );
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const threeUpFitScale = computeThreeUpFitScale({
    stageWidth: stageSize.width,
    stageHeight: stageSize.height,
    artboardHeight: artboard.height,
  });
  const threeUpScale = zoomMode === 'fit' ? threeUpFitScale : 1;

  return (
    <div
      data-testid="single-view-modal"
      className="oc-overlay-surface canvas-grid-bg fixed inset-0 z-50 flex flex-col overflow-hidden"
      style={{ color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere fullBleedBottomCloud />

      {/* 3 floating glass top pills (SV01-SV04): Back + Title | Single/3-Up/Live | Export menu */}
      <header
        data-testid="single-view-top-bar"
        className="relative z-20 flex-none px-3 sm:px-4 pt-3 pb-1 flex flex-wrap items-center justify-between gap-2 select-none"
      >
        {/* Pill 1: Back to canvas | Title */}
        <div
          className="oc-glass-pill h-9 sm:h-10 px-1.5 sm:px-2 rounded-full flex items-center gap-1.5 sm:gap-2 min-w-0 max-w-full sm:max-w-[38vw]"
          style={{ color: 'var(--oc-text)' }}
        >
          <button
            type="button"
            data-testid="single-view-back-btn"
            aria-label="Back to canvas"
            onClick={handleClose}
            className="h-7 px-2 sm:px-2.5 rounded-full inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer shrink-0 transition-colors"
            style={{ color: 'var(--oc-text)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Back to canvas</span>
            <span className="sm:hidden">Back</span>
          </button>
          <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
          <h2 className="text-[12.5px] sm:text-[13px] font-semibold truncate pr-1.5">
            {artboard.title}
          </h2>
        </div>

        {/* Pill 2: Single | 3-Up | Live */}
        <div
          className="oc-glass-pill flex items-center rounded-full p-0.5 h-9 sm:h-10 shrink-0"
          role="group"
          aria-label="Single view mode"
        >
          <button
            type="button"
            data-testid="single-view-mode-single"
            onClick={() => setViewMode('single')}
            className="h-8 px-2.5 sm:px-3 text-[12px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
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
            className="h-8 px-2.5 sm:px-3 text-[12px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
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
            className="h-8 px-2.5 sm:px-3 text-[12px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
            style={
              viewMode === 'live'
                ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                : { color: 'var(--oc-text-muted)' }
            }
          >
            Live
          </button>
        </div>

        {/* Pill 3: Single Export menu */}
        <div ref={exportMenuRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="single-view-export-menu-btn"
            aria-expanded={exportMenuOpen}
            aria-haspopup="menu"
            onClick={() => setExportMenuOpen((prev) => !prev)}
            className="oc-glass-pill h-9 sm:h-10 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--oc-text)' }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
            <ChevronDown className="w-3.5 h-3.5 opacity-70" />
          </button>

          {exportMenuOpen && (
            <div
              role="menu"
              data-testid="single-view-export-menu"
              className="oc-glass-pill oc-pop-in absolute right-0 mt-1.5 w-44 rounded-xl p-1.5 shadow-xl flex flex-col gap-0.5 z-30"
              style={{ background: 'var(--oc-surface)', color: 'var(--oc-text)' }}
            >
              {onExportPng && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="single-view-export-png"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onExportPng(artboard);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left text-[12.5px] font-medium inline-flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>PNG image</span>
                </button>
              )}
              <a
                role="menuitem"
                data-testid="single-view-export-html"
                href={`/api/artboards/${encodeURIComponent(artboard.id)}/export.html`}
                download
                onClick={() => setExportMenuOpen(false)}
                className="w-full px-2.5 py-2 rounded-lg text-left text-[12.5px] font-medium inline-flex items-center gap-2 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
                style={{ color: 'var(--oc-text)' }}
              >
                <Download className="w-3.5 h-3.5" />
                <span>HTML file</span>
              </a>
            </div>
          )}
        </div>
      </header>

      {/* Overflow-safe stage */}
      <div
        ref={stageRef}
        className={
          viewMode === 'live'
            ? 'relative z-10 flex-1 overflow-hidden flex flex-col min-h-0'
            : 'relative z-10 flex-1 overflow-auto flex p-4 sm:p-6'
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
                boxShadow: '0 10px 26px rgba(15, 23, 42, 0.14), 0 0 0 1px var(--oc-border-strong)',
              }}
              className="block bg-white border-0 rounded-xl"
            />
          </div>
        ) : (
          <div
            data-testid="single-view-three-up"
            className="m-auto flex items-start gap-6 min-w-max shrink-0"
          >
            {PRESETS.map((preset) => {
              const presetWidth = VIEWPORT_WIDTHS[preset.id];
              const scaledWidth =
                zoomMode === 'fit'
                  ? computeThreeUpPaneWidth(presetWidth, threeUpScale)
                  : Math.round(presetWidth * threeUpScale);
              const scaledHeight = Math.floor(artboard.height * threeUpScale);
              return (
                <div
                  key={preset.id}
                  data-testid={`three-up-pane-${preset.id}`}
                  className="flex flex-col gap-2 shrink-0"
                >
                  <div
                    className="text-[11px] font-mono flex items-center justify-between px-1 min-w-0"
                    style={{ color: 'var(--oc-text-muted)', maxWidth: `${scaledWidth}px` }}
                  >
                    <span className="truncate">
                      {preset.label} · {presetWidth}px
                    </span>
                  </div>
                  <div
                    style={{
                      width: `${scaledWidth}px`,
                      height: `${scaledHeight}px`,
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
                        boxShadow:
                          '0 10px 26px rgba(15, 23, 42, 0.14), 0 0 0 1px var(--oc-border-strong)',
                      }}
                      className="block bg-white border-0 rounded-xl"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom dock: screen pager | Desktop/Tablet/Mobile (hidden in 3-Up) | Fit/100% */}
      <footer
        data-testid="single-view-bottom-dock"
        className="relative z-20 flex-none px-3 sm:px-4 pb-3 pt-1 flex items-center justify-center select-none"
      >
        <div
          className="oc-glass-pill px-1.5 py-1 rounded-full flex flex-wrap items-center justify-center gap-1.5 max-w-full"
          style={{ color: 'var(--oc-text)' }}
        >
          <div className="flex items-center gap-0.5 shrink-0">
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

          {(viewMode === 'single' || viewMode === 'live') && (
            <>
              <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
              <div className="flex items-center gap-0.5 shrink-0">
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
                      className="h-7 px-2 sm:px-2.5 text-[11.5px] font-medium rounded-full cursor-pointer whitespace-nowrap transition-all"
                      style={
                        activePreset === preset.id
                          ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                          : { color: 'var(--oc-text-muted)' }
                      }
                    >
                      <span className="hidden sm:inline">{preset.label}</span>
                      <span className="sm:hidden">{preset.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
          <div className="flex items-center gap-0.5 oc-font-mono text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setZoomMode('fit')}
              className="h-7 px-2 sm:px-2.5 rounded-full cursor-pointer whitespace-nowrap font-medium transition-all"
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
              className="h-7 px-2 sm:px-2.5 rounded-full cursor-pointer whitespace-nowrap font-medium transition-all"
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
        </div>
      </footer>
    </div>
  );
}
