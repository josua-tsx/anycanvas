import { ArrowLeft, Check, ClipboardCopy, Code2, Layers, MousePointerClick } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type { Artboard, Board, BoardFont } from '../../shared/types.js';
import {
  buildIframeBridgeScript,
  type InspectedAssetEntry,
  type InspectedElementPayload,
  postToIframe,
} from '../lib/iframe-bridge.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';
import { HandoffAssetsModal } from './HandoffAssetsModal.js';

export interface DevInspectOverlayProps {
  open: boolean;
  board: Board | null;
  artboards: readonly Artboard[];
  activeArtboardId: string | null;
  onChangeActiveArtboardId: (artboardId: string | null) => void;
  boardFonts: readonly BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  onClose: () => void;
}

function buildCssSnippet(el: InspectedElementPayload): string {
  const lines = [
    `/* ${el.selector} */`,
    `font-family: ${el.styles.fontFamily};`,
    `font-size: ${el.styles.fontSize};`,
    `font-weight: ${el.styles.fontWeight};`,
    `line-height: ${el.styles.lineHeight};`,
  ];
  if (el.styles.letterSpacing && el.styles.letterSpacing !== 'normal') {
    lines.push(`letter-spacing: ${el.styles.letterSpacing};`);
  }
  lines.push(`color: ${el.styles.color};`);
  if (
    el.styles.backgroundColor &&
    el.styles.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
    el.styles.backgroundColor !== 'transparent'
  ) {
    lines.push(`background-color: ${el.styles.backgroundColor};`);
  }
  if (el.styles.padding && el.styles.padding !== '0px') {
    lines.push(`padding: ${el.styles.padding};`);
  }
  if (el.styles.borderRadius && el.styles.borderRadius !== '0px') {
    lines.push(`border-radius: ${el.styles.borderRadius};`);
  }
  lines.push(`width: ${Math.round(el.rect.width)}px;`);
  lines.push(`height: ${Math.round(el.rect.height)}px;`);
  return lines.join('\n');
}

