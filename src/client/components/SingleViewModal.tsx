import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Maximize2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type { Artboard, BoardFont, ViewportPreset } from '../../shared/types.js';
import { isEditableKeyboardTarget } from '../hooks/useCanvasShortcuts.js';
import {
  buildPreviewEscapeBridgeScript,
  type PreviewBridgeEvent,
} from '../lib/iframe-bridge-preview.js';
import {
  computeSingleViewStageMetrics,
  type LiveWidthMode,
  resolveDefaultLiveWidthMode,
  type SingleViewMode,
} from '../lib/single-view-layout.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { SingleViewLiveChrome } from './SingleViewLiveChrome.js';

export interface SingleViewModalProps {
  artboards: Artboard[];
  activeArtboardId: string;
  boardTokensCss: string;
  boardFonts?: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  readOnly?: boolean;
  onSelectArtboard: (id: string) => void;
  onExportPng?: (artboard: Artboard) => void;
  onClose: () => void;
}

const PRESET_LABELS: Record<ViewportPreset, string> = {
  desktop: 'Desktop',
  tablet: 'Tablet',
  mobile: 'Mobile',
};

export function SingleViewModal({
  artboards,
  activeArtboardId,
  boardTokensCss,
  boardFonts,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  readOnly = false,
  onSelectArtboard,
  onExportPng,
  onClose,
}: SingleViewModalProps) {
  const [viewMode, setViewMode] = useState<SingleViewMode>('fit');
  const [lastFramedMode, setLastFramedMode] = useState<'fit' | '100'>('fit');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 1200, height: 800 });
  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const rawIndex = artboards.findIndex((a) => a.id === activeArtboardId);
  const currentIndex = Math.max(rawIndex, 0);
  const artboard = artboards[currentIndex];
  const [liveWidthMode, setLiveWidthMode] = useState<LiveWidthMode>(() =>
    resolveDefaultLiveWidthMode(artboard?.viewportPreset ?? 'desktop'),
  );

  const activeId = artboard?.id;
  const activePreset = artboard?.viewportPreset;
  useEffect(() => {
    if (activeId && activePreset) {
      setLiveWidthMode(resolveDefaultLiveWidthMode(activePreset));
    }
  }, [activeId, activePreset]);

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
        if (viewMode === 'fullscreen') {
          setViewMode(lastFramedMode);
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
  }, [
    artboards,
    currentIndex,
    exportMenuOpen,
    handleClose,
    lastFramedMode,
    onSelectArtboard,
    viewMode,
  ]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const expectedWin = iframeRef.current?.contentWindow;
      if (!expectedWin || event.source !== expectedWin) {
        return;
      }
      const msg = event.data as Partial<PreviewBridgeEvent> | null;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      if (msg.type === 'oc:preview-escape') {
        if (viewMode === 'fullscreen') {
          setViewMode(lastFramedMode);
        } else {
          handleClose();
        }
        return;
      }
      if (msg.type === 'oc:preview-step' && typeof msg.delta === 'number') {
        const nextIndex = currentIndex + msg.delta;
        const next = artboards[nextIndex];
        if (next) {
          onSelectArtboard(next.id);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [artboards, currentIndex, handleClose, lastFramedMode, onSelectArtboard, viewMode]);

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
      bridgeScript: buildPreviewEscapeBridgeScript(artboard.id),
      previewNavigationGuard: true,
      scrollbarMode: 'thin',
    });
  }, [artboard, boardTokensCss, boardFonts, vendorBaseUrl, assetBaseUrl, cloudCsp]);

  if (!artboard) {
    return null;
  }

  const isFullScreen = viewMode === 'fullscreen';
  const framedZoomMode: 'fit' | '100' = viewMode === '100' ? '100' : 'fit';
  const metrics = computeSingleViewStageMetrics({
    artboardWidth: artboard.width,
    artboardHeight: artboard.height,
    stageWidth: stageSize.width,
    stageHeight: stageSize.height,
    zoomMode: framedZoomMode,
    paddingX: 48,
    paddingY: 48,
  });
  const presetLabel = PRESET_LABELS[artboard.viewportPreset] ?? 'Desktop';

  return (
    <div
      data-testid="single-view-modal"
      className="oc-overlay-surface canvas-grid-bg fixed inset-0 z-50 flex flex-col overflow-hidden"
      style={{ color: 'var(--oc-text)' }}
    >
      {!isFullScreen && <CanvasAtmosphere fullBleedBottomCloud />}

      {/* 2 floating glass top pills: Back + Title | Export menu */}
      {!isFullScreen && (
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

          {/* Pill 2: Single Export menu (hidden in read-only share mode) */}
          {!readOnly && (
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
          )}
        </header>
      )}

      {/* Overflow-safe stage (always mounted so ResizeObserver stays attached) */}
      <div
        ref={stageRef}
        data-testid="single-view-stage"
        className={
          isFullScreen
            ? `relative z-10 flex-1 overflow-y-hidden flex p-0 ${
                liveWidthMode === 'fixed' ? 'overflow-x-auto' : 'overflow-x-hidden'
              }`
            : viewMode === 'fit'
              ? 'relative z-10 flex-1 overflow-hidden flex p-4 sm:p-6'
              : 'relative z-10 flex-1 overflow-y-hidden overflow-x-auto flex p-4 sm:p-6'
        }
      >
        <div
          className={
            isFullScreen
              ? liveWidthMode === 'responsive'
                ? 'w-full h-full relative'
                : 'm-auto shrink-0 h-full relative'
              : 'm-auto shrink-0 rounded-xl overflow-hidden relative'
          }
          style={
            isFullScreen
              ? {
                  width: liveWidthMode === 'responsive' ? '100%' : `${artboard.width}px`,
                  height: '100%',
                }
              : {
                  width: `${metrics.wrapperWidth}px`,
                  height: `${metrics.wrapperHeight}px`,
                  boxShadow:
                    '0 10px 26px rgba(15, 23, 42, 0.14), 0 0 0 1px var(--oc-border-strong)',
                }
          }
        >
          <iframe
            ref={iframeRef}
            title={`Single View ${artboard.title}`}
            data-single-view-artboard-id={artboard.id}
            sandbox="allow-scripts"
            srcDoc={srcdoc}
            style={
              isFullScreen
                ? {
                    width: '100%',
                    height: '100%',
                    backgroundColor: 'transparent',
                    colorScheme: 'dark',
                  }
                : {
                    width: `${metrics.iframeWidth}px`,
                    height: `${metrics.iframeHeight}px`,
                    transform: `scale(${metrics.scale})`,
                    transformOrigin: 'top left',
                    backgroundColor: 'transparent',
                    colorScheme: 'dark',
                  }
            }
            className="block border-0"
          />
        </div>
      </div>

      {isFullScreen && (
        <SingleViewLiveChrome
          artboardWidth={artboard.width}
          liveWidthMode={liveWidthMode}
          currentIndex={currentIndex}
          totalCount={artboards.length}
          onToggleWidthMode={() =>
            setLiveWidthMode((prev) => (prev === 'responsive' ? 'fixed' : 'responsive'))
          }
          onPrev={() => onSelectArtboard(artboards[currentIndex - 1]!.id)}
          onNext={() => onSelectArtboard(artboards[currentIndex + 1]!.id)}
          onExitFullScreen={() => setViewMode(lastFramedMode)}
        />
      )}

      {/* Bottom dock: screen pager | read-only dimensions | Fit/100% | Full Screen */}
      {!isFullScreen && (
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

            <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
            <span
              data-testid="single-view-dimensions"
              className="text-[11px] oc-font-mono tabular-nums px-2 whitespace-nowrap shrink-0"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              {presetLabel} {artboard.width}×{artboard.height}
            </span>

            <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
            <div className="flex items-center gap-0.5 oc-font-mono text-[11px] shrink-0">
              <button
                type="button"
                data-testid="single-view-mode-fit"
                onClick={() => {
                  setLastFramedMode('fit');
                  setViewMode('fit');
                }}
                className="h-7 px-2 sm:px-2.5 rounded-full cursor-pointer whitespace-nowrap font-medium transition-all"
                style={
                  viewMode === 'fit'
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
                data-testid="single-view-mode-100"
                onClick={() => {
                  setLastFramedMode('100');
                  setViewMode('100');
                }}
                className="h-7 px-2 sm:px-2.5 rounded-full cursor-pointer whitespace-nowrap font-medium transition-all"
                style={
                  viewMode === '100'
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

            <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
            <button
              type="button"
              data-testid="single-view-mode-fullscreen"
              onClick={() => setViewMode('fullscreen')}
              className="h-7 px-2 sm:px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] cursor-pointer whitespace-nowrap font-medium transition-all hover:bg-[var(--oc-surface-2)] shrink-0"
              style={{ color: 'var(--oc-text)' }}
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Full Screen</span>
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
