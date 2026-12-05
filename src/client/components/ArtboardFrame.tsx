import { AlertTriangle, Check, History, RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, type PointerEvent } from 'react';
import { buildArtboardSrcdoc } from '../../shared/html-runtime.js';
import type { Artboard, Comment, ViewportPreset } from '../../shared/types.js';
import { buildIframeBridgeScript, type ResolvedPinPosition } from '../lib/iframe-bridge.js';

export interface ArtboardFrameProps {
  artboard: Artboard;
  boardTokensCss: string;
  vendorBaseUrl: string;
  isVirtualized: boolean;
  isInteracting: boolean;
  isSelectedForCompare: boolean;
  openComments: Comment[];
  pinPositions: ResolvedPinPosition[];
  runtimeError?: string;
  registerIframe: (artboardId: string, el: HTMLIFrameElement | null) => void;
  onStartDrag: (artboard: Artboard, event: PointerEvent<HTMLDivElement>) => void;
  onChangeViewport: (artboardId: string, preset: ViewportPreset) => void;
  onToggleCompare: (artboardId: string) => void;
  onOpenHistory: (artboard: Artboard) => void;
  onRevertPrevious: (artboard: Artboard) => void;
  onDelete: (artboardId: string) => void;
  onSelectPin?: (comment: Comment) => void;
}

const PRESETS: Array<{ id: ViewportPreset; label: string }> = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'tablet', label: 'Tablet' },
  { id: 'mobile', label: 'Mobile' },
];

