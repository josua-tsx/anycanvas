import { AlertTriangle, Columns2, Layers, RefreshCw, SplitSquareHorizontal } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { resolveLoopbackUrl, resolvePublicHttpsPreviewUrl } from '../../shared/live-url.js';
import {
  type Artboard,
  MAX_SCREENSHOT_HEIGHT_PX,
  VIEWPORT_WIDTHS,
  type ViewportPreset,
} from '../../shared/types.js';
import type { BoardLiveCompareMeta } from '../lib/board-meta.js';

export type LiveCompareLayout = 'side-by-side' | 'overlay' | 'swipe';
export type LiveCompareSource = 'iframe' | 'snapshot';

export interface SingleViewLiveCompareProps {
  artboard: Artboard;
  srcdoc: string;
  liveViewportPreset: ViewportPreset;
  zoomMode: 'fit' | '100';
  stageSize: { width: number; height: number };
  liveCompare?: BoardLiveCompareMeta;
  onChangeLiveCompare?: (next: BoardLiveCompareMeta) => void;
  liveLocalhostSnapshotEnabled?: boolean;
}

export function SingleViewLiveCompare({
  artboard,
  srcdoc,
  liveViewportPreset,
  zoomMode,
  stageSize,
  liveCompare,
  onChangeLiveCompare,
  liveLocalhostSnapshotEnabled = true,
}: SingleViewLiveCompareProps) {
  const resolveUrl = liveLocalhostSnapshotEnabled
    ? resolveLoopbackUrl
    : resolvePublicHttpsPreviewUrl;
  const [compareLayout, setCompareLayout] = useState<LiveCompareLayout>('side-by-side');
  const [liveSource, setLiveSource] = useState<LiveCompareSource>('iframe');
  const effectiveLiveSource: LiveCompareSource = liveLocalhostSnapshotEnabled
    ? liveSource
    : 'iframe';
  const [opacity, setOpacity] = useState(50);
  const [splitPct, setSplitPct] = useState(50);
  const [iframeReloadKey, setIframeReloadKey] = useState(0);
  const [snapshotRefreshKey, setSnapshotRefreshKey] = useState(0);

  const savedBaseUrl = liveCompare?.baseUrl ?? '';
  const savedRoute = liveCompare?.routesByArtboardId[artboard.id] ?? '';

  const [draftBaseUrl, setDraftBaseUrl] = useState(savedBaseUrl);
  const [draftRoute, setDraftRoute] = useState(savedRoute);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [activeUrl, setActiveUrl] = useState<string | null>(() => {
    if (!savedBaseUrl.trim()) {
      return null;
    }
    const res = resolveUrl(savedBaseUrl, savedRoute);
    return res.ok ? res.url : null;
  });

  const [snapshotStatus, setSnapshotStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    'idle',
  );
  const [snapshotObjectUrl, setSnapshotObjectUrl] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const snapshotUrlRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const swipeStageRef = useRef<HTMLDivElement | null>(null);
  const swipeDraggingRef = useRef(false);

  // Sync draft inputs & resolved activeUrl when stepping screens or loading persisted boardMeta
  useEffect(() => {
    void artboard.id;
    setDraftBaseUrl(savedBaseUrl);
    setDraftRoute(savedRoute);
    if (!savedBaseUrl.trim()) {
      setActiveUrl(null);
      setUrlError(null);
      return;
    }
    const resolved = resolveUrl(savedBaseUrl, savedRoute);
    if (resolved.ok) {
      setActiveUrl(resolved.url);
      setUrlError(null);
    } else {
      setActiveUrl(null);
      setUrlError(resolved.message);
    }
  }, [artboard.id, savedBaseUrl, savedRoute, resolveUrl]);

  const liveWidth = Math.min(2560, Math.max(240, VIEWPORT_WIDTHS[liveViewportPreset]));
  const liveHeight = Math.min(MAX_SCREENSHOT_HEIGHT_PX, Math.max(240, Math.round(artboard.height)));

  const fitScale =
    compareLayout === 'side-by-side'
      ? Math.min(
          1,
          Math.max(0.2, (stageSize.width - 72) / (liveWidth * 2 + 24)),
          Math.max(0.2, (stageSize.height - 150) / liveHeight),
        )
      : Math.min(
          1,
          Math.max(0.2, (stageSize.width - 48) / liveWidth),
          Math.max(0.2, (stageSize.height - 150) / liveHeight),
        );
  const scale = zoomMode === 'fit' ? fitScale : 1;
  const scaledWidth = Math.round(liveWidth * scale);
  const scaledHeight = Math.round(liveHeight * scale);

  useEffect(() => {
    return () => {
      if (snapshotUrlRef.current) {
        URL.revokeObjectURL(snapshotUrlRef.current);
        snapshotUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    void snapshotRefreshKey;
    if (effectiveLiveSource !== 'snapshot' || !activeUrl) {
      return;
    }

    const controller = new AbortController();
    const reqId = ++requestIdRef.current;
    if (snapshotUrlRef.current) {
      URL.revokeObjectURL(snapshotUrlRef.current);
      snapshotUrlRef.current = null;
    }
    setSnapshotObjectUrl(null);
    setSnapshotStatus('loading');
    setSnapshotError(null);

    void (async () => {
      try {
        const res = await fetch('/api/live-snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: activeUrl,
            width: liveWidth,
            height: liveHeight,
          }),
          signal: controller.signal,
        });

        if (reqId !== requestIdRef.current || controller.signal.aborted) {
          return;
        }

        if (!res.ok) {
          let message = `Snapshot failed (${res.status})`;
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) {
              message = errJson.error;
            }
          } catch {
            // Keep HTTP status fallback
          }
          setSnapshotError(message);
          setSnapshotStatus('error');
          return;
        }

        const blob = await res.blob();
        if (reqId !== requestIdRef.current || controller.signal.aborted) {
          return;
        }

        const nextObjectUrl = URL.createObjectURL(blob);
        if (snapshotUrlRef.current) {
          URL.revokeObjectURL(snapshotUrlRef.current);
        }
        snapshotUrlRef.current = nextObjectUrl;
        setSnapshotObjectUrl(nextObjectUrl);
        setSnapshotStatus('ready');
      } catch (err) {
        if (
          reqId !== requestIdRef.current ||
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        setSnapshotError(err instanceof Error ? err.message : 'Failed to capture live snapshot.');
        setSnapshotStatus('error');
      }
    })();

    return () => {
      controller.abort();
    };
  }, [activeUrl, liveHeight, effectiveLiveSource, liveWidth, snapshotRefreshKey]);

  const handleApplyUrl = (e: FormEvent) => {
    e.preventDefault();
    const resolved = resolveUrl(draftBaseUrl, draftRoute);
    if (!resolved.ok) {
      setUrlError(resolved.message);
      setActiveUrl(null);
      return;
    }

    setUrlError(null);
    setActiveUrl(resolved.url);
    onChangeLiveCompare?.({
      baseUrl: draftBaseUrl.trim(),
      routesByArtboardId: {
        ...(liveCompare?.routesByArtboardId ?? {}),
        [artboard.id]: draftRoute.trim(),
      },
    });
    if (effectiveLiveSource === 'snapshot') {
      setSnapshotRefreshKey((k) => k + 1);
    }
  };

  const updateSplitFromPointer = (clientX: number) => {
    const el = swipeStageRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const pct = Math.round(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)));
    setSplitPct(pct);
  };

  const handleSwipeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      setSplitPct((v) => Math.max(0, v - 5));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      setSplitPct((v) => Math.min(100, v + 5));
    }
  };

  const renderCanvasSurface = () => (
    <div
      data-testid="live-canvas-surface"
      className="relative shrink-0 overflow-hidden rounded-xl shadow-2xl bg-white"
      style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
    >
      <iframe
        title={`Canvas ${artboard.title}`}
        data-testid="live-canvas-iframe"
        data-single-view-artboard-id={artboard.id}
        sandbox="allow-scripts"
        srcDoc={srcdoc}
        style={{
          width: `${liveWidth}px`,
          height: `${liveHeight}px`,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
        className="block bg-white border-0"
      />
    </div>
  );

  const renderLiveSurface = () => {
    if (!activeUrl) {
      return (
        <div
          data-testid="live-unconfigured-panel"
          className="rounded-xl border flex flex-col items-center justify-center p-6 text-center gap-2 shrink-0"
          style={{
            width: `${scaledWidth}px`,
            height: `${scaledHeight}px`,
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          <p className="text-[13px] font-medium" style={{ color: 'var(--oc-text)' }}>
            {liveLocalhostSnapshotEnabled
              ? 'Enter a localhost dev server URL above'
              : 'Enter a public https:// preview URL above'}
          </p>
          <p className="text-[12px] max-w-xs">
            Example:{' '}
            <code>
              {liveLocalhostSnapshotEnabled
                ? 'http://localhost:3000'
                : 'https://staging.example.com'}
            </code>{' '}
            with an optional relative route like <code>/pricing</code>.
          </p>
        </div>
      );
    }

    if (effectiveLiveSource === 'iframe') {
      return (
        <div
          data-testid="live-app-surface"
          className="relative shrink-0 overflow-hidden rounded-xl shadow-2xl bg-white"
          style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
        >
          <iframe
            key={`${artboard.id}-${iframeReloadKey}-${activeUrl}`}
            title={`Live App ${artboard.title}`}
            data-testid="live-app-iframe"
            src={activeUrl}
            style={{
              width: `${liveWidth}px`,
              height: `${liveHeight}px`,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
            className="block bg-white border-0"
          />
        </div>
      );
    }

    if (snapshotStatus === 'loading' && !snapshotObjectUrl) {
      return (
        <div
          data-testid="live-snapshot-loading"
          className="rounded-xl border flex items-center justify-center p-6 shrink-0"
          style={{
            width: `${scaledWidth}px`,
            height: `${scaledHeight}px`,
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text-muted)',
          }}
        >
          <span className="text-[12.5px] font-medium">Capturing localhost snapshot…</span>
        </div>
      );
    }

    if (snapshotStatus === 'error') {
      return (
        <div
          data-testid="live-snapshot-error"
          role="alert"
          className="rounded-xl border flex flex-col items-center justify-center p-6 text-center gap-3 shrink-0"
          style={{
            width: `${scaledWidth}px`,
            height: `${scaledHeight}px`,
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-danger)',
            color: 'var(--oc-text)',
          }}
        >
          <AlertTriangle className="w-5 h-5" style={{ color: 'var(--oc-danger)' }} />
          <p className="text-[13px] font-medium max-w-sm">
            {snapshotError ?? 'Unable to capture live snapshot.'}
          </p>
          <button
            type="button"
            data-testid="live-snapshot-retry-btn"
            onClick={() => setSnapshotRefreshKey((k) => k + 1)}
            className="h-8 px-3.5 rounded-full text-[12px] font-semibold cursor-pointer"
            style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
          >
            Retry
          </button>
        </div>
      );
    }

    return (
      <div
        data-testid="live-snapshot-surface"
        className="relative shrink-0 overflow-hidden rounded-xl shadow-2xl bg-white"
        style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
      >
        {snapshotObjectUrl && (
          <img
            data-testid="live-snapshot-img"
            src={snapshotObjectUrl}
            alt={`Live snapshot of ${activeUrl}`}
            style={{
              width: `${scaledWidth}px`,
              height: `${scaledHeight}px`,
              objectFit: 'cover',
            }}
            className="block select-none"
            draggable={false}
          />
        )}
      </div>
    );
  };

  return (
    <div data-testid="single-view-live-compare" className="flex-1 flex flex-col min-h-0 w-full">
      {/* Compact docked Live Compare toolbar */}
      <div
        data-testid="live-compare-toolbar"
        className="flex-none px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 backdrop-blur-xl"
        style={{ background: 'var(--oc-glass)', borderColor: 'var(--oc-border)' }}
      >
        <form onSubmit={handleApplyUrl} className="flex flex-wrap items-center gap-1.5 min-w-0">
          <input
            type="text"
            data-testid="live-compare-base-url"
            aria-label="Live app base URL"
            placeholder={
              liveLocalhostSnapshotEnabled ? 'http://localhost:3000' : 'https://staging.example.com'
            }
            value={draftBaseUrl}
            onChange={(e) => setDraftBaseUrl(e.target.value)}
            className="h-7 px-2.5 rounded-full border text-[12px] oc-font-mono w-52 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
          <input
            type="text"
            data-testid="live-compare-route"
            aria-label="Screen route"
            placeholder="/route"
            value={draftRoute}
            onChange={(e) => setDraftRoute(e.target.value)}
            className="h-7 px-2.5 rounded-full border text-[12px] oc-font-mono w-32 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          />
          <button
            type="submit"
            data-testid="live-compare-apply"
            className="h-7 px-3 rounded-full text-[12px] font-semibold cursor-pointer whitespace-nowrap"
            style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
          >
            Load
          </button>
          <span
            data-testid="live-viewport-readout"
            className="text-[11px] oc-font-mono px-1.5"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {liveWidth} × {liveHeight}
          </span>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          {/* Layout selector */}
          <div
            className="flex items-center rounded-full p-0.5 border"
            style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-orb)' }}
          >
            {(
              [
                { id: 'side-by-side', label: 'Side-by-Side', icon: Columns2 },
                { id: 'overlay', label: 'Overlay', icon: Layers },
                { id: 'swipe', label: 'Swipe', icon: SplitSquareHorizontal },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = compareLayout === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`live-layout-${item.id}`}
                  onClick={() => setCompareLayout(item.id)}
                  className="h-6 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-all"
                  style={
                    active
                      ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                      : { color: 'var(--oc-text-muted)' }
                  }
                >
                  <Icon className="w-3 h-3" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {compareLayout === 'overlay' && (
            <label className="inline-flex items-center gap-1.5 text-[11px] oc-font-mono">
              <span style={{ color: 'var(--oc-text-muted)' }}>Opacity</span>
              <input
                type="range"
                min={0}
                max={100}
                value={opacity}
                data-testid="live-opacity-slider"
                aria-label="Live overlay opacity"
                onChange={(e) => setOpacity(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span className="w-8 tabular-nums" style={{ color: 'var(--oc-text)' }}>
                {opacity}%
              </span>
            </label>
          )}

          {compareLayout === 'swipe' && (
            <label className="inline-flex items-center gap-1.5 text-[11px] oc-font-mono">
              <span style={{ color: 'var(--oc-text-muted)' }}>Split</span>
              <input
                type="range"
                min={0}
                max={100}
                value={splitPct}
                data-testid="live-split-slider"
                aria-label="Swipe split position"
                onChange={(e) => setSplitPct(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span className="w-8 tabular-nums" style={{ color: 'var(--oc-text)' }}>
                {splitPct}%
              </span>
            </label>
          )}

          {/* Source toggle */}
          <div
            className="flex items-center rounded-full p-0.5 border"
            style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-orb)' }}
          >
            <button
              type="button"
              data-testid="live-source-iframe"
              onClick={() => setLiveSource('iframe')}
              className="h-6 px-2.5 rounded-full text-[11.5px] font-medium cursor-pointer whitespace-nowrap transition-all"
              style={
                effectiveLiveSource === 'iframe'
                  ? {
                      background: 'var(--oc-active-row-bg)',
                      color: 'var(--oc-text)',
                      boxShadow: 'var(--oc-active-row-shadow)',
                      fontWeight: 600,
                    }
                  : { color: 'var(--oc-text-muted)' }
              }
            >
              Live
            </button>
            {liveLocalhostSnapshotEnabled && (
              <button
                type="button"
                data-testid="live-source-snapshot"
                onClick={() => setLiveSource('snapshot')}
                className="h-6 px-2.5 rounded-full text-[11.5px] font-medium cursor-pointer whitespace-nowrap transition-all"
                style={
                  effectiveLiveSource === 'snapshot'
                    ? {
                        background: 'var(--oc-active-row-bg)',
                        color: 'var(--oc-text)',
                        boxShadow: 'var(--oc-active-row-shadow)',
                        fontWeight: 600,
                      }
                    : { color: 'var(--oc-text-muted)' }
                }
              >
                Snapshot
              </button>
            )}
          </div>

          {effectiveLiveSource === 'iframe' ? (
            <button
              type="button"
              data-testid="live-reload-btn"
              disabled={!activeUrl}
              onClick={() => setIframeReloadKey((k) => k + 1)}
              className="h-7 px-2.5 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
              style={{
                background: 'var(--oc-orb)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <RefreshCw className="w-3 h-3" />
              <span>Reload</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="live-refresh-btn"
              disabled={!activeUrl}
              onClick={() => setSnapshotRefreshKey((k) => k + 1)}
              className="h-7 px-2.5 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
              style={{
                background: 'var(--oc-orb)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      {urlError && (
        <div
          data-testid="live-compare-url-error"
          role="alert"
          className="flex-none px-4 py-1.5 border-b text-[12px] font-medium flex items-center gap-2"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-danger)',
            color: 'var(--oc-danger)',
          }}
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{urlError}</span>
        </div>
      )}

      {liveLocalhostSnapshotEnabled &&
        effectiveLiveSource === 'iframe' &&
        activeUrl &&
        !urlError && (
          <div
            data-testid="live-iframe-snapshot-hint"
            className="flex-none px-4 py-1 border-b text-[11px] flex items-center justify-between"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text-muted)',
            }}
          >
            <span>
              Blank frame? Some dev servers block framing (X-Frame-Options) — switch to{' '}
              <button
                type="button"
                onClick={() => setLiveSource('snapshot')}
                className="underline font-medium cursor-pointer"
                style={{ color: 'var(--oc-text)' }}
              >
                Snapshot
              </button>
              .
            </span>
          </div>
        )}

      {/* Overflow-safe stage */}
      <div className="flex-1 overflow-auto flex p-6">
        {compareLayout === 'side-by-side' && (
          <div
            data-testid="live-stage-side-by-side"
            className="m-auto flex items-start gap-6 min-w-max shrink-0"
          >
            <div className="flex flex-col gap-1.5 shrink-0">
              <span
                className="text-[11px] oc-font-mono px-1"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Canvas · {artboard.title}
              </span>
              {renderCanvasSurface()}
            </div>
            <div className="flex flex-col gap-1.5 shrink-0">
              <span
                className="text-[11px] oc-font-mono px-1"
                style={{ color: 'var(--oc-text-muted)' }}
              >
                Live · {effectiveLiveSource === 'iframe' ? 'Iframe' : 'Snapshot'}
              </span>
              {renderLiveSurface()}
            </div>
          </div>
        )}

        {compareLayout === 'overlay' && (
          <div
            data-testid="live-stage-overlay"
            className="m-auto relative shrink-0"
            style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
          >
            {renderCanvasSurface()}
            <div
              data-testid="live-overlay-layer"
              className="absolute inset-0 pointer-events-auto"
              style={{ opacity: opacity / 100 }}
            >
              {renderLiveSurface()}
            </div>
          </div>
        )}

        {compareLayout === 'swipe' && (
          <div
            ref={swipeStageRef}
            data-testid="live-stage-swipe"
            className="m-auto relative shrink-0 select-none"
            style={{ width: `${scaledWidth}px`, height: `${scaledHeight}px` }}
          >
            {renderCanvasSurface()}
            <div
              data-testid="live-swipe-layer"
              className="absolute inset-0"
              style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
            >
              {renderLiveSurface()}
            </div>
            <div
              role="slider"
              tabIndex={0}
              data-testid="live-swipe-handle"
              aria-label="Swipe divider"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={splitPct}
              onKeyDown={handleSwipeKeyDown}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                swipeDraggingRef.current = true;
                updateSplitFromPointer(e.clientX);
              }}
              onPointerMove={(e) => {
                if (swipeDraggingRef.current) {
                  updateSplitFromPointer(e.clientX);
                }
              }}
              onPointerUp={() => {
                swipeDraggingRef.current = false;
              }}
              onPointerCancel={() => {
                swipeDraggingRef.current = false;
              }}
              className="absolute top-0 bottom-0 w-4 -ml-2 cursor-ew-resize flex items-center justify-center z-20 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--oc-brand)]"
              style={{ left: `${splitPct}%` }}
            >
              <span
                className="w-0.5 h-full block"
                style={{ background: 'var(--oc-brand)', boxShadow: '0 0 0 1px rgba(0,0,0,0.25)' }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