export function DevInspectOverlay({
  open,
  board,
  artboards,
  activeArtboardId,
  onChangeActiveArtboardId,
  boardFonts,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  onClose,
}: DevInspectOverlayProps) {
  const [selectedElement, setSelectedElement] = useState<InspectedElementPayload | null>(null);
  const [showCssBlock, setShowCssBlock] = useState(false);
  const [cssCopied, setCssCopied] = useState(false);
  const [cssFallbackOpen, setCssFallbackOpen] = useState(false);

  const [assetsModalOpen, setAssetsModalOpen] = useState(false);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [assetsList, setAssetsList] = useState<InspectedAssetEntry[]>([]);

  const inspectIframeRef = useRef<HTMLIFrameElement | null>(null);
  const cssFallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const assetRequestIdRef = useRef<string | null>(null);
  const assetTimeoutRef = useRef<number | null>(null);

  const activeArtboard = useMemo(
    () => artboards.find((a) => a.id === activeArtboardId) ?? artboards[0] ?? null,
    [activeArtboardId, artboards],
  );

  const inspectSrcDoc = useMemo(() => {
    if (!activeArtboard) return '';
    return renderArtboardDocument({
      artboard: activeArtboard,
      boardTokensCss: board?.tokensCss ?? '',
      boardFonts: [...boardFonts],
      vendorBaseUrl,
      assetBaseUrl,
      cloudCsp,
      bridgeScript: buildIframeBridgeScript(activeArtboard.id),
      pauseAnimations: true,
    });
  }, [activeArtboard, assetBaseUrl, board?.tokensCss, boardFonts, cloudCsp, vendorBaseUrl]);

  const postInspectMode = useCallback((enabled: boolean) => {
    const win = inspectIframeRef.current?.contentWindow;
    if (!win) return;
    postToIframe(win, { type: 'oc:inspect-mode', enabled });
  }, []);

  useEffect(() => {
    if (!open) {
      setSelectedElement(null);
      setShowCssBlock(false);
      setCssCopied(false);
      setCssFallbackOpen(false);
      setAssetsModalOpen(false);
      setAssetsLoading(false);
      setAssetsList([]);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !assetsModalOpen) {
        e.preventDefault();
        if (selectedElement) {
          setSelectedElement(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [assetsModalOpen, onClose, open, selectedElement]);

  useEffect(() => {
    void activeArtboard?.id;
    if (!open) return;
    setSelectedElement(null);
    setCssFallbackOpen(false);
    setCssCopied(false);
    postInspectMode(true);
  }, [activeArtboard?.id, open, postInspectMode]);

  useEffect(() => {
    void activeArtboard?.id;
    if (!open) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'oc:inspect-element-picked') {
        if (activeArtboard && data.artboardId === activeArtboard.id) {
          setSelectedElement(data.element ?? null);
          setCssCopied(false);
          setCssFallbackOpen(false);
        }
      } else if (data.type === 'oc:inspect-escape') {
        if (activeArtboard && data.artboardId === activeArtboard.id) {
          setSelectedElement((prev) => {
            if (prev) return null;
            onClose();
            return null;
          });
        }
      } else if (data.type === 'oc:inspect-assets-list') {
        if (
          assetRequestIdRef.current &&
          data.requestId &&
          data.requestId !== assetRequestIdRef.current
        ) {
          return;
        }
        if (assetTimeoutRef.current !== null) {
          window.clearTimeout(assetTimeoutRef.current);
          assetTimeoutRef.current = null;
        }
        setAssetsList(Array.isArray(data.assets) ? (data.assets as InspectedAssetEntry[]) : []);
        setAssetsLoading(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeArtboard, onClose, open]);

  if (!open) return null;

  const cssSnippet = selectedElement ? buildCssSnippet(selectedElement) : '';

  const handleOpenAssets = () => {
    setAssetsModalOpen(true);
    setAssetsLoading(true);
    setAssetsList([]);
    const win = inspectIframeRef.current?.contentWindow;
    if (!win) {
      setAssetsLoading(false);
      return;
    }
    const requestId = `assets-${Date.now()}`;
    assetRequestIdRef.current = requestId;
    postToIframe(win, { type: 'oc:inspect-collect-assets', requestId });
    if (assetTimeoutRef.current !== null) {
      window.clearTimeout(assetTimeoutRef.current);
    }
    assetTimeoutRef.current = window.setTimeout(() => {
      setAssetsLoading(false);
    }, 1500);
  };

  const handleCopyCss = async () => {
    if (!cssSnippet) return;
    try {
      await navigator.clipboard.writeText(cssSnippet);
      setCssCopied(true);
      setCssFallbackOpen(false);
      window.setTimeout(() => setCssCopied(false), 1800);
    } catch {
      setCssFallbackOpen(true);
      window.requestAnimationFrame(() => {
        cssFallbackRef.current?.focus();
        cssFallbackRef.current?.select();
      });
    }
  };

  return (
    <div
      data-testid="dev-inspect-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Dev Inspect workspace"
      className="fixed inset-0 z-[70] flex flex-col overflow-hidden"
      style={{ background: 'var(--oc-bg)', color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere />

      {/* Top Navigation Bar */}
      <header
        className="relative z-10 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0"
        style={{
          background: 'var(--oc-glass-bg)',
          borderBottom: '1px solid var(--oc-border)',
          backdropFilter: 'blur(16px)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            data-testid="handoff-back-btn"
            onClick={onClose}
            className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div
            className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0"
            style={{
              background: 'var(--oc-surface)',
              border: '1px solid var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <MousePointerClick className="w-3.5 h-3.5" style={{ color: 'var(--oc-accent)' }} />
            <span>Dev Inspect</span>
          </div>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          {artboards.length > 0 && (
            <select
              data-testid="handoff-screen-select"
              aria-label="Active screen"
              value={activeArtboard?.id ?? ''}
              onChange={(e) => onChangeActiveArtboardId(e.target.value || null)}
              className="h-8 px-2.5 rounded-full text-[12px] font-medium max-w-[160px] sm:max-w-[220px] truncate outline-none"
              style={{
                background: 'var(--oc-surface)',
                border: '1px solid var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              {artboards.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            data-testid="handoff-assets-btn"
            disabled={!activeArtboard}
            onClick={handleOpenAssets}
            className="h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-40"
            style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Assets</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center p-4 overflow-auto">
          {activeArtboard ? (
            <div
              className="m-auto rounded-2xl overflow-hidden shadow-xl shrink-0"
              style={{
                width: Math.min(activeArtboard.width, 960),
                maxWidth: '100%',
                height: Math.min(activeArtboard.height, 720),
                background: '#ffffff',
                border: '1px solid var(--oc-border)',
              }}
            >
              <iframe
                ref={inspectIframeRef}
                data-testid="handoff-inspect-iframe"
                title={`Inspect ${activeArtboard.title}`}
                sandbox="allow-scripts"
                srcDoc={inspectSrcDoc}
                onLoad={() => postInspectMode(true)}
                className="w-full h-full border-0"
              />
            </div>
          ) : (
            <div className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
              Add a screen to inspect elements and assets.
            </div>
          )}
        </div>

        <aside
          data-testid="handoff-inspect-panel"
          className="w-full lg:w-80 xl:w-96 shrink-0 p-4 overflow-y-auto flex flex-col gap-3 max-h-[45vh] lg:max-h-none"
          style={{
            background: 'var(--oc-glass-bg)',
            borderTop: '1px solid var(--oc-border)',
            borderLeft: '1px solid var(--oc-border)',
            backdropFilter: 'blur(16px)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold" style={{ color: 'var(--oc-text)' }}>
              Element Inspector
            </h2>
            {selectedElement && (
              <button
                type="button"
                data-testid="handoff-view-css-btn"
                onClick={() => setShowCssBlock((v) => !v)}
                className="h-7 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                style={{
                  background: showCssBlock ? 'var(--oc-accent-soft)' : 'var(--oc-orb)',
                  color: showCssBlock ? 'var(--oc-accent)' : 'var(--oc-text)',
                }}
              >
                <Code2 className="w-3 h-3" />
                <span>{showCssBlock ? 'Hide CSS' : 'View CSS'}</span>
              </button>
            )}
          </div>

          {!selectedElement ? (
            <div
              data-testid="handoff-inspect-empty"
              className="rounded-2xl p-4 text-[12px] leading-relaxed"
              style={{
                background: 'var(--oc-surface)',
                border: '1px solid var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              Click any element in the preview to inspect its computed typography, colors, spacing,
              and dimensions. Press Escape to clear selection or exit.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div
                className="rounded-2xl p-3 flex flex-col gap-1"
                style={{
                  background: 'var(--oc-surface)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <div
                  data-testid="handoff-inspect-selector"
                  className="oc-font-mono text-[11.5px] font-semibold break-all"
                  style={{ color: 'var(--oc-accent)' }}
                >
                  {selectedElement.selector}
                </div>
                {selectedElement.textSnippet && (
                  <div className="text-[11.5px] truncate" style={{ color: 'var(--oc-text-muted)' }}>
                    “{selectedElement.textSnippet}”
                  </div>
                )}
                <div
                  data-testid="handoff-inspect-dimensions"
                  className="oc-font-mono tabular-nums text-[11px] pt-1"
                  style={{ color: 'var(--oc-text)' }}
                >
                  {Math.round(selectedElement.rect.width)} ×{' '}
                  {Math.round(selectedElement.rect.height)} px
                </div>
              </div>

              <div
                className="rounded-2xl p-3 flex flex-col gap-1.5 text-[11.5px]"
                style={{
                  background: 'var(--oc-surface)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <div className="font-semibold" style={{ color: 'var(--oc-text)' }}>
                  Typography
                </div>
                <div
                  data-testid="handoff-inspect-typography"
                  className="oc-font-mono text-[11px] flex flex-col gap-0.5"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  <span className="truncate">{selectedElement.styles.fontFamily}</span>
                  <span>
                    {selectedElement.styles.fontSize} · weight {selectedElement.styles.fontWeight} ·
                    line-height {selectedElement.styles.lineHeight}
                  </span>
                </div>
              </div>

              <div
                className="rounded-2xl p-3 flex flex-col gap-2 text-[11.5px]"
                style={{
                  background: 'var(--oc-surface)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <div className="font-semibold" style={{ color: 'var(--oc-text)' }}>
                  Colors & Spacing
                </div>
                <div className="flex items-center gap-2">
                  <span
                    data-testid="handoff-inspect-color-swatch"
                    className="w-4 h-4 rounded-md shrink-0"
                    style={{
                      background: selectedElement.styles.color,
                      border: '1px solid var(--oc-border)',
                    }}
                  />
                  <span
                    className="oc-font-mono text-[11px] truncate"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    color: {selectedElement.styles.color}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="w-4 h-4 rounded-md shrink-0"
                    style={{
                      background: selectedElement.styles.backgroundColor,
                      border: '1px solid var(--oc-border)',
                    }}
                  />
                  <span
                    className="oc-font-mono text-[11px] truncate"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    bg: {selectedElement.styles.backgroundColor}
                  </span>
                </div>
                <div className="oc-font-mono text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                  padding: {selectedElement.styles.padding} · radius:{' '}
                  {selectedElement.styles.borderRadius}
                </div>
              </div>

              {showCssBlock && (
                <pre
                  data-testid="handoff-inspect-css-block"
                  className="rounded-2xl p-3 oc-font-mono text-[11px] overflow-x-auto leading-relaxed"
                  style={{
                    background: 'var(--oc-surface)',
                    border: '1px solid var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                >
                  {cssSnippet}
                </pre>
              )}

              <button
                type="button"
                data-testid="handoff-copy-css-btn"
                onClick={() => void handleCopyCss()}
                className="h-9 px-4 rounded-full text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                style={{ background: 'var(--oc-orb)', color: 'var(--oc-text)' }}
              >
                {cssCopied ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <ClipboardCopy className="w-3.5 h-3.5" />
                )}
                <span>{cssCopied ? 'CSS copied' : 'Copy CSS'}</span>
              </button>

              {cssFallbackOpen && (
                <div className="flex flex-col gap-1">
                  <textarea
                    ref={cssFallbackRef}
                    data-testid="handoff-css-fallback-textarea"
                    readOnly
                    value={cssSnippet}
                    rows={5}
                    className="w-full rounded-xl p-2 oc-font-mono text-[11px]"
                    style={{
                      background: 'var(--oc-surface)',
                      border: '1px solid var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                  <span className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Press ⌘C / Ctrl+C to copy.
                  </span>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      <HandoffAssetsModal
        open={assetsModalOpen}
        loading={assetsLoading}
        assets={assetsList}
        artboardTitle={activeArtboard?.title ?? 'Screen'}
        onClose={() => setAssetsModalOpen(false)}
      />
    </div>
  );
}
