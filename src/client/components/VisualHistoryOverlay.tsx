import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  RotateCcw,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { renderArtboardDocument } from '../../shared/html-runtime.js';
import type {
  Artboard,
  ArtboardVersion,
  Board,
  BoardFont,
  BoardVersionEntry,
} from '../../shared/types.js';
import { CanvasAtmosphere } from './CanvasAtmosphere.js';

export interface VisualHistoryOverlayProps {
  open: boolean;
  board: Board | null;
  artboards: Artboard[];
  boardFonts: BoardFont[];
  vendorBaseUrl: string;
  assetBaseUrl: string | null;
  cloudCsp: boolean;
  activeArtboardId: string | null;
  versions: ArtboardVersion[];
  boardVersionEntries: BoardVersionEntry[];
  loading: boolean;
  errorMessage: string | null;
  selectedIndex: number;
  compareMode: boolean;
  compareSplitPct: number;
  restoreConfirmOpen: boolean;
  restoring: boolean;
  onSelectIndex: (index: number) => void;
  onSelectArtboard: (artboardId: string, versionId?: string) => void;
  onToggleCompare: () => void;
  onChangeCompareSplit: (pct: number) => void;
  onRequestRestore: () => void;
  onCancelRestore: () => void;
  onConfirmRestore: () => Promise<void>;
  onRetry: () => void;
  onClose: () => void;
  readOnly?: boolean;
}

function formatVersionTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function VisualHistoryOverlay({
  open,
  board,
  artboards,
  boardFonts,
  vendorBaseUrl,
  assetBaseUrl,
  cloudCsp,
  activeArtboardId,
  versions,
  boardVersionEntries,
  loading,
  errorMessage,
  selectedIndex,
  compareMode,
  compareSplitPct,
  restoreConfirmOpen,
  restoring,
  onSelectIndex,
  onSelectArtboard,
  onToggleCompare,
  onChangeCompareSplit,
  onRequestRestore,
  onCancelRestore,
  onConfirmRestore,
  onRetry,
  onClose,
  readOnly = false,
}: VisualHistoryOverlayProps) {
  const [jumpMenuOpen, setJumpMenuOpen] = useState(false);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const jumpMenuRef = useRef<HTMLDivElement | null>(null);

  const activeArtboard = useMemo(
    () => artboards.find((a) => a.id === activeArtboardId) ?? artboards[0] ?? null,
    [activeArtboardId, artboards],
  );

  const clampedIndex = Math.max(0, Math.min(selectedIndex, Math.max(0, versions.length - 1)));
  const viewedVersion = versions[clampedIndex] ?? null;
  const currentVersion = versions[versions.length - 1] ?? null;
  const isSingleVersion = versions.length <= 1;
  const isViewingCurrent =
    viewedVersion !== null && currentVersion !== null && viewedVersion.id === currentVersion.id;

  useEffect(() => {
    if (!open) {
      setJumpMenuOpen(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (restoreConfirmOpen) {
          onCancelRestore();
        } else if (jumpMenuOpen) {
          setJumpMenuOpen(false);
        } else if (compareMode) {
          onToggleCompare();
        } else {
          onClose();
        }
        return;
      }
      if (restoreConfirmOpen) return;
      if (e.key === 'ArrowLeft' && clampedIndex > 0) {
        e.preventDefault();
        onSelectIndex(clampedIndex - 1);
      } else if (e.key === 'ArrowRight' && clampedIndex < versions.length - 1) {
        e.preventDefault();
        onSelectIndex(clampedIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    clampedIndex,
    compareMode,
    jumpMenuOpen,
    onCancelRestore,
    onClose,
    onSelectIndex,
    onToggleCompare,
    open,
    restoreConfirmOpen,
    versions.length,
  ]);

  useEffect(() => {
    if (!jumpMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (jumpMenuRef.current && !jumpMenuRef.current.contains(e.target as Node)) {
        setJumpMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [jumpMenuOpen]);

  const srcdocByVersionId = useMemo(() => {
    const map = new Map<string, string>();
    if (!activeArtboard || !board) {
      return map;
    }
    const indices = new Set([
      clampedIndex - 1,
      clampedIndex,
      clampedIndex + 1,
      versions.length - 1,
    ]);
    for (const idx of indices) {
      const v = versions[idx];
      if (!v || map.has(v.id)) continue;
      map.set(
        v.id,
        renderArtboardDocument({
          artboard: { ...activeArtboard, html: v.html },
          boardTokensCss: board.tokensCss,
          boardFonts,
          vendorBaseUrl,
          assetBaseUrl,
          cloudCsp,
        }),
      );
    }
    return map;
  }, [
    activeArtboard,
    assetBaseUrl,
    board,
    boardFonts,
    clampedIndex,
    cloudCsp,
    vendorBaseUrl,
    versions,
  ]);

  if (!open || !board) {
    return null;
  }

  const visibleOffsets = [-2, -1, 0, 1, 2] as const;

  return (
    <div
      data-testid="visual-history-overlay"
      className="canvas-grid-bg fixed inset-0 z-50 flex flex-col overflow-hidden"
      style={{ color: 'var(--oc-text)' }}
    >
      <CanvasAtmosphere />

      {/* Top Bar */}
      <header
        data-testid="visual-history-top-bar"
        className="relative z-20 flex-none px-3 sm:px-4 pt-3 pb-2 flex flex-wrap items-center justify-between gap-2 select-none"
      >
        <div
          className="oc-glass-pill h-9 sm:h-10 px-2 rounded-full flex items-center gap-2 min-w-0"
          style={{ color: 'var(--oc-text)' }}
        >
          <button
            type="button"
            data-testid="visual-history-back-btn"
            onClick={onClose}
            className="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[12px] font-medium cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          <span className="w-px h-4 shrink-0" style={{ background: 'var(--oc-border)' }} />
          <select
            data-testid="visual-history-screen-select"
            aria-label="Select screen or board version"
            value={activeArtboard?.id ?? ''}
            onChange={(e) => {
              const val = e.target.value;
              if (val.includes('::')) {
                const [artId, verId] = val.split('::');
                if (artId) onSelectArtboard(artId, verId);
              } else if (val) {
                onSelectArtboard(val);
              }
            }}
            className="bg-transparent text-[12px] font-semibold outline-none max-w-[180px] sm:max-w-[260px] truncate cursor-pointer"
            style={{ color: 'var(--oc-text)' }}
          >
            <optgroup label="Screens on board">
              {artboards.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </optgroup>
            {boardVersionEntries.length > 0 && (
              <optgroup label="Recent board history">
                {boardVersionEntries.slice(0, 20).map((entry) => (
                  <option key={entry.id} value={`${entry.artboardId}::${entry.id}`}>
                    {entry.artboardTitle} · v{entry.versionNumber}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="visual-history-compare-btn"
            disabled={isSingleVersion}
            onClick={onToggleCompare}
            className="oc-glass-pill h-9 sm:h-10 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium cursor-pointer disabled:opacity-40"
            style={
              compareMode
                ? { background: 'var(--oc-brand)', color: '#ffffff', fontWeight: 600 }
                : { color: 'var(--oc-text)' }
            }
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Compare</span>
          </button>

          {!readOnly && (
            <button
              type="button"
              data-testid="visual-history-restore-btn"
              disabled={isSingleVersion || isViewingCurrent || !viewedVersion || restoring}
              onClick={onRequestRestore}
              className="h-9 sm:h-10 px-3.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-semibold text-white cursor-pointer disabled:opacity-40"
              style={{ background: 'var(--oc-brand)' }}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore this version</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Stage */}
      <div
        data-testid="visual-history-stage"
        onPointerDown={(e) => {
          swipeStartRef.current = { x: e.clientX, y: e.clientY };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore synthetic pointer capture errors
          }
        }}
        onPointerUp={(e) => {
          const start = swipeStartRef.current;
          swipeStartRef.current = null;
          if (!start || compareMode || isSingleVersion) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy)) {
            if (dx > 0 && clampedIndex > 0) {
              onSelectIndex(clampedIndex - 1);
            } else if (dx < 0 && clampedIndex < versions.length - 1) {
              onSelectIndex(clampedIndex + 1);
            }
          }
        }}
        className="relative z-10 flex-1 overflow-hidden flex flex-col items-center justify-center px-4 py-4 select-none touch-pan-y"
      >
        {errorMessage && (
          <div
            data-testid="visual-history-error"
            className="mb-3 rounded-xl border px-3.5 py-2 flex items-center gap-3 text-[12px]"
            style={{
              background: 'var(--oc-danger-bg)',
              borderColor: 'var(--oc-danger)',
              color: 'var(--oc-danger)',
            }}
          >
            <span>{errorMessage}</span>
            <button
              type="button"
              data-testid="visual-history-retry-btn"
              onClick={onRetry}
              className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-white cursor-pointer"
              style={{ background: 'var(--oc-brand)' }}
            >
              Retry
            </button>
          </div>
        )}

        {loading && versions.length === 0 ? (
          <div className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
            Loading version history…
          </div>
        ) : !activeArtboard || !viewedVersion ? (
          <div className="text-[13px]" style={{ color: 'var(--oc-text-muted)' }}>
            No versions recorded for this screen.
          </div>
        ) : compareMode && currentVersion ? (
          <div
            data-testid="visual-history-compare-view"
            className="w-full max-w-4xl flex-1 min-h-0 flex flex-col items-center justify-center gap-3"
          >
            <div className="flex items-center justify-between w-full max-w-[680px] text-[11.5px] font-semibold px-1">
              <span>
                Viewed: v{viewedVersion.versionNumber} ({formatVersionTime(viewedVersion.createdAt)}
                )
              </span>
              <span>Current: v{currentVersion.versionNumber}</span>
            </div>
            <div
              className="relative rounded-xl overflow-hidden border shadow-2xl bg-white"
              style={{
                width: 'min(680px, 90vw)',
                height: 'min(480px, 60vh)',
                borderColor: 'var(--oc-border-strong)',
              }}
            >
              <iframe
                title={`Current v${currentVersion.versionNumber}`}
                sandbox="allow-scripts"
                srcDoc={srcdocByVersionId.get(currentVersion.id) ?? ''}
                className="absolute inset-0 w-full h-full border-0 bg-white"
              />
              <div
                className="absolute inset-0 overflow-hidden"
                style={{ clipPath: `inset(0 ${100 - compareSplitPct}% 0 0)` }}
              >
                <iframe
                  title={`Viewed v${viewedVersion.versionNumber}`}
                  sandbox="allow-scripts"
                  srcDoc={srcdocByVersionId.get(viewedVersion.id) ?? ''}
                  className="absolute inset-0 w-full h-full border-0 bg-white"
                />
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 w-0.5"
                style={{ left: `${compareSplitPct}%`, background: 'var(--oc-brand)' }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={compareSplitPct}
              aria-label="Compare split percentage"
              data-testid="visual-history-compare-scrubber"
              onChange={(e) => onChangeCompareSplit(Number(e.target.value))}
              className="w-full max-w-[420px] cursor-pointer"
              style={{ accentColor: 'var(--oc-brand)' }}
            />
          </div>
        ) : (
          <div
            data-testid="visual-history-coverflow"
            className="relative w-full max-w-5xl flex-1 min-h-0 flex items-center justify-center"
          >
            {visibleOffsets.map((offset) => {
              const idx = clampedIndex + offset;
              const v = versions[idx];
              if (!v) return null;
              const isCenter = offset === 0;
              const isLiveIframe = Math.abs(offset) <= 1;
              const absOffset = Math.abs(offset);
              const tx = offset * 210;
              const cardScale = isCenter ? 1 : absOffset === 1 ? 0.82 : 0.68;
              const opacity = isCenter ? 1 : absOffset === 1 ? 0.72 : 0.42;
              const zIndex = 10 - absOffset;

              return (
                <div
                  key={v.id}
                  data-testid={
                    isCenter ? 'visual-history-active-card' : `visual-history-card-offset-${offset}`
                  }
                  onClick={() => {
                    if (!isCenter) onSelectIndex(idx);
                  }}
                  className="absolute rounded-xl border overflow-hidden shadow-2xl transition-all duration-200 flex flex-col"
                  style={{
                    width: 'min(480px, 82vw)',
                    height: 'min(520px, 64vh)',
                    transform: `translateX(${tx}px) scale(${cardScale})`,
                    opacity,
                    zIndex,
                    background: 'var(--oc-surface)',
                    borderColor: isCenter ? 'var(--oc-accent)' : 'var(--oc-border)',
                    cursor: isCenter ? 'default' : 'pointer',
                  }}
                >
                  <div
                    className="px-3 py-1.5 text-[11px] flex items-center justify-between gap-2 shrink-0 border-b"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                    }}
                  >
                    <span className="oc-font-mono font-semibold">
                      v{v.versionNumber}
                      {v.note ? ` · ${v.note}` : ''}
                    </span>
                    <span style={{ color: 'var(--oc-text-muted)' }}>
                      {idx === versions.length - 1 ? 'Current' : formatVersionTime(v.createdAt)}
                    </span>
                  </div>
                  <div className="relative flex-1 min-h-0 bg-white overflow-hidden">
                    {isLiveIframe ? (
                      <iframe
                        title={`${activeArtboard.title} v${v.versionNumber}`}
                        sandbox="allow-scripts"
                        srcDoc={srcdocByVersionId.get(v.id) ?? ''}
                        className="w-full h-full border-0 pointer-events-none"
                      />
                    ) : (
                      <div
                        className="w-full h-full flex items-center justify-center p-4 text-center text-[12px]"
                        style={{
                          background: 'var(--oc-surface-2)',
                          color: 'var(--oc-text-muted)',
                        }}
                      >
                        v{v.versionNumber} · {formatVersionTime(v.createdAt)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Timestamp Pill */}
      <footer className="relative z-20 flex-none px-4 pb-3 pt-1 flex items-center justify-center select-none">
        <div
          ref={jumpMenuRef}
          data-testid="visual-history-bottom-pill"
          className="relative oc-glass-pill px-1.5 py-1 rounded-full flex items-center gap-1 max-w-full"
          style={{ color: 'var(--oc-text)' }}
        >
          <button
            type="button"
            data-testid="visual-history-prev-btn"
            aria-label="Previous version"
            disabled={isSingleVersion || clampedIndex <= 0}
            onClick={() => onSelectIndex(clampedIndex - 1)}
            className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            data-testid="visual-history-jump-btn"
            onClick={() => setJumpMenuOpen((o) => !o)}
            className="h-7 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-medium cursor-pointer whitespace-nowrap"
          >
            <span>
              {viewedVersion ? formatVersionTime(viewedVersion.createdAt) : '—'} ·{' '}
              <span className="oc-font-mono tabular-nums">
                {versions.length > 0 ? clampedIndex + 1 : 0} of {versions.length}
              </span>
            </span>
            <ChevronDown className="w-3.5 h-3.5 opacity-70" />
          </button>

          <button
            type="button"
            data-testid="visual-history-next-btn"
            aria-label="Next version"
            disabled={isSingleVersion || clampedIndex >= versions.length - 1}
            onClick={() => onSelectIndex(clampedIndex + 1)}
            className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {jumpMenuOpen && versions.length > 0 && (
            <div
              data-testid="visual-history-jump-menu"
              className="oc-glass-pill absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-64 max-h-56 overflow-y-auto rounded-xl p-1.5 shadow-xl flex flex-col gap-0.5 z-30"
              style={{ background: 'var(--oc-surface)', color: 'var(--oc-text)' }}
            >
              {[...versions].reverse().map((v) => {
                const idx = versions.findIndex((item) => item.id === v.id);
                const active = idx === clampedIndex;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      onSelectIndex(idx);
                      setJumpMenuOpen(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11.5px] flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--oc-surface-2)]"
                    style={
                      active ? { background: 'var(--oc-surface-2)', fontWeight: 600 } : undefined
                    }
                  >
                    <span className="oc-font-mono">
                      v{v.versionNumber}
                      {v.note ? ` · ${v.note}` : ''}
                    </span>
                    <span className="text-[10.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                      {idx === versions.length - 1 ? 'Current' : formatVersionTime(v.createdAt)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </footer>

      {/* Centered Restore Confirmation Dialog */}
      {restoreConfirmOpen && viewedVersion && (
        <div
          data-testid="visual-history-restore-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Restore version confirmation"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0, 0, 0, 0.45)' }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border p-5 shadow-2xl space-y-3"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <h3 className="text-[14px] font-semibold">Restore v{viewedVersion.versionNumber}?</h3>
            <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
              This creates a new version snapshot of {activeArtboard?.title} from v
              {viewedVersion.versionNumber} and records an Undo step.
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                data-testid="visual-history-restore-cancel"
                disabled={restoring}
                onClick={onCancelRestore}
                className="h-8 px-3 rounded-lg border text-[12px] font-medium cursor-pointer"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="visual-history-restore-confirm"
                disabled={restoring}
                onClick={() => void onConfirmRestore()}
                className="h-8 px-3.5 rounded-lg text-[12px] font-semibold text-white cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--oc-brand)' }}
              >
                {restoring ? 'Restoring…' : 'Restore version'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