export function ArtboardFrame({
  artboard,
  boardTokensCss,
  vendorBaseUrl,
  isVirtualized,
  isInteracting,
  isSelectedForCompare,
  openComments,
  pinPositions,
  runtimeError,
  registerIframe,
  onStartDrag,
  onChangeViewport,
  onToggleCompare,
  onOpenHistory,
  onRevertPrevious,
  onDelete,
  onSelectPin,
}: ArtboardFrameProps) {
  const pinPosMap = useMemo(
    () => new Map(pinPositions.map((p) => [p.id, p])),
    [pinPositions],
  );
  const srcdoc = useMemo(() => {
    if (isVirtualized) {
      return '';
    }
    return buildArtboardSrcdoc({
      artboardId: artboard.id,
      html: artboard.html,
      boardTokensCss,
      artboardTokensCss: artboard.tokensCss,
      vendorBaseUrl,
      bridgeScript: buildIframeBridgeScript(artboard.id),
    });
  }, [
    isVirtualized,
    artboard.id,
    artboard.html,
    artboard.tokensCss,
    boardTokensCss,
    vendorBaseUrl,
  ]);

  const badgeText = [artboard.source.agent, artboard.source.model].filter(Boolean).join(' / ');

  return (
    <div
      data-testid={`artboard-frame-${artboard.id}`}
      data-artboard-id={artboard.id}
      style={{
        transform: `translate3d(${artboard.x}px, ${artboard.y}px, 0)`,
        width: `${artboard.width}px`,
      }}
      className="absolute top-0 left-0 overflow-visible"
    >
      <div
        data-testid={`artboard-drag-handle-${artboard.id}`}
        onPointerDown={(e) => onStartDrag(artboard, e)}
        className="flex items-center justify-between gap-2 px-0.5 py-1.5 cursor-grab active:cursor-grabbing select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs truncate" style={{ color: 'var(--oc-ink)' }}>{artboard.title}</span>
          {badgeText && (
            <span
              data-testid={`artboard-badge-${artboard.id}`}
              className="shrink-0 text-[11px] truncate"
              style={{ color: 'var(--oc-mute)' }}
            >
              {badgeText}
            </span>
          )}
        </div>

        <div
          className="flex items-center gap-1 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center rounded p-0.5 border" style={{ borderColor: 'var(--oc-hair)', background: 'var(--oc-dock)' }}>
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                aria-label={`${preset.label} viewport for ${artboard.title}`}
                onClick={() => onChangeViewport(artboard.id, preset.id)}
                className="px-1.5 py-0.5 text-[10px] rounded cursor-pointer"
                style={
                  artboard.viewportPreset === preset.id
                    ? { background: 'var(--oc-brand)', color: '#fff' }
                    : { color: 'var(--oc-mute)' }
                }
              >
                {preset.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-label={`Select ${artboard.title} for compare`}
            onClick={() => onToggleCompare(artboard.id)}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded text-[10px] border cursor-pointer"
            style={
              isSelectedForCompare
                ? { background: 'var(--oc-brand)', borderColor: 'var(--oc-brand)', color: '#fff' }
                : { borderColor: 'var(--oc-hair)', color: 'var(--oc-dock-mute)' }
            }
          >
            {isSelectedForCompare && <Check className="w-3 h-3" />}
            Compare
          </button>

          <button
            type="button"
            aria-label={`Version history for ${artboard.title}`}
            onClick={() => onOpenHistory(artboard)}
            className="p-1 rounded cursor-pointer"
            style={{ color: 'var(--oc-dock-mute)' }}
          >
            <History className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            aria-label={`Delete ${artboard.title}`}
            onClick={() => onDelete(artboard.id)}
            className="p-1 text-[#8a847c] hover:text-rose-400 rounded cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {runtimeError && (
        <div
          data-testid={`artboard-error-banner-${artboard.id}`}
          role="alert"
          className="px-3 py-2 bg-rose-950/90 border-b border-rose-500/40 flex items-center justify-between gap-2 text-xs text-rose-100"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
            <span className="truncate">Runtime JS error: {runtimeError}</span>
          </div>
          <button
            type="button"
            onClick={() => onRevertPrevious(artboard)}
            className="shrink-0 inline-flex items-center gap-1 rounded bg-rose-600 hover:bg-rose-500 px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Revert to Previous Version
          </button>
        </div>
      )}

      {isVirtualized ? (
        <div
          data-testid={`artboard-placeholder-${artboard.id}`}
          className="rounded-xl flex flex-col items-center justify-center text-xs gap-1"
          style={{
            width: `${artboard.width}px`,
            height: `${artboard.height}px`,
            background: '#1c1916',
            color: 'var(--oc-mute)',
          }}
        >
          <span className="font-medium text-slate-400">{artboard.title}</span>
          <span>Off-screen artboard (virtualized)</span>
        </div>
      ) : (
        <div
          className="relative"
          style={{ width: `${artboard.width}px`, height: `${artboard.height}px` }}
        >
          <iframe
            ref={(el) => registerIframe(artboard.id, el)}
            title={artboard.title}
            data-artboard-id={artboard.id}
            sandbox="allow-scripts"
            srcDoc={srcdoc}
            style={{ width: `${artboard.width}px`, height: `${artboard.height}px` }}
            className={`block bg-white border-0 rounded-xl ${isInteracting ? 'pointer-events-none' : ''} ${
              isSelectedForCompare ? 'ring-2 ring-[var(--oc-accent)]' : ''
            }`}
          />
          {openComments.length > 0 && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {openComments.map((comment, idx) => {
                const resolved = pinPosMap.get(comment.id);
                const left = resolved ? resolved.left : (comment.xPct / 100) * artboard.width;
                const top = resolved ? resolved.top : (comment.yPct / 100) * artboard.height;
                const resolvedBy = resolved ? resolved.resolvedBy : 'fallback';
                return (
                  <button
                    key={comment.id}
                    type="button"
                    data-testid={`comment-pin-${comment.id}`}
                    data-resolved-by={resolvedBy}
                    title={comment.body}
                    onClick={() => onSelectPin?.(comment)}
                    className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 h-6 w-6 rounded-full text-white text-[11px] font-bold shadow-lg ring-2 ring-white flex items-center justify-center cursor-pointer"
                    style={{
                      left: `${left}px`,
                      top: `${top}px`,
                      background: 'var(--oc-accent)',
                    }}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
